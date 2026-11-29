use crate::{
    account,
    ui::{Page, Ui, action, field, primary, stack, title},
    workspace,
};
use day::prelude::*;
use healthmate_client_sync::Action;

pub fn screen(ui: Ui) -> impl Piece {
    let user = ui.account.get().expect("account route");
    let back = ui;
    let syncuser = user.clone();
    let name_user = user.clone();
    let logout_user = user.clone();
    let name = Signal::new(user.name.clone());
    let confirm = Signal::new(false);
    let syncing = Signal::new(String::new());
    stack((
        action("Quay lại", ui, move || back.go(Page::Dashboard)),
        title("Cài đặt"),
        title("Tài khoản"),
        label(format!("Tên đăng nhập: {}", user.username)),
        field("Họ và tên", name),
        action("Lưu họ và tên", ui, move || {
            let k = name_user.key.clone();
            let v = name.get();
            ui.run(
                move || {
                    crate::backend::accounts()
                        .map_err(|_| "Chưa kết nối được.")?
                        .rename(&k, &v)
                        .map_err(|e| e.user_message(false))
                },
                move |account| {
                    ui.account.set(Some(account.into()));
                    ui.message.set("Đã lưu họ và tên.".into())
                },
            );
        }),
        column((
            action("Cơ thể", ui, move || ui.go(Page::Body)),
            action("Mục tiêu và vận động", ui, move || {
                ui.go(Page::Goals)
            }),
            action("Mục tiêu hằng ngày", ui, move || ui.go(Page::Targets)),
            action("Nhắc nhở", ui, move || ui.go(Page::Reminders)),
            action("Khóa API Groq", ui, move || ui.go(Page::Groq)),
        ))
        .align(HAlign::Leading)
        .spacing(3.)
        .grow(Dimension::Width),
        title("Đồng bộ"),
        when(
            move || !user.reason.is_empty(),
            || label("Cần đăng nhập lại để đồng bộ. Dữ liệu trên máy vẫn còn."),
        ),
        label(move || syncing.get()),
        primary("Đồng bộ ngay", ui, move || {
            let k = syncuser.key.clone();
            ui.run(
                move || workspace::sync(&k, Action::Sync, || false, "manual"),
                move |report| {
                    let msg = match report.status.as_str() {
                        "synced" => "Đã đồng bộ.",
                        "offline" => "Ngoại tuyến. Dữ liệu đang chờ đồng bộ.",
                        "conflict" => "Dữ liệu hai thiết bị có thay đổi khác nhau.",
                        "reauth_required" => "Đăng nhập lại để đồng bộ.",
                        _ => "Đã kiểm tra đồng bộ.",
                    };
                    syncing.set(msg.into());
                },
            )
        }),
        action("Thiết bị đã đăng nhập", ui, move || {
            ui.go(Page::Devices)
        }),
        action("Đăng xuất", ui, move || confirm.set(true)),
        when(
            move || confirm.get(),
            move || {
                let key = logout_user.key.clone();
                row((
                    action("Ở lại", ui, move || confirm.set(false)),
                    action("Xác nhận đăng xuất", ui, move || {
                        let k = key.clone();
                        ui.run(
                            move || account::logout(&k),
                            move |_| {
                                ui.account.set(None);
                                ui.photo_id.set(None);
                                ui.photo_recovery.set(false);
                                ui.search.set(String::new());
                                ui.go(Page::Account)
                            },
                        )
                    }),
                ))
            },
        ),
    ))
}
pub fn devices(ui: Ui) -> impl Piece {
    let devices = Signal::new(Vec::new());
    let user = ui.account.get().expect("account route");
    let k = user.key.clone();
    ui.run(
        move || {
            crate::backend::accounts()
                .map_err(|_| "Chưa kết nối được.")?
                .devices(&k)
                .map_err(|e| e.user_message(false))
        },
        move |v| devices.set(v),
    );
    stack((
        action("Quay lại", ui, move || ui.go(Page::Settings)),
        title("Thiết bị đã đăng nhập"),
        switch(
            move || {
                devices
                    .get()
                    .into_iter()
                    .map(|d| (d.id, d.label, d.current))
                    .collect::<Vec<_>>()
            },
            move |list| {
                column(
                    list.iter()
                        .map(|(id, name, current)| {
                            let id = id.clone();
                            let current = *current;
                            let key = user.key.clone();
                            let confirm = Signal::new(false);
                            column((
                                label(if current {
                                    format!("{name} · Thiết bị này")
                                } else {
                                    name.clone()
                                }),
                                when(
                                    move || !current,
                                    move || {
                                        action("Thu hồi phiên", ui, move || confirm.set(true))
                                    },
                                ),
                                when(
                                    move || confirm.get(),
                                    move || {
                                        let key = key.clone();
                                        let id = id.clone();
                                        row((
                                            action("Giữ lại", ui, move || confirm.set(false)),
                                            action("Xác nhận thu hồi", ui, move || {
                                                let key = key.clone();
                                                let id = id.clone();
                                                ui.run(
                                                    move || {
                                                        crate::backend::accounts()
                                                            .map_err(|_| "Chưa kết nối được.")?
                                                            .revoke_device(&key, &id)
                                                            .map_err(|e| e.user_message(false))
                                                    },
                                                    move |_| ui.reload(),
                                                );
                                            }),
                                        ))
                                    },
                                ),
                            ))
                            .spacing(6.)
                        })
                        .collect::<Vec<_>>(),
                )
                .spacing(10.)
            },
        ),
    ))
}
