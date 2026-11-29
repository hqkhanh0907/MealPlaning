use crate::{
    account::{self, Account},
    workspace,
};
use chrono::{Local, NaiveDate};
use day::prelude::*;
use serde_json::Value;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Page {
    Start,
    Account,
    Onboard,
    Dashboard,
    Calendar,
    Management,
    Fitness,
    Settings,
    Plans,
    Plan(String),
    Progress,
    Devices,
    Body,
    Goals,
    Targets,
    Groq,
    Reminders,
    MealPhoto,
    Ai(crate::ai_features::AiRoute),
    PlanDish(String),
    Dish(String),
    Ingredient(String),
    EditIngredient(Option<String>),
    EditDish(Option<String>),
    Workout(String),
    ChooseExercise(String),
}
#[derive(Clone, Copy)]
pub struct Ui {
    pub undo: Signal<Option<(healthmate_client_sync::SessionKey, Value)>>,
    pub photo_id: Signal<Option<String>>,
    pub photo_recovery: Signal<bool>,
    pub page: Signal<Page>,
    pub account: Signal<Option<Account>>,
    pub date: Signal<NaiveDate>,
    pub ingredients: Signal<bool>,
    pub search: Signal<String>,
    pub busy: Signal<bool>,
    pub message: Signal<String>,
    revision: Signal<u64>,
}
impl Ui {
    pub fn new() -> Self {
        Self {
            undo: Signal::new(None),
            photo_id: Signal::new(None),
            photo_recovery: Signal::new(false),
            page: Signal::new(Page::Start),
            account: Signal::new(None),
            date: Signal::new(Local::now().date_naive()),
            ingredients: Signal::new(true),
            search: Signal::new(String::new()),
            busy: Signal::new(false),
            message: Signal::new(String::new()),
            revision: Signal::new(0),
        }
    }
    pub fn go(self, page: Page) {
        if !self.busy.get() {
            self.message.set(String::new());
            self.page.set(page);
        }
    }
    pub fn reload(self) {
        self.revision.update(|n| *n += 1);
    }
    pub fn route_key(self) -> (Page, u64) {
        (self.page.get(), self.revision.get())
    }
    pub fn back(self) {
        let page = match self.page.get() {
            Page::Dish(_) | Page::Ingredient(_) | Page::EditDish(_) | Page::EditIngredient(_) => {
                Page::Management
            }
            Page::PlanDish(_) => Page::Calendar,
            Page::ChooseExercise(id) => Page::Workout(id),
            Page::Workout(_) => Page::Fitness,
            Page::Plan(_) => Page::Plans,
            Page::Plans | Page::Progress => Page::Fitness,
            Page::Devices
            | Page::Body
            | Page::Goals
            | Page::Targets
            | Page::Groq
            | Page::Reminders => Page::Settings,
            Page::MealPhoto => Page::Dashboard,
            Page::Ai(route) => match route {
                crate::ai_features::AiRoute::IngredientLookup
                | crate::ai_features::AiRoute::DishAutofill => Page::Management,
                crate::ai_features::AiRoute::Training => Page::Fitness,
                crate::ai_features::AiRoute::DayPlan
                | crate::ai_features::AiRoute::MealSuggestions => Page::Calendar,
                crate::ai_features::AiRoute::Photo => Page::MealPhoto,
                crate::ai_features::AiRoute::Insight => Page::Dashboard,
            },
            Page::Calendar | Page::Fitness | Page::Management | Page::Settings => Page::Dashboard,
            _ => return,
        };
        self.go(page)
    }
    pub fn may_go_back(self) -> bool {
        !self.busy.get()
            && matches!(
                self.page.get(),
                Page::Calendar
                    | Page::Management
                    | Page::Fitness
                    | Page::Settings
                    | Page::Plans
                    | Page::Plan(_)
                    | Page::Progress
                    | Page::Devices
                    | Page::Body
                    | Page::Goals
                    | Page::Targets
                    | Page::Groq
                    | Page::Reminders
                    | Page::MealPhoto
                    | Page::Ai(_)
                    | Page::PlanDish(_)
                    | Page::Dish(_)
                    | Page::Ingredient(_)
                    | Page::EditDish(_)
                    | Page::EditIngredient(_)
                    | Page::Workout(_)
                    | Page::ChooseExercise(_)
            )
    }
    pub fn tabs(self) -> bool {
        matches!(
            self.page.get(),
            Page::Dashboard | Page::Calendar | Page::Management | Page::Fitness
        )
    }
    pub fn run<T: Send + 'static>(
        self,
        work: impl FnOnce() -> Result<T, String> + Send + 'static,
        next: impl FnOnce(T) + 'static,
    ) {
        if self.busy.get() {
            return;
        }
        self.busy.set(true);
        self.message.set(String::new());
        day::task(async move {
            let result = day::spawn_blocking(work).await;
            self.busy.set(false);
            match result {
                Ok(Ok(value)) => next(value),
                Ok(Err(msg)) => self.message.set(msg),
                Err(_) => self
                    .message
                    .set("Không thực hiện được thao tác. Hãy thử lại.".into()),
            }
        });
    }
    pub fn begin(self) {
        self.run(
            || {
                let user = account::current()?;
                let has_profile = match user.as_ref() {
                    Some(u) => workspace::open_profile(&u.key)?,
                    None => false,
                };
                Ok((user, has_profile))
            },
            move |(user, has_profile)| {
                let target = user
                    .as_ref()
                    .map(|_| {
                        if has_profile {
                            Page::Dashboard
                        } else {
                            Page::Onboard
                        }
                    })
                    .unwrap_or(Page::Account);
                self.account.set(user);
                self.go(target);
            },
        )
    }
    pub fn enter(self, account: Account) {
        let key = account.key.clone();
        self.undo.set(None);
        self.photo_id.set(None);
        self.photo_recovery.set(false);
        self.account.set(Some(account));
        self.run(
            move || workspace::open_profile(&key),
            move |initialized| {
                self.go(if initialized {
                    Page::Dashboard
                } else {
                    Page::Onboard
                })
            },
        );
    }
    pub fn mutate<T: Send + 'static>(
        self,
        action: impl FnOnce(&mut rusqlite::Connection) -> healthmate_store::Result<T> + Send + 'static,
        next: impl FnOnce(T) + 'static,
    ) {
        let Some(user) = self.account.get() else {
            return;
        };
        if self.busy.get() {
            return;
        }
        self.busy.set(true);
        self.message.set(String::new());
        day::task(async move {
            let key = user.key.clone();
            let result = day::spawn_blocking(move || workspace::with_db(&key, action)).await;
            if self.account.get().as_ref().map(|a| &a.key) != Some(&user.key) {
                self.busy.set(false);
                return;
            }
            match result {
                Ok(Ok(value)) => {
                    let scheduled = workspace::enqueue(user.key).await;
                    self.busy.set(false);
                    next(value);
                    if let Err(message) = scheduled {
                        self.message.set(format!("Đã lưu trên máy. {message}"));
                    }
                }
                Ok(Err(msg)) => {
                    self.busy.set(false);
                    self.message.set(msg);
                }
                Err(_) => {
                    self.busy.set(false);
                    self.message.set("Không ghi được dữ liệu trên máy.".into());
                }
            }
        });
    }
    pub fn read<T: Clone + Send + 'static>(
        self,
        action: impl FnOnce(&mut rusqlite::Connection) -> healthmate_store::Result<T> + Send + 'static,
    ) -> Signal<Option<T>> {
        let data = Signal::new(None);
        let Some(user) = self.account.get() else {
            return data;
        };
        day::task(async move {
            let key = user.key.clone();
            match day::spawn_blocking(move || workspace::with_db(&key, action)).await {
                Ok(Ok(value)) if self.account.get().as_ref().map(|a| &a.key) == Some(&user.key) => {
                    data.set(Some(value))
                }
                Ok(Err(msg)) => self.message.set(msg),
                Err(_) => self.message.set("Không tải được dữ liệu.".into()),
                _ => {}
            };
        });
        data
    }
}
pub fn text(v: &Value, key: &str) -> String {
    v[key].as_str().unwrap_or_default().into()
}
pub fn number(v: &Value, key: &str) -> f64 {
    v[key].as_f64().unwrap_or(0.0)
}
pub fn format_number(n: f64) -> String {
    let mut s = format!("{:.1}", n);
    if s.ends_with(".0") {
        s.truncate(s.len() - 2);
    }
    s.replace('.', ",")
}
pub fn search_key(value: &str) -> String {
    use unicode_normalization::UnicodeNormalization;
    value
        .nfd()
        .filter(|c| !('\u{0300}'..='\u{036f}').contains(c))
        .map(|c| match c {
            'đ' | 'Đ' => 'd',
            x => x,
        })
        .collect::<String>()
        .to_lowercase()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}
pub const INK: Color = Color::hex(0x17213a);
pub const PRIMARY: Color = Color::hex(0x3049bf);
pub const MUTED: Color = Color::hex(0x596078);
pub const CANVAS: Color = Color::hex(0xf5f7fc);
pub fn title(s: impl Into<String>) -> impl Piece {
    label(s.into())
        .font(Font::System(25.))
        .weight(FontWeight::Bold)
        .color(INK)
}
pub fn section_title(s: impl Into<String>) -> impl Piece {
    label(s.into())
        .font(Font::System(17.))
        .weight(FontWeight::Semibold)
        .color(INK)
}
pub fn brand() -> impl Piece {
    label("HealthMate AI")
        .font(Font::System(16.))
        .weight(FontWeight::Bold)
        .color(PRIMARY)
}
pub fn primary(s: &'static str, ui: Ui, f: impl Fn() + 'static) -> impl Piece {
    label(s)
        .font(Font::System(16.))
        .weight(FontWeight::Semibold)
        .color(Color::hex(0xffffff))
        .padding(12.)
        .grow(Dimension::Width)
        .background(PRIMARY)
        .corner_radius(12.)
        .on_tap(move || {
            if !ui.busy.get() {
                f()
            }
        })
        .a11y(move |a| a.role(Role::Button).label(s))
}
pub fn action(s: impl Into<String>, ui: Ui, f: impl Fn() + 'static) -> impl Piece {
    let name = s.into();
    let label_name = name.clone();
    label(name)
        .font(Font::System(15.))
        .weight(FontWeight::Semibold)
        .color(PRIMARY)
        .padding(6.)
        .min_height(44.)
        .on_tap(move || {
            if !ui.busy.get() {
                f()
            }
        })
        .a11y(move |a| a.role(Role::Button).label(label_name))
}
pub fn icon_button(
    s: &'static str,
    asset: &'static str,
    ui: Ui,
    f: impl Fn() + 'static,
) -> impl Piece {
    vector(day::VectorName::from(asset.to_owned()))
        .tint(PRIMARY)
        .frame(22., 22.)
        .padding(10.)
        .frame(44., 44.)
        .on_tap(move || {
            if !ui.busy.get() {
                f()
            }
        })
        .a11y(move |a| a.role(Role::Button).label(s))
}
pub fn field(s: &'static str, value: Signal<String>) -> impl Piece {
    text_field(value).placeholder(s).grow(Dimension::Width)
}
pub fn stack(p: impl PieceSeq + 'static) -> impl Piece {
    scroll(
        column(p)
            .align(HAlign::Leading)
            .grow(Dimension::Width)
            .spacing(14.)
            .padding(18.),
    )
    .grow(Dimension::Height)
}
pub fn card(p: impl PieceSeq + 'static) -> impl Piece {
    column(p)
        .align(HAlign::Leading)
        .spacing(8.)
        .padding(16.)
        .grow(Dimension::Width)
        .background(Color::hex(0xffffff))
        .corner_radius(14.)
}
pub fn tab_bar(ui: Ui) -> impl Piece {
    let tabs = [
        ("Tổng quan", "tab_home", Page::Dashboard),
        ("Lịch ăn", "tab_calendar", Page::Calendar),
        ("Quản lý", "tab_meals", Page::Management),
        ("Tập luyện", "tab_fitness", Page::Fitness),
    ];
    row(tabs
        .into_iter()
        .map(|(name, asset, tab)| {
            let icon_tab = tab.clone();
            let text_tab = tab.clone();
            let active_tab = tab.clone();
            let nav_tab = tab.clone();
            column((
                vector(day::VectorName::from(asset.to_owned()))
                    .tint(move || {
                        if ui.page.get() == icon_tab {
                            PRIMARY
                        } else {
                            MUTED
                        }
                    })
                    .decorative()
                    .frame(22., 22.),
                label(name)
                    .font(Font::System(11.))
                    .weight(FontWeight::Semibold)
                    .color(move || {
                        if ui.page.get() == text_tab {
                            PRIMARY
                        } else {
                            MUTED
                        }
                    }),
            ))
            .spacing(3.)
            .width(65.)
            .grow(Dimension::Width)
            .height(54.)
            .on_tap(move || ui.go(nav_tab.clone()))
            .a11y(move |a| {
                a.role(Role::Tab)
                    .label(name)
                    .selected(move || ui.page.get() == active_tab)
            })
        })
        .collect::<Vec<_>>())
    .grow(Dimension::Width)
    .background(Color::hex(0xfbfcff))
    .a11y(|a| a.role(Role::TabList).label("Điều hướng"))
}
