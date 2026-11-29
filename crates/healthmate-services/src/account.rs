use crate::vault::{ProtectedVault, SecretStorage};
use healthmate_client_sync::{Error, Session, SessionKey, Sessions, Transport};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::fmt;
use std::sync::{Arc, Mutex};
use uuid::Uuid;

static ACCOUNT_CHANGES: Mutex<()> = Mutex::new(());
pub trait AccountNetwork: Transport {
    fn post_account(&self, origin: &str, path: &str, body: &str) -> Result<Value, ServiceError> {
        self.request(origin, path, "", Some(body))
            .map_err(Into::into)
    }
}
impl AccountNetwork for healthmate_client_sync::HttpTransport {}
pub const REGISTER: &str = "/api/collections/users/records";
pub const LOGIN: &str = "/api/mealplan/session";

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ServiceError {
    pub status: u16,
    pub code: String,
    pub field: String,
}
impl ServiceError {
    pub fn ai_message(&self) -> &str {
        match (self.code.as_str(), self.status) {
            ("groq_no_session", _) => "Đăng nhập để dùng Groq.",
            ("groq_session_changed" | "account_changed", _) => {
                "Tài khoản đã thay đổi. Hãy thử lại."
            }
            ("groq_not_configured", _) => "Thêm khóa Groq trong Cài đặt, mục AI.",
            ("groq_timeout", _) => "Groq mất quá nhiều thời gian để phản hồi. Hãy thử lại.",
            ("offline", _) => "Cần kết nối mạng để dùng AI",
            ("groq_unavailable", _) => "Không kết nối được với Groq. Hãy kiểm tra mạng.",
            ("groq_invalid_response", _) => "Groq trả về kết quả không hợp lệ. Hãy thử lại.",
            ("groq_invalid_request", _) => "Chưa thể gửi yêu cầu tới Groq. Hãy thử lại.",
            ("groq_http", 401 | 403) => {
                "Groq từ chối khóa. Hãy kiểm tra quyền truy cập của khóa Groq."
            }
            ("groq_http", 402) => "Groq yêu cầu thanh toán. Hãy kiểm tra hạn mức tài khoản Groq.",
            ("groq_http", 429) => "Groq đã đạt giới hạn yêu cầu. Hãy thử lại sau.",
            ("no_food_recognized", _) => "Chưa nhận diện được món ăn. Hãy thử ảnh khác.",
            ("missing_logged_energy", _) => {
                "Thiếu số liệu năng lượng của bữa đã ăn. Lịch ăn vẫn giữ nguyên."
            }
            ("meal_budget_exceeded", _) => {
                "Các món gợi ý vượt mục tiêu năng lượng còn lại. Lịch ăn vẫn giữ nguyên."
            }
            ("invalid_workout_preferences", _) => {
                "Chọn điều kiện tập và ít nhất hai ngày để soạn giáo án tuần."
            }
            ("no_exercises", _) => "Chưa tìm thấy bài phù hợp để gửi yêu cầu soạn giáo án.",
            ("unknown_training_exercise", _) => {
                "Bản nháp có bài nằm ngoài danh sách phù hợp. Hãy soạn lại hoặc chọn giáo án mẫu."
            }
            ("too_few_training_days", _) => "AI chưa tạo đủ hai ngày tập có bài hợp lệ.",
            ("duplicate_training_day_or_exercise", _) => {
                "Bản nháp có ngày hoặc bài trùng. Hãy soạn lại hoặc chọn giáo án mẫu."
            }
            ("training_draft_issue", _) => &self.field,
            _ => "Groq chưa thể xử lý yêu cầu. Hãy thử lại sau.",
        }
    }
    pub(crate) fn code(code: &str) -> Self {
        Self {
            status: 0,
            code: code.to_owned(),
            field: String::new(),
        }
    }
    fn field(field: &str, code: &str) -> Self {
        Self {
            status: 400,
            code: code.into(),
            field: field.into(),
        }
    }
    pub fn user_message(&self, registering: bool) -> String {
        match (self.field.as_str(), self.code.as_str(), self.status) {
            ("name", "name_empty", _) => "Nhập họ và tên.",
            ("name", "name_too_long", _) => "Họ và tên tối đa 100 ký tự.",
            ("name", _, _) => "Kiểm tra lại họ và tên.",
            ("username", "invalid_username", _) => {
                "Nhập 3 đến 32 ký tự. Dùng chữ không dấu, số hoặc dấu gạch dưới."
            }
            ("username", _, _) => "Tên đăng nhập này không dùng được. Hãy thử tên khác.",
            ("password", _, _) => "Mật khẩu cần từ 8 đến 72 ký tự.",
            (_, "account_forbidden", _) => "Tài khoản thiếu quyền đồng bộ.",
            (_, _, 400 | 401) if registering => "Không tạo được tài khoản. Hãy kiểm tra thông tin.",
            (_, _, 400 | 401) => "Tên đăng nhập hoặc mật khẩu chưa đúng.",
            _ => "Chưa kết nối được. Hãy thử lại sau.",
        }
        .into()
    }
}
impl fmt::Display for ServiceError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{} ({})", self.code, self.status)
    }
}
impl std::error::Error for ServiceError {}
impl From<Error> for ServiceError {
    fn from(e: Error) -> Self {
        match e {
            Error::Http { status, code, .. } => Self {
                status,
                field: match code.as_str() {
                    "invalid_name" => "name",
                    "invalid_username" | "username_taken" | "username_unavailable" => "username",
                    _ => "",
                }
                .into(),
                code,
            },
            Error::Reauthenticate(code) => Self {
                status: if code == "account_forbidden" {
                    403
                } else {
                    401
                },
                code,
                field: String::new(),
            },
            Error::SessionChanged => Self::code("account_changed"),
            Error::Network => Self::code("offline"),
            Error::InvalidData => Self::code("invalid_response"),
            _ => Self::code("unavailable"),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct AccountIdentity {
    pub key: SessionKey,
    pub username: String,
    pub name: String,
    pub reason: String,
}
impl From<Session> for AccountIdentity {
    fn from(s: Session) -> Self {
        Self {
            key: s.key,
            username: s.username,
            name: s.full_name,
            reason: s.reason,
        }
    }
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceInfo {
    pub id: String,
    pub label: String,
    pub created_at: String,
    pub expires_at: String,
    pub current: bool,
}

pub struct AccountClient<S, T> {
    sessions: Arc<Sessions<ProtectedVault<S>>>,
    transport: Arc<T>,
    origin: String,
}
pub(crate) fn trim(s: &str) -> &str {
    s.trim_matches(|c:char|matches!(c,'\u{feff}'|'\u{0009}'..='\u{000d}'|' '|'\u{00a0}'|'\u{1680}'|'\u{2000}'..='\u{200a}'|'\u{2028}'|'\u{2029}'|'\u{202f}'|'\u{205f}'|'\u{3000}'))
}
fn full_name(s: &str) -> Result<&str, ServiceError> {
    let s = trim(s);
    match s.chars().count() {
        0 => Err(ServiceError::field("name", "name_empty")),
        1..=100 => Ok(s),
        _ => Err(ServiceError::field("name", "name_too_long")),
    }
}
fn valid_id(s: &str) -> bool {
    Uuid::parse_str(s).is_ok_and(|id| {
        id.get_version_num() == 4
            && id.get_variant() == uuid::Variant::RFC4122
            && id.to_string() == s
    })
}
fn text<'a>(v: &'a Value, k: &str) -> Result<&'a str, ServiceError> {
    v[k].as_str()
        .ok_or_else(|| ServiceError::code("invalid_response"))
}

impl<S: SecretStorage, T: AccountNetwork + 'static> AccountClient<S, T> {
    pub fn new(sessions: Arc<Sessions<ProtectedVault<S>>>, transport: T, origin: &str) -> Self {
        Self {
            sessions,
            transport: Arc::new(transport),
            origin: origin.into(),
        }
    }
    pub fn restore(&self) -> Result<Option<AccountIdentity>, ServiceError> {
        Ok(self
            .sessions
            .current()?
            .filter(|s| s.origin == self.origin && !s.username.is_empty())
            .map(Into::into))
    }
    pub fn authenticate(
        &self,
        username: &str,
        password: &str,
        name: Option<&str>,
        device_label: &str,
    ) -> Result<AccountIdentity, ServiceError> {
        let _write = ACCOUNT_CHANGES
            .lock()
            .map_err(|_| ServiceError::code("unavailable"))?;
        let username = trim(username).to_lowercase();
        if !(3..=32).contains(&username.len())
            || !username
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
        {
            return Err(ServiceError::field("username", "invalid_username"));
        }
        if !(8..=72).contains(&password.encode_utf16().count()) {
            return Err(ServiceError::field("password", "invalid_password"));
        }
        if let Some(name) = name {
            let payload=json!({"username":username,"password":password,"passwordConfirm":password,"name":full_name(name)?}).to_string();
            self.transport
                .post_account(&self.origin, REGISTER, &payload)?;
        }
        let label = if device_label.is_empty() {
            "Android"
        } else {
            device_label
        };
        let grant = self.transport.post_account(
            &self.origin,
            LOGIN,
            &json!({"username":username,"password":password,"deviceLabel":label}).to_string(),
        )?;
        if text(&grant, "username")? != username {
            return Err(ServiceError::code("invalid_response"));
        }
        let mut session = Session {
            key: SessionKey {
                owner: text(&grant, "ownerId")?.into(),
                generation: String::new(),
            },
            origin: self.origin.clone(),
            access_token: text(&grant, "accessToken")?.into(),
            session_token: text(&grant, "sessionToken")?.into(),
            access_expires_at: text(&grant, "accessExpiresAt")?.into(),
            username,
            full_name: text(&grant, "name")?.into(),
            reason: String::new(),
        };
        session.key = self.sessions.replace(session.clone())?;
        Ok(session.into())
    }
    pub fn rename(&self, key: &SessionKey, name: &str) -> Result<AccountIdentity, ServiceError> {
        let update = self.sessions.request(
            key,
            &*self.transport,
            "/api/mealplan/profile",
            Some(&json!({"name":full_name(name)?}).to_string()),
        )?;
        if text(&update, "ownerId")? != key.owner {
            return Err(ServiceError::code("account_changed"));
        }
        let name = text(&update, "name")?;
        Ok(self
            .sessions
            .update(key, |s| s.full_name = name.into())?
            .into())
    }
    pub fn devices(&self, key: &SessionKey) -> Result<Vec<DeviceInfo>, ServiceError> {
        let value = self
            .sessions
            .request(key, &*self.transport, "/api/mealplan/sessions", None)?;
        let list: Vec<DeviceInfo> = serde_json::from_value(value["devices"].clone())
            .map_err(|_| ServiceError::code("invalid_response"))?;
        if !list.iter().all(|d| valid_id(&d.id)) {
            return Err(ServiceError::code("invalid_response"));
        }
        Ok(list)
    }
    pub fn revoke_device(&self, key: &SessionKey, id: &str) -> Result<(), ServiceError> {
        if !valid_id(id) {
            return Err(ServiceError::code("session_not_found"));
        }
        self.sessions.request(
            key,
            &*self.transport,
            "/api/mealplan/sessions/revoke",
            Some(&json!({"id":id}).to_string()),
        )?;
        Ok(())
    }
    pub fn logout(&self, key: &SessionKey) -> Result<(), ServiceError> {
        let _write = ACCOUNT_CHANGES
            .lock()
            .map_err(|_| ServiceError::code("unavailable"))?;
        let session = self.sessions.with_current(key, |s| Ok(s.clone()))?;
        self.sessions.clear(key)?;
        let transport = self.transport.clone();
        std::thread::spawn(move || {
            let payload = if session.session_token.is_empty() {
                json!({})
            } else {
                json!({"sessionToken":session.session_token})
            };
            let _ = transport.request(
                &session.origin,
                "/api/mealplan/logout",
                &session.access_token,
                Some(&payload.to_string()),
            );
        });
        Ok(())
    }
}
