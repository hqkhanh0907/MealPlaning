#[cfg(all(feature = "lab-loopback", not(debug_assertions)))]
compile_error!("lab-loopback is restricted to debug builds");
mod account;
pub mod ai;
mod http;
mod vault;

pub use account::{AccountClient, AccountIdentity, AccountNetwork, DeviceInfo, ServiceError};
pub use healthmate_client_sync::{DatabaseFlavor, SessionKey, SyncReport};
use healthmate_client_sync::{Sessions, SyncEngine};
pub use http::PlatformHttp;
use std::sync::{Arc, LazyLock};
pub use vault::{DaySecrets, GroqCredentials, GroqStatus, ProtectedVault, SecretStorage};

pub const PRODUCTION_ORIGIN: &str = "https://cachyos-x8664.tailb306f9.ts.net";
static BACKEND: LazyLock<Arc<DaySecrets>> = LazyLock::new(|| Arc::new(DaySecrets));
static SESSIONS: LazyLock<Arc<Sessions<ProtectedVault<DaySecrets>>>> =
    LazyLock::new(|| Arc::new(Sessions::new(ProtectedVault::new(BACKEND.clone()))));

pub fn production_sessions() -> Arc<Sessions<ProtectedVault<DaySecrets>>> {
    SESSIONS.clone()
}
pub fn production_accounts() -> Result<AccountClient<DaySecrets, PlatformHttp>, ServiceError> {
    Ok(AccountClient::new(
        production_sessions(),
        PlatformHttp::production()?,
        PRODUCTION_ORIGIN,
    ))
}
pub fn production_sync()
-> Result<SyncEngine<ProtectedVault<DaySecrets>, PlatformHttp>, ServiceError> {
    Ok(SyncEngine::new(
        production_sessions(),
        PlatformHttp::production()?,
    ))
}
pub fn production_groq() -> GroqCredentials<DaySecrets> {
    GroqCredentials::new(production_sessions(), BACKEND.clone())
}
pub fn production_ai() -> ai::AiService<DaySecrets, ai::GroqHttp> {
    ai::AiService::new(production_groq(), ai::GroqHttp::default())
}
#[cfg(feature = "lab-loopback")]
pub fn lab_accounts(port: u16) -> Result<AccountClient<DaySecrets, PlatformHttp>, ServiceError> {
    let http = PlatformHttp::laboratory(port)?;
    let origin = http.origin.clone();
    Ok(AccountClient::new(production_sessions(), http, &origin))
}
#[cfg(feature = "lab-loopback")]
pub fn lab_sync(
    port: u16,
) -> Result<SyncEngine<ProtectedVault<DaySecrets>, PlatformHttp>, ServiceError> {
    Ok(SyncEngine::new(
        production_sessions(),
        PlatformHttp::laboratory(port)?,
    ))
}
