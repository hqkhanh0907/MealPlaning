use crate::region::{RegionHandle, mount};
use leptos::prelude::*;
use serde::Deserialize;
use wasm_bindgen::prelude::*;
use web_sys::HtmlElement;

type Action = UnsyncCallback<(&'static str, String)>;

#[derive(Clone, PartialEq, Deserialize)]
struct Dialog {
    kind: String,
    tab: String,
    name: String,
    count: Option<u64>,
    #[serde(default)]
    error: bool,
    #[serde(default)]
    removing: bool,
    #[serde(default, rename = "removeError")]
    remove_error: bool,
}

fn options(dialog: Dialog, send: Action) -> impl IntoView {
    let aria = if dialog.tab == "ingredients" {
        "Đóng tuỳ chọn nguyên liệu"
    } else {
        "Đóng tuỳ chọn món ăn"
    };
    view! {
        <div
            class="options-sheet-backdrop" role="button" tabindex="0" aria-label=aria
            on:click=move |event| {
                if event.target() == event.current_target() {
                    send.run(("dismiss", String::new()));
                }
            }
            on:keydown=move |event| {
                if event.target() == event.current_target() && matches!(event.key().as_str(), "Enter" | " ") {
                    event.prevent_default();
                    send.run(("dismiss", String::new()));
                }
            }
        >
            <section class="options-sheet">
                <h2>{format!("Tuỳ chọn cho {}", dialog.name)}</h2>
                <button type="button" class="options-sheet__action options-sheet__action--danger"
                    on:click=move |_| send.run(("askDelete", String::new()))>
                    <ion-icon name="trash-outline"></ion-icon><span>"Xóa"</span>
                </button>
                <button type="button" class="options-sheet__cancel"
                    on:click=move |_| send.run(("dismiss", String::new()))>"Đóng"</button>
            </section>
        </div>
    }
}

fn confirmation(dialog: Dialog, send: Action) -> impl IntoView {
    let ingredient = dialog.tab == "ingredients";
    let blocked = dialog.count.is_some_and(|n| n > 0);
    let title = match (blocked, ingredient) {
        (true, _) => "Không thể xóa",
        (false, true) => "Xóa nguyên liệu?",
        (false, false) => "Xóa món ăn?",
    };
    let name = dialog.name;
    let (message, label, aria, action) = if dialog.remove_error {
        (
            "Chưa xác nhận được thao tác xóa. Hãy tải lại danh sách.".into(),
            "Tải lại",
            "Tải lại danh sách".into(),
            "refreshAfterDelete",
        )
    } else if dialog.error {
        (
            "Không thể kiểm tra liên kết. Vui lòng thử lại.".into(),
            "Thử lại",
            "Thử lại".into(),
            "askDelete",
        )
    } else if blocked && ingredient {
        let count = dialog.count.unwrap_or_default();
        (
            format!("Nguyên liệu “{name}” đang được dùng trong {count} món ăn."),
            "Xem món",
            format!("Xem {count} món đang dùng nguyên liệu {name}"),
            "confirmDelete",
        )
    } else if blocked {
        (
            format!("Món ăn “{name}” đang được dùng trong kế hoạch ăn nên chưa thể xóa."),
            "Đóng",
            format!("Đóng hộp thoại món {name}"),
            "confirmDelete",
        )
    } else {
        let noun = if ingredient { "nguyên liệu" } else { "món" };
        let message = if !name.is_empty() {
            format!("Bạn có chắc muốn xóa “{name}”? Thao tác này không thể hoàn tác.")
        } else if ingredient {
            "Nguyên liệu này sẽ bị xóa khỏi thư viện hiện tại.".into()
        } else {
            "Món ăn này sẽ bị xóa khỏi thư viện hiện tại.".into()
        };
        (
            message,
            "Xóa",
            format!("Xóa {noun} {name}"),
            "confirmDelete",
        )
    };
    let disabled =
        dialog.removing || (dialog.count.is_none() && !dialog.error && !dialog.remove_error);
    view! {
        <app-confirm-dialog>
            <div class="dialog-backdrop">
                <section class="dialog" role="alertdialog" aria-modal="true"
                    aria-labelledby="dialog-title" aria-describedby="dialog-message">
                    <h2 id="dialog-title" class="dialog-title">{title}</h2>
                    <p id="dialog-message" class="dialog-message">{message}</p>
                    <div class="dialog-actions">
                        " "
                        <button type="button" class="dialog-btn-cancel" disabled=dialog.removing
                            on:click=move |_| send.run(("dismiss", String::new()))>
                            {if blocked {"Đóng"} else {"Giữ lại"}}
                        </button>
                        " "
                        <button type="button" class=if blocked {"dialog-btn-primary"} else {"dialog-btn-danger"}
                            aria-label=aria disabled=disabled on:click=move |_| send.run((action, String::new()))>
                            {label}
                        </button>
                    </div>
                </section>
            </div>
        </app-confirm-dialog>
    }
}

#[wasm_bindgen(js_name=mountManagementDialog)]
pub fn mount_dialog(
    root: HtmlElement,
    initial: &str,
    callback: js_sys::Function,
) -> Result<RegionHandle, JsValue> {
    mount::<Option<Dialog>, _>(root, initial, callback, |data, send| {
        move || {
            data.get().map(|dialog| match dialog.kind.as_str() {
                "options" => options(dialog, send).into_any(),
                _ => confirmation(dialog, send).into_any(),
            })
        }
    })
}
