use crate::{fitness::mount_fitness, region::RegionHandle};
use healthmate_domain::fitness::{exercise_facts, load_factor, load_label};
use js_sys::{Function, Reflect};
use serde_json::Value;
use std::{borrow::Cow, collections::BTreeMap};
use wasm_bindgen::{JsCast, prelude::*};
use web_sys::{Element, Event, HtmlElement, HtmlInputElement};

type EventHandler = Closure<dyn FnMut(Event)>;

fn error(message: &str) -> JsValue {
    js_sys::Error::new(message).into()
}

fn find(root: &Element, selector: &str) -> Result<Element, JsValue> {
    root.query_selector(selector)?
        .ok_or_else(|| error(&format!("Missing history element: {selector}")))
}

fn fragment(root: &Element, tag: &str, template: &str) -> Result<Element, JsValue> {
    let element = root
        .owner_document()
        .ok_or_else(|| error("Missing history document"))?
        .create_element(tag)?;
    element.set_inner_html(template);
    Ok(element)
}

fn text(value: &Value) -> &str {
    value.as_str().unwrap_or_default()
}

fn rows(value: &Value) -> &[Value] {
    value.as_array().map_or(&[], Vec::as_slice)
}

fn set_text(element: &Element, text: &str) {
    if element.text_content().as_deref() != Some(text) {
        element.set_text_content(Some(text));
    }
}

fn toggle_attribute(element: &Element, name: &str, enabled: bool) -> Result<(), JsValue> {
    if enabled != element.has_attribute(name) {
        if enabled {
            element.set_attribute(name, "")?;
        } else {
            element.remove_attribute(name)?;
        }
    }
    Ok(())
}

fn show(element: &Element, visible: bool) -> Result<(), JsValue> {
    toggle_attribute(element, "hidden", !visible)
}

fn children(element: &Element) -> impl Iterator<Item = Element> {
    std::iter::successors(element.first_element_child(), Element::next_element_sibling)
}

fn message(element: &Element, value: &str) -> Result<(), JsValue> {
    set_text(element, value);
    show(element, !value.is_empty())
}

fn dispatch(action: &Function, kind: &str, session: &str, value: &str) {
    let _ = action.call3(
        &JsValue::UNDEFINED,
        &kind.into(),
        &session.into(),
        &value.into(),
    );
}

fn target(event: &Event) -> Option<Element> {
    event.target()?.dyn_into().ok()
}

fn action_target(event: &Event) -> Option<Element> {
    target(event)?
        .closest("[data-history-action]")
        .ok()
        .flatten()
}

fn session_id(element: &Element) -> String {
    element
        .closest("[data-history-session]")
        .ok()
        .flatten()
        .and_then(|session| session.get_attribute("data-history-session"))
        .unwrap_or_default()
}

struct Listener {
    root: HtmlElement,
    event: &'static str,
    callback: EventHandler,
}

impl Listener {
    fn new(
        root: &HtmlElement,
        event: &'static str,
        callback: EventHandler,
    ) -> Result<Self, JsValue> {
        root.add_event_listener_with_callback(event, callback.as_ref().unchecked_ref())?;
        Ok(Self {
            root: root.clone(),
            event,
            callback,
        })
    }
}

impl Drop for Listener {
    fn drop(&mut self) {
        let _ = self.root.remove_event_listener_with_callback(
            self.event,
            self.callback.as_ref().unchecked_ref(),
        );
    }
}

struct Part {
    handle: RegionHandle,
    _action: Closure<dyn FnMut(JsValue)>,
}

impl Part {
    fn new(
        root: Element,
        kind: &str,
        snapshot: &Value,
        action: &Function,
        session: &str,
    ) -> Result<Self, JsValue> {
        let action = action.clone();
        let session = session.to_owned();
        let callback = Closure::<dyn FnMut(JsValue)>::new(move |event| {
            let field = |name: &str| {
                Reflect::get(&event, &name.into())
                    .ok()
                    .and_then(|value| value.as_string())
                    .unwrap_or_default()
            };
            dispatch(&action, &field("type"), &session, &field("value"));
        });
        let handle = mount_fitness(
            root.dyn_into::<HtmlElement>()?,
            kind,
            &snapshot.to_string(),
            callback.as_ref().unchecked_ref::<Function>().clone(),
        )?;
        Ok(Self {
            handle,
            _action: callback,
        })
    }

    fn update(&self, snapshot: &Value) -> Result<(), JsValue> {
        self.handle.update(&snapshot.to_string())
    }
}

struct Editor {
    id: String,
    form: Element,
    original_button: Element,
    weight: HtmlInputElement,
    amount: HtmlInputElement,
}

impl Editor {
    fn new(
        details: &Element,
        exercises: &Value,
        editor: &Value,
        template: &str,
    ) -> Result<Self, JsValue> {
        let id = text(&editor["setId"]);
        let exercise_id = text(&editor["exerciseId"]);
        let (exercise_index, set_index, set) = rows(exercises)
            .iter()
            .enumerate()
            .filter(|(_, exercise)| exercise["id"] == exercise_id)
            .find_map(|(exercise_index, exercise)| {
                rows(&exercise["sets"])
                    .iter()
                    .enumerate()
                    .find(|(_, set)| set["id"] == id)
                    .map(|(set_index, set)| (exercise_index + 1, set_index + 1, set))
            })
            .ok_or_else(|| error("Missing history set to edit"))?;
        let row = find(
            details,
            &format!(
                ".session-exercise:nth-of-type({exercise_index}) .session-sets > li:nth-child({set_index})"
            ),
        )?;
        let original_button = find(&row, "ion-button")?;
        let form = fragment(details, "form", template)?;
        form.set_class_name("session-set-editor");
        form.set_attribute("novalidate", "")?;
        form.set_attribute(
            "aria-label",
            &format!("Sửa thông số hiệp {}", set["set_number"]),
        )?;

        let factor = load_factor(exercise_id);
        let timed = editor["timed"].as_bool().unwrap_or_default();
        let per_side = exercise_facts(exercise_id).is_some_and(|facts| facts.per_side);
        set_text(
            &find(&form, "label[for=history-set-weight]")?,
            if factor == 2 {
                load_label(exercise_id)
            } else {
                "Tạ (kg)"
            },
        );
        set_text(
            &find(&form, "label[for=history-set-amount]")?,
            match (timed, per_side) {
                (true, true) => "Tập mỗi bên (giây)",
                (true, false) => "Tập (giây)",
                (false, true) => "Số lần mỗi bên",
                (false, false) => "Số lần",
            },
        );
        let weight = find(&form, "#history-set-weight")?.dyn_into::<HtmlInputElement>()?;
        let amount = find(&form, "#history-set-amount")?.dyn_into::<HtmlInputElement>()?;
        weight.set_max(&(500 / u16::from(factor)).to_string());
        amount.set_max(if timed { "86400" } else { "100" });
        let state = Self {
            id: id.into(),
            form,
            original_button,
            weight,
            amount,
        };
        row.append_child(&state.form)?;
        show(&state.original_button, false)?;
        Ok(state)
    }

    fn update(&self, state: &Value, saving: bool, action_error: &str) -> Result<(), JsValue> {
        for (input, key) in [(&self.weight, "weight"), (&self.amount, "amount")] {
            let value = text(&state[key]);
            if input.value() != value {
                input.set_value(value);
            }
            input.set_disabled(saving);
        }
        message(&find(&self.form, "[role=alert]")?, action_error)?;
        toggle_attribute(
            &find(&self.form, "[data-history-action=clear]")?,
            "disabled",
            saving,
        )?;
        let submit = find(&self.form, "button[type=submit]")?;
        toggle_attribute(&submit, "disabled", saving)?;
        set_text(
            &submit,
            if saving {
                "Đang lưu…"
            } else {
                "Lưu thay đổi"
            },
        );
        Ok(())
    }
}

impl Drop for Editor {
    fn drop(&mut self) {
        self.form.remove();
        let _ = show(&self.original_button, true);
    }
}

struct Card {
    element: Element,
    editor: Option<Editor>,
    summary: Part,
    details: Part,
    replay: Part,
    details_root: Element,
    rendered_exercises: Value,
    details_disabled: bool,
    snapshot: Value,
}

impl Card {
    fn new(
        root: &Element,
        id: &str,
        view: &Value,
        template: &str,
        action: &Function,
    ) -> Result<Self, JsValue> {
        let element = fragment(root, "li", template)?;
        element.set_class_name("session-card");
        element.set_attribute("data-history-session", id)?;
        let details_root = find(&element, "[data-history-details]")?;
        Ok(Self {
            summary: Part::new(find(&element, "summary")?, "summary", view, action, id)?,
            details: Part::new(details_root.clone(), "details", view, action, id)?,
            replay: Part::new(
                find(&element, "[data-history-replay]")?,
                "replay",
                view,
                action,
                id,
            )?,
            element,
            editor: None,
            details_root,
            rendered_exercises: view["exercises"].clone(),
            details_disabled: view["saving"].as_bool().unwrap_or_default(),
            snapshot: view.clone(),
        })
    }

    fn update(
        &mut self,
        id: &str,
        view: &Value,
        state: &Value,
        editor_template: &str,
    ) -> Result<(), JsValue> {
        let saving = state["saving"].as_bool().unwrap_or_default();
        let action_error = text(&state["actionError"]);
        let edit = &state["editor"];
        let editing = edit["sessionId"] == id;
        if self.snapshot != *view {
            self.summary.update(view)?;
            self.replay.update(view)?;
            self.snapshot.clone_from(view);
        }

        if !editing
            || self
                .editor
                .as_ref()
                .is_some_and(|editor| edit["setId"] != editor.id)
        {
            self.editor = None;
        }
        if editing {
            // Updating the details region replaces its rows and would remove the active form.
            if self.editor.is_none() {
                self.editor = Some(Editor::new(
                    &self.details_root,
                    &self.rendered_exercises,
                    edit,
                    editor_template,
                )?);
            }
            if let Some(editor) = &self.editor {
                editor.update(edit, saving, action_error)?;
            }
            if self.details_disabled != saving {
                for exercise in children(&self.details_root) {
                    if let Some(sets) = exercise.query_selector(".session-sets")? {
                        for row in children(&sets) {
                            if let Some(button) = row.query_selector(":scope > ion-button")? {
                                toggle_attribute(&button, "disabled", saving)?;
                            }
                        }
                    }
                }
                self.details_disabled = saving;
            }
        } else if self.rendered_exercises != view["exercises"] || self.details_disabled != saving {
            self.details.update(view)?;
            self.rendered_exercises.clone_from(&view["exercises"]);
            self.details_disabled = saving;
        }

        let deleting = state["deleting"] == id;
        let confirm = find(&self.element, ".session-delete")?;
        show(&confirm, deleting)?;
        let button = find(&self.element, "[data-history-action=requestDelete]")?;
        show(&button, !deleting)?;
        toggle_attribute(&button, "disabled", saving)?;
        if deleting {
            message(&find(&confirm, "[role=alert]")?, action_error)?;
            let cancel = find(&confirm, "[data-history-action=clear]")?;
            let submit = find(&confirm, "[data-history-action=confirmDelete]")?;
            toggle_attribute(&cancel, "disabled", saving)?;
            toggle_attribute(&submit, "disabled", saving)?;
            set_text(
                &submit,
                if saving {
                    "Đang xóa…"
                } else {
                    "Xóa buổi tập"
                },
            );
        }
        Ok(())
    }
}

impl Drop for Card {
    fn drop(&mut self) {
        self.element.remove();
    }
}

struct Week {
    element: Element,
    cards: BTreeMap<String, Card>,
}

impl Week {
    fn new(root: &Element, key: &str, template: &str) -> Result<Self, JsValue> {
        let element = fragment(root, "div", template)?;
        element.set_class_name("week-block");
        element.set_attribute("data-history-week", key)?;
        Ok(Self {
            element,
            cards: BTreeMap::new(),
        })
    }
}

impl Drop for Week {
    fn drop(&mut self) {
        self.element.remove();
    }
}

fn place(parent: &Element, child: &Element, next: Option<&Element>) -> Result<(), JsValue> {
    if child.parent_element().as_ref() != Some(parent)
        || child.next_element_sibling().as_ref() != next
    {
        parent.insert_before(child, next.map(AsRef::as_ref))?;
    }
    Ok(())
}

fn snapshot(value: &Value) -> Result<Cow<'_, Value>, JsValue> {
    if let Some(json) = value.as_str() {
        serde_json::from_str(json)
            .map(Cow::Owned)
            .map_err(|err| error(&err.to_string()))
    } else {
        Ok(Cow::Borrowed(value))
    }
}

pub(super) struct Frame {
    root: HtmlElement,
    action: Function,
    listeners: Vec<Listener>,
    trend: Option<Part>,
    weeks: BTreeMap<String, Week>,
    week_template: String,
    session_template: String,
    editor_template: String,
}

impl Frame {
    pub(super) fn new(root: HtmlElement, action: Function) -> Result<Frame, JsValue> {
        root.set_inner_html(include_str!("frame.html"));
        let mut frame = Frame {
            root,
            action,
            listeners: Vec::new(),
            trend: None,
            weeks: BTreeMap::new(),
            week_template: String::new(),
            session_template: String::new(),
            editor_template: String::new(),
        };
        frame.week_template = find(&frame.root, "[data-history-template=week]")?.inner_html();
        frame.session_template = find(&frame.root, "[data-history-template=session]")?.inner_html();
        frame.editor_template = find(&frame.root, "[data-history-template=editor]")?.inner_html();
        frame.listen("click", |event, action| {
            let Some(button) = action_target(&event) else {
                return;
            };
            let kind = button
                .get_attribute("data-history-action")
                .unwrap_or_default();
            if kind == "navigate" && event.default_prevented() {
                return;
            }
            event.prevent_default();
            if !button.has_attribute("disabled") {
                let value = button.get_attribute("href").unwrap_or_default();
                dispatch(action, &kind, &session_id(&button), &value);
            }
        })?;
        frame.listen("ionTabButtonClick", |event, action| {
            if let Some(button) = action_target(&event)
                && button.get_attribute("data-history-action").as_deref() == Some("navigate")
                && let Some(href) = button.get_attribute("href")
            {
                event.stop_propagation();
                dispatch(action, "navigate", "", &href);
            }
        })?;
        frame.listen("input", |event, action| {
            if let Some(input) =
                target(&event).and_then(|element| element.dyn_into::<HtmlInputElement>().ok())
                && let Some(kind) = input.get_attribute("data-history-input")
            {
                dispatch(action, &kind, &session_id(&input), &input.value());
            }
        })?;
        frame.listen("submit", |event, action| {
            if let Some(form) = target(&event).filter(|element| {
                element
                    .matches("form.session-set-editor")
                    .unwrap_or_default()
            }) {
                event.prevent_default();
                dispatch(action, "saveSet", &session_id(&form), "");
            }
        })?;
        Ok(frame)
    }

    fn listen(
        &mut self,
        event: &'static str,
        handler: impl Fn(Event, &Function) + 'static,
    ) -> Result<(), JsValue> {
        let action = self.action.clone();
        self.listeners.push(Listener::new(
            &self.root,
            event,
            Closure::new(move |event| handler(event, &action)),
        )?);
        Ok(())
    }

    pub(super) fn update(&mut self, view: &Value) -> Result<(), JsValue> {
        let loading = view["loading"].as_bool().unwrap_or_default();
        let error = text(&view["error"]);
        let groups = rows(&view["groups"]);
        let loaded = !loading && error.is_empty();
        let has_sessions = loaded && !groups.is_empty();
        let error_block = find(&self.root, "[data-history-error]")?;
        show(&find(&self.root, "[data-history-loading]")?, loading)?;
        show(&error_block, !loading && !error.is_empty())?;
        set_text(&find(&error_block, "[role=alert]")?, error);
        show(
            &find(&self.root, "[data-history-empty]")?,
            loaded && groups.is_empty(),
        )?;
        show(&find(&self.root, "[data-history-workouts]")?, has_sessions)?;
        if !has_sessions {
            self.trend = None;
            self.weeks.clear();
            return Ok(());
        }

        let trend = snapshot(&view["trend"])?;
        if let Some(part) = &self.trend {
            part.update(&trend)?;
        } else {
            self.trend = Some(Part::new(
                find(&self.root, "[data-history-trend]")?,
                "trend",
                &trend,
                &self.action,
                "",
            )?);
        }
        message(
            &find(&self.root, "[data-history-replay-error]")?,
            text(&view["replayError"]),
        )?;

        let list = find(&self.root, ".history-list")?;
        self.weeks
            .retain(|key, _| groups.iter().any(|group| group["weekStartIso"] == *key));
        let mut next_week = None;
        for group in groups.iter().rev() {
            let start = text(&group["weekStartIso"]);
            let week = match self.weeks.entry(start.to_owned()) {
                std::collections::btree_map::Entry::Occupied(entry) => entry.into_mut(),
                std::collections::btree_map::Entry::Vacant(entry) => {
                    entry.insert(Week::new(&list, start, &self.week_template)?)
                }
            };
            place(&list, &week.element, next_week.as_ref())?;
            next_week = Some(week.element.clone());
            let sessions = rows(&group["sessions"]);
            set_text(&find(&week.element, "h2")?, text(&group["weekLabel"]));
            set_text(
                &find(&week.element, ".week-block__count")?,
                &format!("{} buổi", sessions.len()),
            );
            let session_list = find(&week.element, ".session-list")?;
            week.cards
                .retain(|id, _| sessions.iter().any(|session| session["raw"]["id"] == *id));
            let mut next_card = None;
            for session in sessions.iter().rev() {
                let id = text(&session["raw"]["id"]);
                let display = snapshot(&session["view"])?;
                let card = match week.cards.entry(id.to_owned()) {
                    std::collections::btree_map::Entry::Occupied(entry) => entry.into_mut(),
                    std::collections::btree_map::Entry::Vacant(entry) => entry.insert(Card::new(
                        &session_list,
                        id,
                        &display,
                        &self.session_template,
                        &self.action,
                    )?),
                };
                place(&session_list, &card.element, next_card.as_ref())?;
                next_card = Some(card.element.clone());
                card.update(id, &display, view, &self.editor_template)?;
            }
        }
        Ok(())
    }
}

impl Drop for Frame {
    fn drop(&mut self) {
        self.listeners.clear();
        self.weeks.clear();
        self.trend = None;
        if let Ok(Some(content)) = self.root.query_selector("ion-content")
            && let Some(doc) = self.root.owner_document()
            && let Ok(page) = doc.create_element("div")
        {
            // Ionic can still measure fullscreen content after the view has been detached.
            page.set_class_name("ion-page");
            let _ = page.append_child(&content);
            content.set_text_content(None);
        }
        self.root.set_text_content(None);
    }
}
