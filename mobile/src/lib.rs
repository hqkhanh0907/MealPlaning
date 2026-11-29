mod account;
mod ai_features;
mod backend;
mod fitness;
mod groq;
mod login;
mod management;
mod meals;
mod onboarding;
mod photo;
mod profile_settings;
mod reminders;
mod settings;
mod ui;
mod workspace;

use day::prelude::*;
use ui::{Page, Ui};

day::resources!();
day::day_start!(options:res::window_options(),root);

pub fn root() -> impl Piece {
    day::set_appearance(Some(false));
    let ui = Ui::new();
    if let Err(e) = photo::recover() {
        ui.message.set(e);
    }
    ui.begin();
    column((
        switch(
            move || ui.route_key(),
            move |(page, _)| match page {
                Page::Start => ui::stack((
                    ui::brand(),
                    label(move || {
                        if ui.busy.get() {
                            "Đang mở hồ sơ…"
                        } else {
                            "Không mở được hồ sơ."
                        }
                    }),
                    when(
                        move || !ui.busy.get(),
                        move || ui::action("Thử lại", ui, move || ui.begin()),
                    ),
                ))
                .any(),
                Page::Account => login::screen(ui).any(),
                Page::Onboard => onboarding::screen(ui).any(),
                Page::Dashboard => meals::dashboard(ui).any(),
                Page::Calendar => meals::calendar(ui).any(),
                Page::Management => management::screen(ui).any(),
                Page::PlanDish(meal) => meals::picker(ui, meal.clone()).any(),
                Page::Ingredient(id) => management::detail(ui, id.clone(), true).any(),
                Page::Dish(id) => management::detail(ui, id.clone(), false).any(),
                Page::EditIngredient(id) => management::ingredient_editor(ui, id.clone()).any(),
                Page::EditDish(id) => management::dish_editor(ui, id.clone()).any(),
                Page::Fitness => fitness::screen(ui).any(),
                Page::Workout(id) => fitness::session(ui, id.clone()).any(),
                Page::ChooseExercise(id) => fitness::picker(ui, id.clone()).any(),
                Page::Plans => fitness::plans(ui).any(),
                Page::Plan(id) => fitness::plan(ui, id.clone()).any(),
                Page::Progress => fitness::progress(ui).any(),
                Page::Settings => settings::screen(ui).any(),
                Page::Body => profile_settings::body(ui).any(),
                Page::Goals => profile_settings::goals(ui).any(),
                Page::Targets => profile_settings::targets(ui).any(),
                Page::Groq => groq::screen(ui).any(),
                Page::Reminders => reminders::screen(ui).any(),
                Page::MealPhoto => photo::screen(ui).any(),
                Page::Ai(route) => ai_features::screen(ui, *route).any(),
                Page::Devices => settings::devices(ui).any(),
            },
        )
        .grow(Dimension::Height),
        when(
            move || !ui.message.get().is_empty(),
            move || {
                label(move || ui.message.get())
                    .color(Color::hex(0x8e362a))
                    .padding(8.)
            },
        ),
        when(move || ui.tabs(), move || ui::tab_bar(ui)),
    ))
    .background(Color::hex(0xfbfCff))
    .on_system_back(move || ui.may_go_back(), move || ui.back())
}
