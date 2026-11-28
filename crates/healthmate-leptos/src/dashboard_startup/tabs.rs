use leptos::{mount::mount_to, prelude::*};
use wasm_bindgen::prelude::*;
use web_sys::HtmlElement;

#[wasm_bindgen]
pub struct DashboardTabs {
    unmount: Option<Box<dyn FnOnce()>>,
    selected: RwSignal<&'static str>,
    owner: Owner,
}
#[wasm_bindgen(js_name=mountDashboardTabs)]
pub fn mount_tabs(
    root: HtmlElement,
    go: js_sys::Function,
    includes_calendar: Option<bool>,
    includes_management: Option<bool>,
    includes_fitness: Option<bool>,
) -> DashboardTabs {
    let owner = Owner::new();
    let selected = owner.with(|| RwSignal::new("dashboard"));
    let includes_calendar = includes_calendar == Some(true);
    let includes_management = includes_management == Some(true);
    let includes_fitness = includes_fitness == Some(true);
    let mounted=owner.with(||mount_to(root,move||{
        let tabs=[("dashboard","home-outline","Tổng quan","/tabs/dashboard"),("calendar","calendar-outline","Lịch ăn","/tabs/calendar"),("management","restaurant-outline","Quản lý","/tabs/management"),("fitness","barbell-outline","Tập luyện","/training/today")];
        view!{
            <div class="ion-page apple-tab-bar rust-dashboard-tabs">
                <div class="rust-dashboard-tab-content">
                    <app-leptos-dashboard class="ion-page" class:ion-page-hidden=move||selected.get()!="dashboard" data-rust-startup="dashboard"></app-leptos-dashboard>
                    <Show when=move||includes_calendar>
                        <app-leptos-calendar class="ion-page" class:ion-page-hidden=move||selected.get()!="calendar" data-rust-startup="calendar"></app-leptos-calendar>
                    </Show>
                    <Show when=move||includes_management>
                        <div class="ion-page" class:ion-page-hidden=move||selected.get()!="management" data-rust-startup="management"></div>
                    </Show>
                    <Show when=move||includes_fitness>
                        <div class="ion-page" class:ion-page-hidden=move||selected.get()!="fitness" data-workout-host=""></div>
                    </Show>
                </div>
                <ion-tab-bar class:ion-hide=move||selected.get()=="fitness" selected-tab=move||selected.get() prop:selectedTab=move||selected.get()>
                    {tabs.into_iter().map(|(tab,icon,label,path)|{
                        let go=go.clone();
                        let active=move||selected.get()==tab;
                        view!{
                            <ion-tab-button tab=tab data-testid=format!("tab-{tab}") selected=active prop:selected=active on:click=move|e:web_sys::MouseEvent|{
                                if e.button()==0&&!e.ctrl_key()&&!e.meta_key()&&!e.alt_key()&&!e.shift_key(){
                                    e.prevent_default();let _=go.call1(&JsValue::UNDEFINED,&path.into());
                                }
                            }>
                                <ion-icon name=icon aria-hidden="true"></ion-icon><ion-label>{label}</ion-label>
                            </ion-tab-button>
                        }
                    }).collect_view()}
                </ion-tab-bar>
            </div>
        }
    }));
    DashboardTabs {
        unmount: Some(Box::new(move || drop(mounted))),
        selected,
        owner,
    }
}
#[wasm_bindgen]
impl DashboardTabs {
    #[wasm_bindgen(js_name=selectCalendar)]
    pub fn select_calendar(&self, active: bool) {
        self.selected
            .set(if active { "calendar" } else { "dashboard" });
    }
    #[wasm_bindgen(js_name=selectTab)]
    pub fn select_tab(&self, tab: &str) {
        self.selected.set(match tab {
            "calendar" => "calendar",
            "management" => "management",
            "fitness" => "fitness",
            _ => "dashboard",
        });
    }
}
impl Drop for DashboardTabs {
    fn drop(&mut self) {
        if let Some(unmount) = self.unmount.take() {
            unmount();
        }
        self.owner.cleanup();
    }
}
