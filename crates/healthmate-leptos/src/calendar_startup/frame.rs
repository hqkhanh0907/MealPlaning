use super::frame::overlays::Display;
use super::*;
use crate::calendar::browser::CalendarHandle;
use leptos::{mount::mount_to, prelude::*};
mod logging;
mod overlays;
pub(super) struct Frame {
    calendar: Option<CalendarHandle>,
    picker: Option<(u32, logging::Logging)>,
    content: HtmlElement,
    undo: HtmlElement,
    display: Display,
    dispatch: Rc<dyn Fn(Value)>,
    _callback: Closure<dyn Fn(JsValue)>,
    unmount: Option<Box<dyn FnOnce()>>,
    owner: Owner,
}
fn find(root: &HtmlElement, selector: &str) -> Result<HtmlElement, JsValue> {
    root.query_selector(selector)?
        .ok_or_else(|| js_sys::Error::new("Calendar DOM is unavailable"))?
        .dyn_into()
        .map_err(Into::into)
}
impl Frame {
    pub(super) fn mount(
        root: HtmlElement,
        model: &Value,
        send: impl Fn(Value) + 'static,
    ) -> Result<Self, JsValue> {
        let owner = Owner::new();
        let dispatch: Rc<dyn Fn(Value)> = Rc::new(send);
        let display = owner.with(|| Display::new(Rc::clone(&dispatch)));
        let nav = Rc::clone(&dispatch);
        let mounted=owner.with(||mount_to(root.clone(),move||view!{
     <ion-header translucent prop:translucent=true><ion-toolbar><ion-title>"Lịch ăn"</ion-title><ion-buttons slot="end">
      <ion-button aria-label="Cài đặt" on:click=move |_|nav(json!({"type":"openSettings"}))><ion-icon slot="icon-only" name="settings-outline"></ion-icon></ion-button>
     </ion-buttons></ion-toolbar><div class="calendar-controls"></div></ion-header>
     <ion-content fullscreen prop:fullscreen=true><app-leptos-calendar-body data-calendar-renderer="leptos"></app-leptos-calendar-body><div class="undo-toast" slot="fixed"></div></ion-content>
     {overlays::view(display)}
   }));
        let controls = find(&root, ".calendar-controls")?;
        let content = find(&root, "ion-content")?;
        let body = find(&root, "app-leptos-calendar-body")?;
        let undo = find(&root, ".undo-toast")?;
        let forward = Rc::clone(&dispatch);
        let cb = Closure::new(move |a: JsValue| {
            if let Ok(value) = decode(&a) {
                forward(value);
            }
        });
        let calendar = crate::calendar::browser::mount(
            controls,
            body,
            undo.clone(),
            &model.to_string(),
            cb.as_ref().unchecked_ref::<Function>().clone(),
        )?;
        Ok(Self {
            calendar: Some(calendar),
            picker: None,
            content,
            undo,
            display,
            dispatch,
            _callback: cb,
            unmount: Some(Box::new(move || drop(mounted))),
            owner,
        })
    }
    pub(super) fn update(
        &self,
        model: &Value,
        dialog: &Value,
        picker: &Value,
    ) -> Result<(), JsValue> {
        if let Some(c) = &self.calendar {
            c.update(&model.to_string())?;
        }
        if model["undo"].is_null() {
            self.undo.set_attribute("style", "display:none")?;
        } else {
            self.undo.remove_attribute("style")?;
        }
        self.display.set(dialog.clone());
        if let Some((_, p)) = &self.picker
            && !picker.is_null()
        {
            p.update(picker)?;
        }
        Ok(())
    }
    pub(super) fn open_picker(
        &mut self,
        root: HtmlElement,
        model: &Value,
        id: u32,
    ) -> Result<(), JsValue> {
        let dispatch = Rc::clone(&self.dispatch);
        let scoped = Rc::new(move |mut event: Value| {
            event["pickerId"] = json!(id);
            dispatch(event);
        });
        self.picker = Some((id, logging::Logging::mount(root, model, scoped)?));
        Ok(())
    }
    pub(super) fn close_picker(&mut self, id: u32) {
        if self
            .picker
            .as_ref()
            .is_some_and(|(active, _)| *active == id)
        {
            self.picker.take();
        }
    }
    pub(super) fn focus(&self, meal: &str, id: &str) -> bool {
        self.calendar
            .as_ref()
            .is_some_and(|c| c.focus_pending(meal, id))
    }
}
impl Drop for Frame {
    fn drop(&mut self) {
        self.picker.take();
        self.calendar.take();
        if let Some(unmount) = self.unmount.take() {
            unmount();
        }
        // Ionic's queued fullscreen bounds check still reads parentElement after disconnection.
        if let Some(holder) = self
            .content
            .owner_document()
            .and_then(|doc| doc.create_element("div").ok())
        {
            let _ = holder.append_child(&self.content);
        }
        self.owner.cleanup();
    }
}
