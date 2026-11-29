use crate::ServiceError;
use healthmate_client_sync::{CredentialStore, Error, Session, SessionKey, Sessions};
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use uuid::Uuid;
use zeroize::Zeroizing;

pub trait SecretStorage: Send + Sync {
    fn read(&self) -> Result<Option<Zeroizing<Vec<u8>>>, String>;
    fn write(&self, bytes: Option<&[u8]>) -> Result<(), String>;
}

pub struct DaySecrets;

#[cfg(target_os = "android")]
#[path = "vault_android.rs"]
mod android;

#[cfg(target_os = "android")]
impl SecretStorage for DaySecrets {
    fn read(&self) -> Result<Option<Zeroizing<Vec<u8>>>, String> {
        use day_part_keychain as os;
        match os::get("healthmate.account.session") {
            Ok(secret) if secret.as_bytes() == b"null" => Ok(None),
            Ok(secret) => Ok(Some(Zeroizing::new(secret.as_bytes().to_vec()))),
            Err(os::KeychainError::NotFound) => {
                let prior = android::import()?;
                if let Some(bytes) = &prior {
                    self.write(Some(bytes))?;
                }
                Ok(prior)
            }
            Err(_) => Err("Secure storage is unavailable".into()),
        }
    }
    fn write(&self, data: Option<&[u8]>) -> Result<(), String> {
        use day_part_keychain as os;
        // Keep a signed-out marker so the rollback vault cannot sign a user back in.
        let result = os::set(
            "healthmate.account.session",
            &os::Secret::new(data.unwrap_or(b"null").to_vec()),
            os::Protection::AfterFirstUnlock,
        );
        result.map_err(|_| "Secure storage is unavailable".into())
    }
}

#[cfg(not(target_os = "android"))]
impl SecretStorage for DaySecrets {
    fn read(&self) -> Result<Option<Zeroizing<Vec<u8>>>, String> {
        Err("Android Keystore is required".into())
    }
    fn write(&self, _: Option<&[u8]>) -> Result<(), String> {
        Err("Android Keystore is required".into())
    }
}

#[derive(Serialize, Deserialize)]
struct Record {
    session: Session,
    groq: Option<String>,
    groq_revision: String,
}

#[cfg(any(target_os = "android", test))]
fn decode_legacy_session(bytes: &[u8]) -> Result<Option<Zeroizing<Vec<u8>>>, String> {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Legacy {
        origin: String,
        owner_id: String,
        generation: String,
        db_name: String,
        username: String,
        #[serde(default)]
        full_name: String,
        #[serde(default)]
        access_token: String,
        #[serde(default)]
        access_expires_at: String,
        #[serde(default)]
        session_token: String,
        #[serde(default)]
        reason: String,
        groq_key: Option<String>,
        #[serde(default)]
        groq_revision: String,
    }
    let old: Legacy = serde_json::from_slice(bytes).map_err(|_| "Invalid legacy session")?;
    let owner = &old.owner_id;
    if old.origin != crate::PRODUCTION_ORIGIN
        || owner.len() != 15
        || !owner
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
        || ![
            format!("healthmate_{owner}"),
            format!("healthmate_dev_{owner}"),
        ]
        .contains(&old.db_name)
        || old.generation.is_empty()
    {
        return Err("Unrecognized legacy account".into());
    }
    let session = Session {
        key: SessionKey {
            owner: old.owner_id,
            generation: old.generation,
        },
        origin: old.origin,
        access_token: old.access_token,
        access_expires_at: old.access_expires_at,
        session_token: old.session_token,
        username: old.username,
        full_name: old.full_name,
        reason: old.reason,
    };
    let record = Record {
        session,
        groq: old.groq_key.filter(|s| !s.is_empty()),
        groq_revision: old.groq_revision,
    };
    serde_json::to_vec(&record)
        .map(|data| Some(Zeroizing::new(data)))
        .map_err(|_| "Legacy session import failed".into())
}

fn read<S: SecretStorage>(s: &S) -> Result<Option<Record>, String> {
    let Some(bytes) = s.read()? else {
        return Ok(None);
    };
    if let Ok(row) = serde_json::from_slice::<Record>(&bytes) {
        return Ok(Some(row));
    }
    serde_json::from_slice::<Session>(&bytes)
        .map(|session| {
            Some(Record {
                session,
                groq: None,
                groq_revision: "legacy".into(),
            })
        })
        .map_err(|_| "Invalid encrypted session record".into())
}
fn write<S: SecretStorage>(s: &S, record: &Record) -> Result<(), String> {
    let raw = Zeroizing::new(serde_json::to_vec(record).map_err(|_| "Session encoding failed")?);
    s.write(Some(&raw))
}

pub struct ProtectedVault<S> {
    backend: Arc<S>,
    last_read: Option<SessionKey>,
}
impl<S> ProtectedVault<S> {
    pub fn new(backend: Arc<S>) -> Self {
        Self {
            backend,
            last_read: None,
        }
    }
}

impl<S: SecretStorage> CredentialStore for ProtectedVault<S> {
    fn load(&mut self) -> Result<Option<Session>, String> {
        let current = read(&*self.backend)?.map(|record| record.session);
        self.last_read = current.as_ref().map(|s| s.key.clone());
        Ok(current)
    }
    fn store(&mut self, session: Option<&Session>) -> Result<(), String> {
        let Some(session) = session else {
            return self.backend.write(None);
        };
        let previous = match read(&*self.backend) {
            Ok(record) => record.filter(|r| r.session.key.owner == session.key.owner),
            Err(_) if self.last_read.as_ref() != Some(&session.key) => None,
            Err(error) => return Err(error),
        };
        let (groq, groq_revision) = match previous {
            Some(r) if r.groq.is_some() || r.session.key == session.key => {
                (r.groq, r.groq_revision)
            }
            _ => (None, Uuid::new_v4().to_string()),
        };
        write(
            &*self.backend,
            &Record {
                session: session.clone(),
                groq,
                groq_revision,
            },
        )
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct GroqStatus {
    pub configured: bool,
    pub revision: String,
}

pub struct GroqCredentials<S> {
    sessions: Arc<Sessions<ProtectedVault<S>>>,
    backend: Arc<S>,
}
impl<S: SecretStorage> GroqCredentials<S> {
    pub fn new(sessions: Arc<Sessions<ProtectedVault<S>>>, backend: Arc<S>) -> Self {
        Self { sessions, backend }
    }
    fn record(&self, key: &SessionKey) -> healthmate_client_sync::Result<Record> {
        read(&*self.backend)
            .map_err(|_| Error::CredentialStore)?
            .filter(|r| r.session.key == *key)
            .ok_or(Error::SessionChanged)
    }
    pub fn status(&self, key: &SessionKey) -> Result<GroqStatus, ServiceError> {
        Ok(self.sessions.with_current(key, |_| {
            let r = self.record(key)?;
            Ok(GroqStatus {
                configured: r.groq.is_some(),
                revision: r.groq_revision,
            })
        })?)
    }
    pub fn configure(
        &self,
        key: &SessionKey,
        expected_revision: &str,
        api_key: &str,
    ) -> Result<GroqStatus, ServiceError> {
        let value = api_key.trim_matches(|c: char| c <= ' ');
        if value.is_empty() || value.len() > 512 || !value.bytes().all(|b| (33..=126).contains(&b))
        {
            return Err(ServiceError::code("groq_invalid_request"));
        }
        self.change(key, expected_revision, Some(value.to_owned()))
    }
    pub fn clear(
        &self,
        key: &SessionKey,
        expected_revision: &str,
    ) -> Result<GroqStatus, ServiceError> {
        self.change(key, expected_revision, None)
    }
    fn change(
        &self,
        key: &SessionKey,
        revision: &str,
        new: Option<String>,
    ) -> Result<GroqStatus, ServiceError> {
        self.sessions
            .with_current(key, |_| {
                let mut r = self.record(key)?;
                if r.groq_revision != revision {
                    return Err(Error::SessionChanged);
                }
                r.groq_revision = Uuid::new_v4().to_string();
                r.groq = new;
                write(&*self.backend, &r).map_err(|_| Error::CredentialStore)?;
                Ok(GroqStatus {
                    configured: r.groq.is_some(),
                    revision: r.groq_revision,
                })
            })
            .map_err(stale_groq)
    }
    pub(crate) fn key_for_request(
        &self,
        key: &SessionKey,
    ) -> Result<(Zeroizing<String>, String), ServiceError> {
        let r = self
            .sessions
            .with_current(key, |_| self.record(key))
            .map_err(stale_groq)?;
        let key = r
            .groq
            .ok_or_else(|| ServiceError::code("groq_not_configured"))?;
        Ok((Zeroizing::new(key), r.groq_revision))
    }
    pub fn while_current<R>(
        &self,
        key: &SessionKey,
        revision: &str,
        work: impl FnOnce() -> R,
    ) -> Result<R, ServiceError> {
        self.sessions
            .with_current(key, |_| {
                if self.record(key)?.groq_revision != revision {
                    return Err(Error::SessionChanged);
                }
                Ok(work())
            })
            .map_err(stale_groq)
    }
}
fn stale_groq(e: Error) -> ServiceError {
    if matches!(e, Error::SessionChanged) {
        ServiceError::code("groq_session_changed")
    } else {
        e.into()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn imports_the_original_owner_generation_and_groq_revision_without_returning_secrets_to_identity()
     {
        let old = json!({"ownerId":"aaaaaaaaaaaaaaa","generation":"original-generation","dbName":"healthmate_aaaaaaaaaaaaaaa",
            "origin":crate::PRODUCTION_ORIGIN,"username":"an","fullName":"An","accessToken":"synthetic-access","sessionToken":"synthetic-session",
            "groqKey":"synthetic-groq","groqRevision":"revision-4"});
        let decoded = decode_legacy_session(&serde_json::to_vec(&old).unwrap())
            .unwrap()
            .unwrap();
        let record: Record = serde_json::from_slice(&decoded).unwrap();
        assert_eq!(record.session.key.generation, "original-generation");
        assert_eq!(record.groq_revision, "revision-4");
        assert_eq!(record.groq.as_deref(), Some("synthetic-groq"));
        let public = serde_json::to_string(&crate::AccountIdentity::from(record.session)).unwrap();
        assert!(!public.contains("synthetic-"));
        assert!(!public.contains("groq"));
        let mut drift = old;
        drift["dbName"] = "healthmate_bbbbbbbbbbbbbbb".into();
        assert!(decode_legacy_session(&serde_json::to_vec(&drift).unwrap()).is_err());
    }
}
