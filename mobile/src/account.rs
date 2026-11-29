use healthmate_client_sync::SessionKey;
use healthmate_services::AccountIdentity;

#[derive(Clone, PartialEq)]
pub struct Account {
    pub key: SessionKey,
    pub username: String,
    pub name: String,
    pub reason: String,
}
impl From<AccountIdentity> for Account {
    fn from(u: AccountIdentity) -> Self {
        Self {
            key: u.key,
            username: u.username,
            name: u.name,
            reason: u.reason,
        }
    }
}

pub fn current() -> Result<Option<Account>, String> {
    let accounts = crate::backend::accounts().map_err(|_| "Không đọc được phiên đăng nhập.")?;
    Ok(accounts
        .restore()
        .map_err(|_| "Không đọc được phiên đăng nhập.")?
        .map(Into::into))
}
pub fn logout(key: &SessionKey) -> Result<(), String> {
    crate::backend::accounts()
        .map_err(|_| "Không thể đăng xuất.")?
        .logout(key)
        .map_err(|_| "Không thể đăng xuất.".into())
}
pub fn validate(username: &str, password: &str, name: Option<&str>) -> Result<(), &'static str> {
    if let Some(name) = name {
        let n = name.trim().chars().count();
        if n == 0 {
            return Err("Nhập họ và tên.");
        }
        if n > 100 {
            return Err("Họ và tên tối đa 100 ký tự.");
        }
    }
    let username = username.trim().to_lowercase();
    if !(3..=32).contains(&username.len())
        || !username
            .bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'_')
    {
        return Err("Nhập 3 đến 32 ký tự. Dùng chữ không dấu, số hoặc dấu gạch dưới.");
    }
    if !(8..=72).contains(&password.encode_utf16().count()) {
        return Err("Mật khẩu cần từ 8 đến 72 ký tự.");
    }
    Ok(())
}
pub fn authenticate(username: &str, password: &str, name: Option<&str>) -> Result<Account, String> {
    validate(username, password, name)?;
    crate::backend::accounts()
        .map_err(|_| "Chưa kết nối được. Hãy thử lại sau.")?
        .authenticate(username, password, name, &device_label())
        .map(Into::into)
        .map_err(|e| e.user_message(name.is_some()))
}
#[cfg(target_os = "android")]
day_platform_android::java_class! {
    ModelInfo => android.os.Build,
    fields { static MODEL: JString, },
}
#[cfg(target_os = "android")]
fn device_label() -> String {
    use day_platform_android::{java, string_of};
    java(|env| {
        let name = ModelInfo::MODEL(env)?;
        string_of(env, &name)
    })
    .filter(|s| !s.is_empty())
    .unwrap_or_else(|| "Android".into())
}
#[cfg(not(target_os = "android"))]
fn device_label() -> String {
    "Android".into()
}
