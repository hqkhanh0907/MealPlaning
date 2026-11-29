use crate::{
    account,
    ui::{Ui, action, brand, field, primary, stack, title},
};
use day::prelude::*;

pub fn screen(ui: Ui) -> impl Piece {
    let register = Signal::new(false);
    let username = Signal::new(String::new());
    let password = Signal::new(String::new());
    let name = Signal::new(String::new());
    let submit = move || {
        let username = username.get();
        let secret = password.get();
        let full_name = register.get().then(|| name.get());
        if let Err(err) = account::validate(&username, &secret, full_name.as_deref()) {
            ui.message.set(err.into());
            return;
        }
        ui.run(
            move || account::authenticate(&username, &secret, full_name.as_deref()),
            move |who| {
                password.set(String::new());
                ui.enter(who);
            },
        );
    };
    stack((
        brand(),
        switch(
            move || register.get(),
            |&reg| {
                title(if reg {
                    "Tạo tài khoản"
                } else {
                    "Đăng nhập"
                })
            },
        ),
        label(move || {
            if register.get() {
                "Tạo hồ sơ để lên lịch ăn và tập luyện."
            } else {
                "Xem lịch ăn và ghi buổi tập của bạn."
            }
        }),
        when(move || register.get(), move || field("Họ và tên", name)),
        field("Tên đăng nhập", username),
        secure_field(password)
            .placeholder("Mật khẩu")
            .on_submit(submit),
        switch(
            move || register.get(),
            move |&v| {
                primary(
                    if v {
                        "Tạo tài khoản"
                    } else {
                        "Đăng nhập"
                    },
                    ui,
                    submit,
                )
            },
        ),
        label(move || {
            if register.get() {
                "Đã có tài khoản?"
            } else {
                "Chưa có tài khoản?"
            }
        }),
        switch(
            move || register.get(),
            move |&v| {
                action(
                    if v {
                        "Đăng nhập"
                    } else {
                        "Tạo tài khoản"
                    },
                    ui,
                    move || {
                        ui.message.set(String::new());
                        register.set(!v);
                    },
                )
            },
        ),
    ))
}
