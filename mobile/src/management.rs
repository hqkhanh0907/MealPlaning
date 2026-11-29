use crate::meals::macros;
use crate::ui::{Page, Ui, action, field, format_number, number, primary, stack, text, title};
use day::prelude::*;
use healthmate_store::{management, meals};
use serde_json::{Value, json};

pub(crate) const CATEGORIES: [&str; 11] = [
    "Thịt",
    "Cá & Hải sản",
    "Trứng & Sữa",
    "Rau củ",
    "Ngũ cốc & Tinh bột",
    "Đậu & Hạt",
    "Dầu & Mỡ",
    "Gia vị",
    "Nước dùng & Nước chấm",
    "Trái cây",
    "Khác",
];

pub fn screen(ui: Ui) -> impl Piece {
    let ingredients = ui.ingredients;
    let query = ui.search;
    let limit = Signal::new(30usize);
    let data = ui.read(|db| Ok((meals::ingredients(db, "")?, meals::dishes(db, "")?)));
    let preferred = Signal::new(false);
    stack((
        title("Quản lý"),
        row((
            action("Nguyên liệu", ui, move || {
                ingredients.set(true);
                limit.set(30)
            }),
            action("Món ăn", ui, move || {
                ingredients.set(false);
                limit.set(30)
            }),
        )),
        field("Tìm kiếm", query),
        when(
            move || !ingredients.get(),
            move || {
                button(move || {
                    if preferred.get() {
                        "✓ Yêu thích"
                    } else {
                        "Yêu thích"
                    }
                })
                .action(move || preferred.set(!preferred.get()))
            },
        ),
        switch(
            move || ingredients.get(),
            move |&i| {
                if i {
                    primary("Thêm nguyên liệu", ui, move || {
                        ui.go(Page::EditIngredient(None))
                    })
                    .any()
                } else {
                    primary("Tạo món", ui, move || ui.go(Page::EditDish(None))).any()
                }
            },
        ),
        switch(
            move || {
                (
                    data.get(),
                    ingredients.get(),
                    query.get(),
                    limit.get(),
                    preferred.get(),
                )
            },
            move |(data, ingredients, q, count, favs)| {
                let Some((ingredients_list, dish_list)) = data else {
                    return label("Đang tải danh sách…").any();
                };
                let ingredient = *ingredients;
                let query = q.trim().to_lowercase();
                let entries: Vec<_> = (if ingredient {
                    ingredients_list
                } else {
                    dish_list
                })
                .iter()
                .filter(|d| {
                    text(d, "name").to_lowercase().contains(&query)
                        && (ingredient || !*favs || d["is_favorite"] == 1)
                })
                .collect();
                if entries.is_empty() {
                    return label(if ingredient {
                        "Không tìm thấy nguyên liệu nào"
                    } else {
                        "Không tìm thấy món ăn nào"
                    })
                    .any();
                }
                let more = entries.len() > *count;
                column((
                    column(
                        entries
                            .into_iter()
                            .take(*count)
                            .map(|item| {
                                let id = text(item, "id");
                                column((
                                    action(text(item, "name"), ui, move || {
                                        ui.go(if ingredient {
                                            Page::Ingredient(id.clone())
                                        } else {
                                            Page::Dish(id.clone())
                                        })
                                    }),
                                    label(if ingredient {
                                        format!(
                                            "{} · {} kcal / 100 g",
                                            text(item, "category"),
                                            format_number(number(item, "calories"))
                                        )
                                    } else {
                                        format!(
                                            "{} kcal / khẩu phần",
                                            format_number(number(item, "total_calories"))
                                        )
                                    }),
                                ))
                                .spacing(2.)
                            })
                            .collect::<Vec<_>>(),
                    )
                    .spacing(6.),
                    when(
                        move || more,
                        move || action("Xem thêm", ui, move || limit.update(|n| *n += 30)),
                    ),
                ))
                .spacing(8.)
                .any()
            },
        ),
    ))
}

fn confirm_delete(ui: Ui, name: &'static str, remove: impl Fn() + 'static + Clone) -> impl Piece {
    let confirm = Signal::new(false);
    column((
        action(name, ui, move || confirm.set(true)),
        when(
            move || confirm.get(),
            move || {
                let remove = remove.clone();
                row((
                    action("Giữ lại", ui, move || confirm.set(false)),
                    action("Xác nhận xóa", ui, remove),
                ))
            },
        ),
    ))
}

pub fn detail(ui: Ui, id: String, is_ingredient: bool) -> impl Piece {
    let lookup = id.clone();
    let data = ui.read(move |db| {
        if is_ingredient {
            Ok(meals::ingredients(db, "")?
                .into_iter()
                .find(|v| v["id"] == lookup))
        } else {
            meals::dish(db, &lookup)
        }
    });
    stack((
        action("Quay lại", ui, move || ui.go(Page::Management)),
        switch(
            move || data.get(),
            move |opt| match opt {
                None => label("Đang tải…").any(),
                Some(None) => label("Không tìm thấy dữ liệu.").any(),
                Some(Some(row)) => {
                    let edit = id.clone();
                    let delete = id.clone();
                    let fav = id.clone();
                    let favorite = row["is_favorite"] == 1;
                    let ingredients: Vec<_> = row["ingredients"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .map(|v| {
                            label(format!(
                                "{} · {} g",
                                text(v, "ingredient_name"),
                                format_number(number(v, "gram_weight"))
                            ))
                        })
                        .collect();
                    column((
                        title(text(row, "name")),
                        label(if is_ingredient {
                            "Giá trị dinh dưỡng trên 100 g"
                        } else {
                            "Giá trị dinh dưỡng mỗi khẩu phần"
                        }),
                        label(macros(row, if is_ingredient { "" } else { "total_" })),
                        when(
                            move || !is_ingredient,
                            move || {
                                let id = fav.clone();
                                action(
                                    if favorite {
                                        "Bỏ yêu thích"
                                    } else {
                                        "Yêu thích"
                                    },
                                    ui,
                                    move || {
                                        let id = id.clone();
                                        ui.mutate(
                                            move |db| meals::set_favorite(db, &id, !favorite),
                                            move |_| ui.reload(),
                                        )
                                    },
                                )
                            },
                        ),
                        column(ingredients).spacing(4.),
                        primary(
                            if is_ingredient {
                                "Sửa nguyên liệu"
                            } else {
                                "Sửa món"
                            },
                            ui,
                            move || {
                                ui.go(if is_ingredient {
                                    Page::EditIngredient(Some(edit.clone()))
                                } else {
                                    Page::EditDish(Some(edit.clone()))
                                })
                            },
                        ),
                        confirm_delete(
                            ui,
                            if is_ingredient {
                                "Xóa nguyên liệu"
                            } else {
                                "Xóa món ăn"
                            },
                            move || {
                                let id = delete.clone();
                                ui.mutate(
                                    move |db| {
                                        if is_ingredient {
                                            management::delete_ingredient(db, &id)
                                        } else {
                                            management::delete_dish(db, &id)
                                        }
                                    },
                                    move |_| ui.go(Page::Management),
                                )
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

pub fn ingredient_editor(ui: Ui, id: Option<String>) -> impl Piece {
    let lookup = id.clone();
    let init = ui.read(move |db| match lookup {
        Some(id) => meals::ingredients(db, "")?
            .into_iter()
            .find(|v| v["id"] == id)
            .ok_or_else(|| {
                healthmate_store::Error::InvalidInput("Không tìm thấy nguyên liệu.".into())
            }),
        None => Ok(json!({})),
    });
    stack((
        action("Quay lại", ui, move || ui.go(Page::Management)),
        switch(
            move || init.get(),
            move |source| match source {
                None => label("Đang tải…").any(),
                Some(v) => {
                    let name = Signal::new(text(v, "name"));
                    let cat = Signal::new(v["category"].as_str().unwrap_or("Khác").to_owned());
                    let keys = ["calories", "protein", "carbs", "fat", "fiber"];
                    let amounts = keys.map(|k| Signal::new(format_number(number(v, k))));
                    let save_id = id.clone();
                    column((
                        title(if id.is_some() {
                            "Sửa nguyên liệu"
                        } else {
                            "Thêm nguyên liệu"
                        }),
                        field("Tên nguyên liệu", name),
                        label("Nhóm nguyên liệu"),
                        column(
                            CATEGORIES
                                .into_iter()
                                .map(|c| {
                                    button(move || {
                                        if cat.get() == c {
                                            format!("✓ {c}")
                                        } else {
                                            c.into()
                                        }
                                    })
                                    .action(move || cat.set(c.into()))
                                })
                                .collect::<Vec<_>>(),
                        ),
                        label("Giá trị dinh dưỡng trên 100 g"),
                        column(
                            [
                                "Năng lượng (kcal)",
                                "Protein (g)",
                                "Carbs (g)",
                                "Fat (g)",
                                "Fiber (g)",
                            ]
                            .into_iter()
                            .zip(amounts)
                            .map(|(s, v)| field(s, v))
                            .collect::<Vec<_>>(),
                        ),
                        primary("Lưu nguyên liệu", ui, move || {
                            let mut v = json!({"name":name.get().trim(),"category":cat.get()});
                            for (k, s) in keys.iter().zip(amounts) {
                                let Some(n) = s
                                    .get()
                                    .trim()
                                    .replace(',', ".")
                                    .parse::<f64>()
                                    .ok()
                                    .filter(|n| n.is_finite() && *n >= 0.)
                                else {
                                    ui.message.set("Giá trị dinh dưỡng không hợp lệ.".into());
                                    return;
                                };
                                v[*k] = json!(n);
                            }
                            let id = save_id.clone();
                            ui.mutate(
                                move |db| management::save_ingredient(db, id.as_deref(), &v),
                                move |id| ui.go(Page::Ingredient(id)),
                            )
                        }),
                    ))
                    .spacing(8.)
                    .any()
                }
            },
        ),
    ))
}

pub fn dish_editor(ui: Ui, id: Option<String>) -> impl Piece {
    let key = id.clone();
    let data = ui.read(move |db| {
        let v = if let Some(id) = key {
            meals::dish(db, &id)?.ok_or_else(|| {
                healthmate_store::Error::InvalidInput("Không tìm thấy món ăn.".into())
            })?
        } else {
            Value::Null
        };
        Ok((v, meals::ingredients(db, "")?))
    });
    stack((
        action("Quay lại", ui, move || ui.go(Page::Management)),
        switch(
            move || data.get(),
            move |opt| match opt {
                None => label("Đang tải…").any(),
                Some((old, choices)) => {
                    let name = Signal::new(text(old, "name"));
                    let desc = Signal::new(text(old, "description"));
                    let serving = Signal::new(
                        old["servings"]
                            .as_f64()
                            .map(format_number)
                            .unwrap_or_else(|| "1".into()),
                    );
                    let rows = Signal::new(
                        old["ingredients"]
                            .as_array()
                            .into_iter()
                            .flatten()
                            .map(|v| {
                                (
                                    text(v, "ingredient_id"),
                                    text(v, "ingredient_name"),
                                    number(v, "gram_weight"),
                                )
                            })
                            .collect::<Vec<_>>(),
                    );
                    let which = Signal::new(None::<(String, String)>);
                    let grams = Signal::new("100".to_owned());
                    let search = Signal::new(String::new());
                    let choices = choices.clone();
                    let save_id = id.clone();
                    column((title(if id.is_some(){"Sửa món"}else{"Thêm món"}),field("Tên món ăn",name),field("Mô tả",desc),field("Số khẩu phần của công thức",serving),
                title("Nguyên liệu"),switch(move||rows.get(),move|list|column(list.iter().map(|(iid,label,g)|{
                    let id=iid.clone();let val=label.clone();let amount=*g;let remove=id.clone();
                    row((action(format!("{val} · {} g",format_number(amount)),ui,move||{which.set(Some((id.clone(),val.clone())));grams.set(format_number(amount));}),
                       action("Bỏ",ui,move||rows.update(|v|v.retain(|(i,_,_)|i!=&remove)))))
                }).collect::<Vec<_>>())),
                field("Tìm nguyên liệu",search),
                switch(move||search.get(),move|q|{let s=q.trim().to_lowercase();column(choices.iter().filter(|v|!s.is_empty()&&text(v,"name").to_lowercase().contains(&s)).take(30).map(|v|{
                    let id=text(v,"id");let name=text(v,"name");action(name.clone(),ui,move||{which.set(Some((id.clone(),name.clone())));search.set(String::new());})
                }).collect::<Vec<_>>())}),
                switch(move||which.get(),move|p|match p{None=>label("").any(),Some((id,n))=>{let id=id.clone();let n=n.clone();
                    column((label(n.clone()),field("Khối lượng (g)",grams),action("Thêm hoặc cập nhật nguyên liệu",ui,move||{
                        let Some(g)=grams.get().trim().replace(',',".").parse::<f64>().ok().filter(|g|g.is_finite()&&*g>0.)else{ui.message.set("Khối lượng phải lớn hơn 0 g.".into());return};
                        rows.update(|r|{if let Some(row)=r.iter_mut().find(|x|x.0==id){row.2=g;}else{r.push((id.clone(),n.clone(),g));}});which.set(None);
                    }))).any()
                }}),
                primary("Lưu món",ui,move||{
                    let Some(n)=serving.get().trim().replace(',',".").parse::<f64>().ok().filter(|n|n.is_finite()&&*n>0.)else{ui.message.set("Số khẩu phần không hợp lệ.".into());return};
                    let body=json!({"name":name.get().trim(),"description":desc.get().trim(),"servings":n});
                    let portions:Vec<_>=rows.get().into_iter().map(|(ingredient_id,_,gram_weight)|management::Portion{ingredient_id,gram_weight}).collect();
                    let id=save_id.clone();ui.mutate(move|db|management::save_dish(db,id.as_deref(),&body,&portions),move|id|ui.go(Page::Dish(id)))
                })
            )).spacing(8.).any()
                }
            },
        ),
    ))
}
