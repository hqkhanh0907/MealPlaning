use leptos::{mount::mount_to, prelude::*};
use wasm_bindgen::prelude::*;
use web_sys::HtmlElement;

#[wasm_bindgen]
pub struct DashboardTabs {
    unmount: Option<Box<dyn FnOnce()>>,
    calendar: RwSignal<bool>,
    owner: Owner,
}
#[wasm_bindgen(js_name=mountDashboardTabs)]
pub fn mount_tabs(
    root: HtmlElement,
    go: js_sys::Function,
    includes_calendar: Option<bool>,
) -> DashboardTabs {
    let owner = Owner::new();
    let calendar = owner.with(|| RwSignal::new(false));
    let includes_calendar = includes_calendar == Some(true);
    let mounted=owner.with(||mount_to(root,move||{
        let tabs=[("dashboard","home-outline","Tổng quan","/tabs/dashboard"),("calendar","calendar-outline","Lịch ăn","/tabs/calendar"),("management","restaurant-outline","Quản lý","/tabs/management"),("fitness","barbell-outline","Tập luyện","/training/today")];
        let selected=move||if calendar.get() {"calendar"}else{"dashboard"};
        view!{
            <div class="ion-page apple-tab-bar rust-dashboard-tabs">
                <div class="rust-dashboard-tab-content">
                    <app-leptos-dashboard class="ion-page" class:ion-page-hidden=move||calendar.get() data-rust-startup="dashboard"></app-leptos-dashboard>
                    <Show when=move||includes_calendar>
                        <app-leptos-calendar class="ion-page" class:ion-page-hidden=move||!calendar.get() data-rust-startup="calendar"></app-leptos-calendar>
                    </Show>
                </div>
                <ion-tab-bar selected-tab=selected prop:selectedTab=selected>
                    {tabs.into_iter().map(|(tab,icon,label,path)|{
                        let go=go.clone();
                        let active=move||selected()==tab;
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
        calendar,
        owner,
    }
}
#[wasm_bindgen]
impl DashboardTabs {
    #[wasm_bindgen(js_name=selectCalendar)]
    pub fn select_calendar(&self, active: bool) {
        self.calendar.set(active);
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
