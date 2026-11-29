use healthmate_client_sync::SyncEngine;
use healthmate_services::{AccountClient, DaySecrets, ProtectedVault, ServiceError};
#[cfg(all(feature = "lab-loopback", not(debug_assertions)))]
compile_error!("the loopback acceptance flavor must not be built with release assertions");
#[cfg(feature = "lab-loopback")]
fn port() -> u16 {
    env!("HEALTHMATE_COMPILED_LAB_PORT")
        .parse()
        .expect("build.rs validates the loopback port")
}
pub fn accounts()
-> Result<AccountClient<DaySecrets, healthmate_services::PlatformHttp>, ServiceError> {
    #[cfg(feature = "lab-loopback")]
    {
        healthmate_services::lab_accounts(port())
    }
    #[cfg(not(feature = "lab-loopback"))]
    {
        healthmate_services::production_accounts()
    }
}
pub fn sync()
-> Result<SyncEngine<ProtectedVault<DaySecrets>, healthmate_services::PlatformHttp>, ServiceError> {
    #[cfg(feature = "lab-loopback")]
    {
        healthmate_services::lab_sync(port())
    }
    #[cfg(not(feature = "lab-loopback"))]
    {
        healthmate_services::production_sync()
    }
}
