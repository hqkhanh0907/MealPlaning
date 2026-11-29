use crate::ui::{Page, Ui, action, primary, stack, title};
use day::prelude::*;
use healthmate_services::production_groq;

pub fn screen(ui: Ui) -> impl Piece {
    if let Some(w) = day::current_window().or_else(day::initial_window) {
        w.set_content_protected(true);
        Scope::current().on_cleanup(move || w.set_content_protected(false));
    }
    let user = ui.account.get().expect("account route");
    let read = user.key.clone();
    let state = Signal::new(None::<(bool, String)>);
    let key_input = Signal::new(String::new());
    ui.run(
        move || {
            production_groq()
                .status(&read)
                .map(|s| (s.configured, s.revision))
                .map_err(|e| e.ai_message().to_owned())
        },
        move |s| state.set(Some(s)),
    );
    let clear = Signal::new(false);
    stack((
        action("Quay lại", ui, move || ui.go(Page::Settings)),
        title("Groq"),
        switch(
            move || state.get(),
            move |s| match s {
                None => label("Đang đọc trạng thái khóa…").any(),
                Some((configured, revision)) => {
                    let rev = revision.clone();
                    let remove_rev = revision.clone();
                    let key = user.key.clone();
                    let remove_key = key.clone();
                    let yes = *configured;
                    column((
                        label(if yes {
                            "Đã cấu hình khóa Groq."
                        } else {
                            "Chưa cấu hình khóa Groq."
                        }),
                        secure_field(key_input).placeholder("Khóa API Groq"),
                        primary("Lưu khóa", ui, move || {
                            let input = key_input.get();
                            let k = key.clone();
                            let r = rev.clone();
                            ui.run(
                                move || {
                                    production_groq()
                                        .configure(&k, &r, &input)
                                        .map_err(|e| e.ai_message().to_owned())
                                },
                                move |v| {
                                    key_input.set(String::new());
                                    state.set(Some((v.configured, v.revision)));
                                    ui.message.set("Đã lưu khóa Groq.".into());
                                },
                            )
                        }),
                        when(
                            move || yes,
                            move || action("Xóa khóa", ui, move || clear.set(true)),
                        ),
                        when(
                            move || clear.get(),
                            move || {
                                let key = remove_key.clone();
                                let rev = remove_rev.clone();
                                row((
                                    action("Giữ lại", ui, move || clear.set(false)),
                                    action("Xác nhận xóa", ui, move || {
                                        let k = key.clone();
                                        let r = rev.clone();
                                        ui.run(
                                            move || {
                                                production_groq()
                                                    .clear(&k, &r)
                                                    .map_err(|e| e.ai_message().to_owned())
                                            },
                                            move |v| {
                                                key_input.set(String::new());
                                                clear.set(false);
                                                state.set(Some((v.configured, v.revision)));
                                                ui.message.set("Đã xóa khóa Groq.".into());
                                            },
                                        );
                                    }),
                                ))
                            },
                        ),
                    ))
                    .spacing(10.)
                    .any()
                }
            },
        ),
    ))
}
