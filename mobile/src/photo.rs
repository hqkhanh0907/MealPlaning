use crate::ui::{Page, Ui, action, primary, stack, title};
use day::prelude::*;
#[cfg(target_os = "android")]
use healthmate_android::{
    photos::{Request, Source},
    platform,
};
#[cfg(target_os = "android")]
pub fn recover() -> Result<(), String> {
    let store = platform::photo_store().map_err(|e| e.to_string())?;
    platform::recover_photos(&store).map_err(|e| e.to_string())
}
#[cfg(not(target_os = "android"))]
pub fn recover() -> Result<(), String> {
    Ok(())
}

#[cfg(target_os = "android")]
pub fn screen(ui: Ui) -> impl Piece {
    let user = ui.account.get().expect("account route");
    let date = ui.date;
    let meal = Signal::new("lunch".to_owned());
    let refresh = Signal::new(0usize);
    let rows = Signal::new(Vec::<Request>::new());
    let version = Signal::new(0usize);
    let owner = user.key.owner.clone();
    let session = user.key.clone();
    Effect::new(move || {
        let pass = refresh.get();
        version.set(pass);
        let owner = owner.clone();
        let key = session.clone();
        day::task(async move {
            while ui.page.get() == Page::MealPhoto && version.get() == pass {
                if ui.account.get().as_ref().map(|a| &a.key) != Some(&key) {
                    break;
                }
                let id = owner.clone();
                match day::spawn_blocking(move || {
                    let store = platform::photo_store().map_err(|e| e.to_string())?;
                    store.for_owner(&id).map_err(|e| e.to_string())
                })
                .await
                {
                    Ok(Ok(data)) => {
                        let waiting = data
                            .iter()
                            .any(|r| matches!(r.status.as_str(), "pending" | "received"));
                        if rows.get() != data {
                            rows.set(data);
                        }
                        if !waiting {
                            break;
                        }
                    }
                    Ok(Err(msg)) => {
                        ui.message.set(msg);
                        break;
                    }
                    Err(_) => break,
                }
                day::sleep(700).await;
            }
        });
    });
    let launch = move |source| {
        let Some(account) = ui.account.get() else {
            return;
        };
        let key = account.key.clone();
        let date = date.get().to_string();
        let slot = meal.get();
        let launched = healthmate_services::production_sessions().with_current(&key, |_| {
            Ok(platform::photo_store().and_then(|store| {
                platform::launch_photo(&store, &key.owner, &key.generation, &date, &slot, source)
            }))
        });
        match launched {
            Ok(Ok(_)) => {
                ui.message.set(String::new());
                refresh.update(|n| *n += 1);
            }
            Ok(Err(e)) => ui.message.set(e.to_string()),
            Err(_) => ui.message.set("Phiên đăng nhập đã thay đổi.".into()),
        }
    };
    stack((
        action("Quay lại", ui, move || ui.go(Page::Dashboard)),
        title("Ghi bữa ăn từ ảnh"),
        label(move || format!("Bữa ăn · {}", date.get().format("%d/%m/%Y"))),
        row(crate::meals::SLOTS
            .into_iter()
            .map(|(id, name)| action(name, ui, move || meal.set(id.into())))
            .collect::<Vec<_>>()),
        label(move || {
            crate::meals::SLOTS
                .iter()
                .find(|x| x.0 == meal.get())
                .map(|x| x.1)
                .unwrap_or("")
        }),
        primary("Chụp ảnh", ui, move || launch(Source::Camera)),
        action("Chọn từ thư viện", ui, move || {
            launch(Source::Gallery)
        }),
        switch(
            move || rows.get(),
            move |list| {
                column(
                    list.iter()
                        .map(|request| {
                            let id = request.id.clone();
                            let recover = request.generation != user.key.generation;
                            let show = request.status == "ready";
                            let confirm = Signal::new(false);
                            let dismiss = id.clone();
                            let choose = move || {
                                ui.photo_id.set(Some(id.clone()));
                                ui.photo_recovery.set(recover);
                                ui.go(Page::Ai(crate::ai_features::AiRoute::Photo))
                            };
                            let slot = crate::meals::SLOTS
                                .iter()
                                .find(|x| x.0 == request.meal)
                                .map_or("", |x| x.1);
                            column((
                                label(format!("{} · {slot}", request.date)),
                                label(match request.status.as_str() {
                                    "ready" if recover => "Ảnh từ lần đăng nhập trước của bạn.",
                                    "ready" => "Ảnh đã sẵn sàng.",
                                    "failed" => "Không thể xử lý ảnh.",
                                    _ => "Đang chờ ảnh…",
                                }),
                                when(
                                    move || show,
                                    move || {
                                        let choose = choose.clone();
                                        action(
                                            if recover {
                                                "Dùng lại ảnh từ phiên trước"
                                            } else {
                                                "Xem ảnh để phân tích"
                                            },
                                            ui,
                                            move || {
                                                if recover { confirm.set(true) } else { choose() }
                                            },
                                        )
                                    },
                                ),
                                when(move || confirm.get(), {
                                    let id = request.id.clone();
                                    move || {
                                        let id = id.clone();
                                        primary(
                                            "Xác nhận dùng lại ảnh này",
                                            ui,
                                            move || {
                                                ui.photo_id.set(Some(id.clone()));
                                                ui.photo_recovery.set(true);
                                                ui.go(Page::Ai(crate::ai_features::AiRoute::Photo))
                                            },
                                        )
                                    }
                                }),
                                action("Bỏ ảnh", ui, move || {
                                    let Some(account) = ui.account.get() else {
                                        return;
                                    };
                                    let id = dismiss.clone();
                                    let current = account.key.clone();
                                    ui.run(
                                        move || {
                                            healthmate_services::production_sessions()
                                                .with_current(&current, |_| {
                                                    Ok(platform::photo_store()
                                                        .map_err(|e| e.to_string())
                                                        .and_then(|store| {
                                                            store
                                                                .dismiss(&id, &current.owner)
                                                                .map_err(|e| e.to_string())
                                                        }))
                                                })
                                                .map_err(|_| "Phiên đăng nhập đã thay đổi.")?
                                        },
                                        move |_| refresh.update(|n| *n += 1),
                                    );
                                }),
                            ))
                            .align(HAlign::Leading)
                            .spacing(7.)
                        })
                        .collect::<Vec<_>>(),
                )
                .align(HAlign::Leading)
                .spacing(12.)
            },
        ),
    ))
}
#[cfg(not(target_os = "android"))]
pub fn screen(_ui: Ui) -> impl Piece {
    label("Ảnh bữa ăn dùng trên Android.")
}
