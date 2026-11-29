use crate::{PRODUCTION_ORIGIN, ServiceError, account::AccountNetwork};
use healthmate_client_sync::{Error, HttpTransport, Transport};
use serde_json::{Value, json};
use std::time::Duration;
use ureq::Agent;

pub struct PlatformHttp {
    pub(crate) origin: String,
    secure: Option<HttpTransport>,
    agent: Agent,
}

impl PlatformHttp {
    pub(crate) fn production() -> Result<Self, ServiceError> {
        Ok(Self::with_origin(
            PRODUCTION_ORIGIN.into(),
            Some(HttpTransport::new(PRODUCTION_ORIGIN)?),
        ))
    }
    #[cfg(feature = "lab-loopback")]
    pub(crate) fn laboratory(port: u16) -> Result<Self, ServiceError> {
        if port == 0 {
            return Err(ServiceError::code("invalid_lab_port"));
        }
        Ok(Self::with_origin(format!("http://127.0.0.1:{port}"), None))
    }
    fn with_origin(origin: String, secure: Option<HttpTransport>) -> Self {
        let config = Agent::config_builder()
            .https_only(secure.is_some())
            .max_redirects(0)
            .http_status_as_error(false)
            .timeout_global(Some(Duration::from_secs(12)))
            .build();
        Self {
            origin,
            secure,
            agent: Agent::new_with_config(config),
        }
    }
    fn exchange(
        &self,
        origin: &str,
        path: &str,
        token: &str,
        body: Option<&str>,
    ) -> Result<(u16, Value), Error> {
        if origin != self.origin || !path.starts_with("/api/") {
            return Err(Error::InvalidData);
        }
        let url = format!("{origin}{path}");
        let reply = if let Some(body) = body {
            let q = self
                .agent
                .post(url)
                .header("Accept", "application/json")
                .header("Content-Type", "application/json");
            let q = if token.is_empty() {
                q
            } else {
                q.header("Authorization", token)
            };
            q.send(body)
        } else {
            let q = self.agent.get(url).header("Accept", "application/json");
            let q = if token.is_empty() {
                q
            } else {
                q.header("Authorization", token)
            };
            q.call()
        };
        let mut reply = reply.map_err(|_| Error::Network)?;
        let status = reply.status().as_u16();
        let bytes = reply
            .body_mut()
            .with_config()
            .limit(64 * 1024 * 1024)
            .read_to_vec()
            .map_err(|_| Error::Network)?;
        if bytes.is_empty() {
            return Ok((status, json!({})));
        }
        let v = serde_json::from_slice::<Value>(&bytes);
        if (200..300).contains(&status) {
            Ok((status, v.map_err(|_| Error::InvalidData)?))
        } else {
            Ok((status, v.unwrap_or(Value::Null)))
        }
    }
}
impl Transport for PlatformHttp {
    fn request(
        &self,
        origin: &str,
        path: &str,
        token: &str,
        body: Option<&str>,
    ) -> healthmate_client_sync::Result<Value> {
        if let Some(secure) = &self.secure {
            return secure.request(origin, path, token, body);
        }
        let (status, v) = self.exchange(origin, path, token, body)?;
        if (200..300).contains(&status) {
            return Ok(v);
        }
        let code = v["data"]["code"].as_str().unwrap_or_default().to_owned();
        let conflict = if status == 409 && code == "workout_conflict" {
            v["data"].get("conflict").cloned()
        } else {
            None
        };
        Err(Error::Http {
            status,
            code,
            conflict,
        })
    }
}
impl AccountNetwork for PlatformHttp {
    fn post_account(&self, origin: &str, path: &str, body: &str) -> Result<Value, ServiceError> {
        let (status, v) = self.exchange(origin, path, "", Some(body))?;
        if (200..300).contains(&status) {
            return Ok(v);
        }
        let data = &v["data"];
        let field = ["name", "username"]
            .into_iter()
            .find(|k| !data[*k].is_null())
            .unwrap_or("");
        let code = data["code"]
            .as_str()
            .or_else(|| data[field]["code"].as_str())
            .unwrap_or_default()
            .to_owned();
        Err(ServiceError {
            status,
            code,
            field: field.into(),
        })
    }
}

#[cfg(all(test, feature = "lab-loopback"))]
mod tests {
    use super::*;
    use std::{
        io::{BufRead, BufReader, Read, Write},
        net::TcpListener,
    };
    #[test]
    fn lab_credentials_are_pinned_to_loopback_and_retain_signup_field_errors() {
        let socket = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = socket.local_addr().unwrap().port();
        let client = PlatformHttp::laboratory(port).unwrap();
        assert!(PlatformHttp::laboratory(0).is_err());
        assert!(matches!(
            client.request(PRODUCTION_ORIGIN, "/api/mealplan/session", "test", None),
            Err(Error::InvalidData)
        ));
        let worker = std::thread::spawn(move || {
            let (mut s, _) = socket.accept().unwrap();
            let mut input = BufReader::new(&s);
            let mut line = String::new();
            input.read_line(&mut line).unwrap();
            assert!(line.starts_with("POST /api/collections/users/records "));
            let mut len = 0;
            for h in input.by_ref().lines() {
                let h = h.unwrap();
                if h.is_empty() {
                    break;
                }
                if let Some((name, val)) = h.split_once(':') {
                    if name.eq_ignore_ascii_case("content-length") {
                        len = val.trim().parse().unwrap();
                    }
                }
            }
            let mut payload = vec![0; len];
            input.read_exact(&mut payload).unwrap();
            assert_eq!(payload, b"{}");
            let body =
                r#"{"message":"rejected","data":{"username":{"code":"validation_not_unique"}}}"#;
            write!(
                s,
                "HTTP/1.1 400 Bad Request\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                body.len(),
                body
            )
            .unwrap();
        });
        let e = client
            .post_account(&client.origin, crate::account::REGISTER, "{}")
            .unwrap_err();
        assert_eq!(e.status, 400);
        assert_eq!(e.field, "username");
        worker.join().unwrap();
    }
}
