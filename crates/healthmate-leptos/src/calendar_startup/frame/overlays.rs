use super::*;

#[derive(Copy, Clone)]
pub(super) struct Display {
    data: RwSignal<Value>,
    send: UnsyncCallback<Value>,
}

impl Display {
    pub(super) fn new(send: Rc<dyn Fn(Value)>) -> Self {
        Self {
            data: RwSignal::new(Value::Null),
            send: UnsyncCallback::new(move |action| send(action)),
        }
    }

    pub(super) fn set(self, value: Value) {
        if self.data.with_untracked(|prior| prior != &value) {
            self.data.set(value);
        }
    }

    fn read(self, key: &str) -> String {
        self.data
            .with(|v| v[key].as_str().unwrap_or_default().to_owned())
    }

    fn kind(self, kind: &str) -> bool {
        self.data.with(|v| v["kind"] == kind)
    }

    fn action(self, kind: &str) {
        self.send.run(json!({"type":kind}));
    }

    fn escape(self, key: &str) {
        if key == "Escape" {
            self.action("close");
        }
    }
}

pub(super) fn view(s: Display) -> impl IntoView {
    view! {
        <app-confirm-dialog>
            <Show when=move || s.kind("copyWeek")>{move || copy_week(s)}</Show>
        </app-confirm-dialog>
        <app-confirm-eat-modal>
            <Show when=move || s.kind("mark") || s.kind("unmark")>{move || mark(s)}</Show>
        </app-confirm-eat-modal>
        <app-date-picker-modal>
            <Show when=move || s.kind("date") || s.kind("copyDate")>{move || date_picker(s)}</Show>
        </app-date-picker-modal>
        <app-dish-context-menu-modal>
            <Show when=move || s.kind("menu")>{move || dish_menu(s)}</Show>
        </app-dish-context-menu-modal>
        <app-meal-slot-picker-modal>
            <Show when=move || s.kind("move") || s.kind("addMeal")>{move || meal_picker(s)}</Show>
        </app-meal-slot-picker-modal>
    }
}

fn copy_week(s: Display) -> impl IntoView {
    view! {
        <div class="dialog-backdrop">
            <section class="dialog" role="alertdialog" aria-modal="true" aria-labelledby="dialog-title"
                aria-describedby="dialog-message">
                <h2 id="dialog-title" class="dialog-title">"Sao chép tuần trước?"</h2>
                <p id="dialog-message" class="dialog-message">"Món chưa ăn ở các ngày được sao chép sẽ bị thay thế. Món đã ăn được giữ nguyên."</p>
                <div class="dialog-actions">
                    <button class="dialog-btn-cancel" type="button" on:click=move |_| s.action("close")>"Hủy"</button>
                    <button class="dialog-btn-danger" type="button" on:click=move |_| s.action("confirm")>"Sao chép"</button>
                </div>
            </section>
        </div>
    }
}

fn mark(s: Display) -> impl IntoView {
    let title = move || {
        let name = s.read("name");
        if s.kind("mark") {
            format!("Đánh dấu \"{name}\" đã ăn?")
        } else {
            format!("Bỏ đánh dấu \"{name}\"?")
        }
    };
    let message = move || {
        if s.kind("mark") {
            "Lưu calo và dinh dưỡng của bữa này."
        } else {
            "Món trở về trạng thái dự kiến. Lịch ăn tính lại theo công thức hiện tại."
        }
    };
    view! {
        <div class="dialog-backdrop">
            <section class="dialog" role="alertdialog" aria-modal="true" aria-labelledby="confirm-eat-title"
                aria-describedby="confirm-eat-body">
                <h2 id="confirm-eat-title" class="dialog-title">{title}</h2>
                <p id="confirm-eat-body" class="dialog-message">{message}</p>
                <Show when=move || s.kind("mark")>
                    <p class="dialog-microcopy">
                        <ion-icon name="information-circle-outline" aria-hidden="true"></ion-icon>
                        <span>"Số liệu đã ăn giữ nguyên khi bạn sửa công thức."</span>
                    </p>
                </Show>
                <div class="dialog-actions">
                    <button class="dialog-btn-cancel" type="button" on:click=move |_| s.action("close")>"Hủy"</button>
                    <button class="dialog-btn-primary" type="button" on:click=move |_| s.action("confirm")>"Xác nhận"</button>
                </div>
            </section>
        </div>
    }
}

fn date_picker(s: Display) -> impl IntoView {
    let select = move |event: web_sys::CustomEvent| {
        if let Ok(value) = Reflect::get(&event.detail(), &"value".into())
            && let Some(date) = value.as_string()
        {
            s.send.run(json!({"type":"dateSelected","date":date}));
        }
    };
    view! {
        <div class="dp-backdrop" tabindex="-1" on:keydown=move |e| s.escape(&e.key())>
            <button type="button" class="dp-backdrop__dismiss" aria-label="Đóng bộ chọn ngày" on:click=move |_| s.action("close")></button>
            <dialog class="dp-dialog" open aria-modal="true" aria-labelledby="dp-title">
                <header class="dp-header">
                    <h2 id="dp-title" class="dp-title">"Chọn ngày"</h2>
                    <button type="button" class="dp-today" on:click=move |_| s.action("today")>"Hôm nay"</button>
                </header>
                <ion-datetime presentation="date" locale="vi-VN" prop:firstDayOfWeek=1
                    prop:min=move || s.read("min") prop:max=move || s.read("max")
                    prop:value=move || s.read("selected") on:ionChange=select></ion-datetime>
                <footer class="dp-actions">
                    <button type="button" class="dp-btn-cancel" on:click=move |_| s.action("close")>"Huỷ"</button>
                    <button type="button" class="dp-btn-primary" on:click=move |_| s.action("confirm")>"Chọn"</button>
                </footer>
            </dialog>
        </div>
    }
}

fn dish_menu(s: Display) -> impl IntoView {
    view! {
        <div class="sheet-backdrop" tabindex="-1" on:keydown=move |e| s.escape(&e.key())>
            <button type="button" class="sheet-backdrop__dismiss" aria-label="Đóng menu món ăn" on:click=move |_| s.action("close")></button>
            <dialog class="sheet" open aria-modal="true" aria-labelledby="dish-ctx-title">
                <header class="sheet-header"><h2 id="dish-ctx-title" class="sheet-title">{move || s.read("name")}</h2></header>
                <ul class="sheet-actions">
                    <Show when=move || s.data.with(|v| v["editable"] == true)>
                        {option(s,"servings","create-outline","Sửa khẩu phần")}
                    </Show>
                    {option(s,"copy","copy-outline","Sao chép sang ngày khác")}
                    {option(s,"move","swap-horizontal-outline","Di chuyển sang bữa khác")}
                    {option(s,"delete","trash-outline","Xoá khỏi bữa")}
                </ul>
                <button type="button" class="sheet-cancel" on:click=move |_| s.action("close")>"Huỷ"</button>
            </dialog>
        </div>
    }
}

fn option(
    s: Display,
    value: &'static str,
    icon: &'static str,
    label: &'static str,
) -> impl IntoView {
    view! {
        <li>
            <button type="button" class="sheet-action" class:sheet-action--danger=(value=="delete")
                on:click=move |_| s.send.run(json!({"type":"option","value":value}))>
                <ion-icon class="sheet-action-icon" name=icon aria-hidden="true"></ion-icon>
                <span class="sheet-action-label">{label}</span>
            </button>
        </li>
    }
}

fn meal_picker(s: Display) -> impl IntoView {
    let choices = [
        ("breakfast", "Sáng"),
        ("lunch", "Trưa"),
        ("dinner", "Tối"),
        ("snack", "Phụ"),
    ];
    view! {
        <div class="msp-backdrop" tabindex="-1" on:keydown=move |e| s.escape(&e.key())>
            <button type="button" class="msp-backdrop__dismiss" aria-label="Đóng chọn bữa" on:click=move |_| s.action("close")></button>
            <dialog class="msp-sheet" open aria-modal="true" aria-labelledby="msp-title">
                <h2 id="msp-title" class="msp-title">{move || s.read("title")}</h2>
                <div class="msp-grid">
                    {choices.into_iter().map(move |(meal,label)| {
                        let current=move || s.kind("move") && s.read("meal")==meal;
                        view! {
                            <button type="button" class="msp-chip" class:is-current=current
                                aria-pressed=move || current().to_string()
                                on:click=move |_| s.send.run(json!({"type":"slot","meal":meal}))>
                                <span class="msp-chip-label">{label}</span>
                            </button>
                        }
                    }).collect_view()}
                </div>
                <button type="button" class="msp-cancel" on:click=move |_| s.action("close")>"Huỷ"</button>
            </dialog>
        </div>
    }
}
