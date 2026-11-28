use leptos::{mount::mount_to, prelude::*};
use wasm_bindgen::prelude::*;
use web_sys::HtmlElement;
#[wasm_bindgen]
pub struct DashboardTabs {
    unmount: Option<Box<dyn FnOnce()>>,
    owner: Owner,
}
#[wasm_bindgen(js_name=mountDashboardTabs)]
pub fn mount_tabs(root: HtmlElement, go: js_sys::Function) -> DashboardTabs {
    let owner = Owner::new();
    let mounted=owner.with(||mount_to(root,move||{
        let tabs=[("dashboard","home-outline","Tổng quan","/tabs/dashboard"),("calendar","calendar-outline","Lịch ăn","/tabs/calendar"),("management","restaurant-outline","Quản lý","/tabs/management"),("fitness","barbell-outline","Tập luyện","/training/today")];
        view!{
          <div class="ion-page apple-tab-bar rust-dashboard-tabs">
            <div class="rust-dashboard-tab-content"><app-leptos-dashboard class="ion-page" data-rust-startup="dashboard"></app-leptos-dashboard></div>
            <ion-tab-bar selected-tab="dashboard" prop:selectedTab="dashboard">
             {tabs.into_iter().map(|(tab,icon,label,path)|{
               let go=go.clone(); let selected=tab=="dashboard";
               view!{<ion-tab-button tab=tab data-testid=format!("tab-{tab}") selected=selected prop:selected=selected on:click=move|e:web_sys::MouseEvent|{
                 if e.button()==0 && !e.ctrl_key()&&!e.meta_key()&&!e.alt_key()&&!e.shift_key(){e.prevent_default();let _=go.call1(&JsValue::UNDEFINED,&path.into());}
               }><ion-icon name=icon aria-hidden="true"></ion-icon><ion-label>{label}</ion-label></ion-tab-button>}
             }).collect_view()}
            </ion-tab-bar>
          </div>
        }
    }));
    DashboardTabs {
        unmount: Some(Box::new(move || drop(mounted))),
        owner,
    }
}
impl Drop for DashboardTabs {
    fn drop(&mut self) {
        if let Some(drop) = self.unmount.take() {
            drop()
        }
        self.owner.cleanup();
    }
}
