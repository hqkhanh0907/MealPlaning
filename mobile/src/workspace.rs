use healthmate_client_sync::{Action, SessionKey};
use healthmate_services::production_sessions;
use healthmate_store::{DatabaseFlavor, open_account};
use rusqlite::Connection;
use std::path::PathBuf;

pub(crate) fn db_directory() -> Result<PathBuf, String> {
    #[cfg(target_os = "android")]
    {
        use day_platform_android::{DayRuntime, java, string_of};
        let files = java(|env| {
            let path = DayRuntime::filesDirPath(env)?;
            string_of(env, &path)
        })
        .ok_or("Không tìm thấy thư mục ứng dụng.")?;
        let dir = std::path::Path::new(&files)
            .parent()
            .ok_or("Không tìm thấy thư mục dữ liệu.")?
            .join("databases");
        std::fs::create_dir_all(&dir).map_err(|_| "Không mở được thư mục dữ liệu.")?;
        Ok(dir)
    }
    #[cfg(not(target_os = "android"))]
    {
        Err("Cần thiết bị Android.".into())
    }
}

pub fn with_db<T>(
    key: &SessionKey,
    f: impl FnOnce(&mut Connection) -> healthmate_store::Result<T>,
) -> Result<T, String> {
    let directory = db_directory()?;
    production_sessions()
        .with_current(key, |_| {
            Ok(
                open_account(&directory, &key.owner, DatabaseFlavor::Production)
                    .and_then(|mut db| f(&mut db)),
            )
        })
        .map_err(|_| "Phiên đăng nhập đã thay đổi.")?
        .map_err(|e| match e {
            healthmate_store::Error::InvalidInput(msg) => msg,
            _ => "Không đọc hoặc ghi được dữ liệu trên máy.".into(),
        })
}

pub fn open_profile(key: &SessionKey) -> Result<bool, String> {
    with_db(key, |db| {
        healthmate_store::seed_catalog(db)?;
        healthmate_store::fitness::ensure_preset_plans(db)?;
        Ok(healthmate_store::profile::get(db)?.is_some_and(|v| v["onboarding_completed"] == 1))
    })
}

const TASK: &str = "com.healthmate.ai.workspace.sync";
day_part_background::register_task!("com.healthmate.ai.workspace.sync", run_worker);
pub async fn enqueue(key: SessionKey) -> Result<(), String> {
    let mut request = day_part_background::Schedule::new(TASK);
    request.requires_network = true;
    request.payload = serde_json::to_string(&key).map_err(|_| "Không thể lên lịch đồng bộ.")?;
    day_part_background::schedule(&request)
        .await
        .map_err(|_| "Chưa lên lịch đồng bộ được.".into())
}

pub fn sync(
    key: &SessionKey,
    action: Action,
    stopped: impl Fn() -> bool,
    source: &str,
) -> Result<healthmate_client_sync::SyncReport, String> {
    let dir = db_directory()?;
    crate::backend::sync()
        .map_err(|_| "Chưa thể kết nối máy chủ.")?
        .run(
            &dir,
            DatabaseFlavor::Production,
            key,
            source,
            action,
            stopped,
        )
        .map_err(|_| "Chưa đồng bộ được dữ liệu.".into())
}

fn run_worker(context: day_part_background::Context) -> day_part_background::Outcome {
    use day_part_background::Outcome;
    let Ok(key) = serde_json::from_str::<SessionKey>(&context.payload) else {
        return Outcome::Failed;
    };
    match sync(&key, Action::Sync, || context.is_cancelled(), "worker") {
        Ok(report) if !context.is_cancelled() && !report.should_retry() => Outcome::Success,
        _ => Outcome::Retry,
    }
}
