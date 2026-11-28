use super::*;
use crate::{fitness::mount_fitness, region::RegionHandle};
use healthmate_domain::fitness::{is_timed_exercise, load_factor};
use std::collections::BTreeMap;
use web_sys::{Element, Event};
pub(super) struct Frame {
    root: HtmlElement,
    modal: Element,
    callback: Closure<dyn FnMut(JsValue)>,
    click: Closure<dyn FnMut(Event)>,
    dismissed: Closure<dyn FnMut(Event)>,
    _dismiss_gate: Closure<dyn FnMut() -> Promise>,
    regions: BTreeMap<&'static str, (RegionHandle, Value)>,
    open: bool,
    summary: Value,
}
fn element(root: &Element, key: &str) -> Result<Element, JsValue> {
    root.query_selector(key)?
        .ok_or_else(|| fail(&format!("Missing workout field {key}")))
}
fn attr(root: &Element, sel: &str, text: &str) -> Result<(), JsValue> {
    let n = element(root, sel)?;
    if n.text_content().as_deref() != Some(text) {
        n.set_text_content(Some(text));
    }
    Ok(())
}
fn display(root: &Element, sel: &str, show: bool) -> Result<(), JsValue> {
    let n = element(root, sel)?;
    if show {
        n.remove_attribute("hidden")?;
    } else {
        n.set_attribute("hidden", "")?;
    }
    Ok(())
}
thread_local! { static WORKOUT_NUMBER: js_sys::Intl::NumberFormat = {
 let options=js_sys::Object::new();Reflect::set(&options,&"maximumFractionDigits".into(),&2.into()).unwrap_throw();
 js_sys::Intl::NumberFormat::new(&js_sys::Array::of1(&"vi-VN".into()),&options)
}; }
pub(super) fn number(n: f64) -> String {
    WORKOUT_NUMBER.with(|f| {
        f.format()
            .call1(&JsValue::UNDEFINED, &n.into())
            .unwrap_throw()
            .as_string()
            .unwrap_or_default()
    })
}
pub(super) fn title(ex: &Value) -> &str {
    ex["exercise_name_vi"]
        .as_str()
        .filter(|n| !n.is_empty())
        .or_else(|| ex["exercise_name"].as_str())
        .unwrap_or("")
}
fn count(s: &Value) -> usize {
    s["exercises"]
        .as_array()
        .into_iter()
        .flatten()
        .flat_map(|e| e["sets"].as_array().into_iter().flatten())
        .filter(|s| s["status"] == "logged")
        .count()
}
pub(super) fn last(home: &Value, id: &str) -> String {
    let Some(l) = home["last"]
        .as_array()
        .and_then(|x| x.iter().find(|m| m["exercise_id"] == id))
    else {
        return String::new();
    };
    let factor = load_factor(id);
    let kg = l["weight_kg"].as_f64().unwrap_or(0.);
    let prefix = if kg == 0. {
        String::new()
    } else {
        format!(
            "{} kg{} · ",
            number(kg / f64::from(factor)),
            if factor == 2 { " mỗi tay" } else { "" }
        )
    };
    let amount = if let Some(d) = l["duration_seconds"].as_f64() {
        format!("{} giây", number(d))
    } else {
        format!("{} lần", l["reps"])
    };
    let day = l["date"]
        .as_str()
        .map(|d| " · ".to_owned() + &d.split('-').rev().collect::<Vec<_>>().join("/"))
        .unwrap_or_default();
    format!("{prefix}{amount}{day}")
}
impl Frame {
    pub(super) fn new(
        root: HtmlElement,
        callback: Closure<dyn FnMut(JsValue)>,
        actor: std::rc::Weak<Inner>,
    ) -> Result<Self, JsValue> {
        root.set_inner_html(include_str!("frame.html"));
        let modal = element(&root, "[data-fit-modal]")?;
        let content = element(&modal, ":scope > .ion-page")?;
        Reflect::set(&modal, &"component".into(), &content)?;
        let dismiss_gate = Closure::<dyn FnMut() -> Promise>::new(move || {
            let actor = actor.clone();
            future_to_promise(async move {
                let Some(inner) = actor.upgrade() else {
                    return Ok(true.into());
                };
                if !inner.current(inner.epoch.get()) || !inner.state.borrow().picker {
                    return Ok(true.into());
                }
                if inner.busy.get() {
                    return Ok(false.into());
                }
                if inner.picker_back()? {
                    inner.render()?;
                    return Ok(false.into());
                }
                Ok(true.into())
            })
        });
        Reflect::set(&modal, &"canDismiss".into(), dismiss_gate.as_ref())?;
        Reflect::set(&modal, &"breakpoints".into(), &js(&json!([0, 0.7, 0.95]))?)?;
        Reflect::set(&modal, &"initialBreakpoint".into(), &0.7.into())?;
        let send = callback.as_ref().unchecked_ref::<Function>().clone();
        let click = Closure::<dyn FnMut(Event)>::new(move |event: Event| {
            let Some(el) = event
                .target()
                .and_then(|v| v.dyn_into::<Element>().ok())
                .and_then(|e| e.closest("[data-fitness-act]").ok().flatten())
            else {
                return;
            };
            if el.has_attribute("disabled") {
                return;
            }
            event.stop_propagation();
            let k = el.get_attribute("data-fitness-act").unwrap_or_default();
            let v = el.get_attribute("data-fit-value").unwrap_or_default();
            if let Ok(arg) = js(&json!({"type":k,"value":v})) {
                let _ = send.call1(&JsValue::UNDEFINED, &arg);
            }
        });
        root.add_event_listener_with_callback("click", click.as_ref().unchecked_ref())?;
        modal.add_event_listener_with_callback("click", click.as_ref().unchecked_ref())?;
        let send = callback.as_ref().unchecked_ref::<Function>().clone();
        let dismissed = Closure::<dyn FnMut(Event)>::new(move |_: Event| {
            if let Ok(value) = js(&json!({"type":"dismiss","value":""})) {
                let _ = send.call1(&JsValue::UNDEFINED, &value);
            }
        });
        modal.add_event_listener_with_callback(
            "ionModalDidDismiss",
            dismissed.as_ref().unchecked_ref(),
        )?;
        Ok(Self {
            root,
            modal,
            callback,
            click,
            dismissed,
            _dismiss_gate: dismiss_gate,
            regions: Default::default(),
            open: false,
            summary: Value::Null,
        })
    }
    fn part(&mut self, name: &'static str, value: &Value) -> Result<(), JsValue> {
        if let Some((region, old)) = self.regions.get_mut(name) {
            if old != value {
                region.update(&value.to_string())?;
                old.clone_from(value);
            }
            return Ok(());
        }
        let data = value.to_string();
        let root = if matches!(name, "review" | "guide" | "exercises" | "pickcontrols") {
            &self.modal
        } else {
            self.root.as_ref()
        };
        let host = element(root, &format!("[data-fit-{name}]"))?.dyn_into::<HtmlElement>()?;
        let callback = self.callback.as_ref().unchecked_ref::<Function>().clone();
        let region = if name == "review" {
            crate::region::mount::<Value, _>(host, &data, callback, super::summary::view)?
        } else if name == "pickcontrols" {
            crate::region::mount::<Value, _>(host, &data, callback, super::picker::view)?
        } else if name == "guide" {
            crate::region::mount::<Value, _>(host, &data, callback, super::guide::view)?
        } else if name == "substitution" {
            crate::region::mount::<Value, _>(host, &data, callback, super::substitution::view)?
        } else {
            mount_fitness(host, name, &data, callback)?
        };
        self.regions.insert(name, (region, value.clone()));
        Ok(())
    }
    pub(super) fn update(&mut self, i: &Inner) -> Result<(), JsValue> {
        let ex = i.selected();
        let s = i.state.borrow();
        let today = s.route == "/training/today";
        let active = !s.session.is_null();
        let has = !ex.is_null();
        let summary = !s.summary.is_null();
        attr(
            &self.root,
            "ion-title",
            if today { "Hôm nay" } else { "Buổi tập" },
        )?;
        for (sel, v) in [
            ("today", today),
            ("session", !today),
            ("nav", today),
            ("active", active),
            ("logger", has),
            ("add", has),
            ("empty", !has),
            ("no-session", !active && !summary && !s.loading),
            ("loading", s.loading),
            ("retry", !s.loading && s.home.is_null()),
            ("footer", !today && count(&s.session) > 0),
            ("error", !s.error.is_empty()),
            ("success", !s.success.is_empty()),
        ] {
            display(&self.root, &format!("[data-fit-{sel}]"), v)?;
        }
        attr(&self.root, "[data-fit-error-text]", &s.error)?;
        attr(&self.root, "[data-fit-success]", &s.success)?;
        if today {
            let mut day = s.home["day"].clone();
            if let Some(xs) = day.get_mut("exercises").and_then(Value::as_array_mut) {
                for e in xs {
                    e["last"] = json!(last(&s.home, &text(e, "exercise_id")));
                    e["purpose"] = json!(i.sync("purpose", e)?.as_string().unwrap_or_default());
                }
            }
            let c=active.then(||json!({"title":s.session["training_day_name"],"count":s.session["exercises"].as_array().map_or(0,Vec::len)}));
            self.part("today",&json!({"loading":s.loading,"error":s.error,"success":s.success,"progress":!s.home.is_null(),"undo":s.undo.is_some(),"current":c,"plan":s.home["plan"].as_bool().unwrap_or(false),"day":day}))?;
        } else if active {
            let name = s.session["training_day_name"]
                .as_str()
                .filter(|n| !n.is_empty())
                .unwrap_or(if s.session["mode"] == "free" {
                    "Tập tự do"
                } else {
                    "Theo giáo án"
                });
            attr(&self.root, "#active-workout-title", name)?;
            let rows:Vec<_>=s.session["exercises"].as_array().into_iter().flatten().map(|e|json!({"id":e["id"],"name":title(e),"states":e["sets"].as_array().into_iter().flatten().map(|s|&s["status"]).collect::<Vec<_>>()})).collect();
            self.part("tabs", &json!({"selected":s.selected,"rows":rows}))?;
            if has {
                self.part("substitution", &s.replacement.snapshot(i, &s, &ex)?)?;
                let id = text(&ex, "exercise_id");
                element(&self.root, "[data-fitness-act=removeExercise]")?
                    .set_attribute("data-fit-value", &text(&ex, "id"))?;
                let history = last(&s.home, &id);
                attr(&self.root, "[data-fit-name]", title(&ex))?;
                display(&self.root, "[data-fit-last]", !history.is_empty())?;
                attr(
                    &self.root,
                    "[data-fit-last]",
                    &format!("Lần trước: {history}"),
                )?;
                let planned = ex["planned_sets"].as_f64().is_some_and(|v| v != 0.);
                display(&self.root, "[data-fit-prescription]", planned)?;
                if planned {
                    attr(
                        &self.root,
                        "[data-fit-prescription]",
                        &format!(
                            "{} hiệp · {}–{} {} · nghỉ {} giây",
                            ex["planned_sets"],
                            ex["planned_min"],
                            ex["planned_max"],
                            if is_timed_exercise(&id) {
                                "giây"
                            } else {
                                "lần"
                            },
                            ex["planned_rest"]
                        ),
                    )?;
                }
                display(&self.root, "[data-fit-volume]", !is_timed_exercise(&id))?;
                attr(
                    &self.root,
                    "[data-fit-volume]",
                    &format!(
                        "{} kg khối lượng",
                        number(ex["total_volume"].as_f64().unwrap_or(0.))
                    ),
                )?;
                if !s.draft.is_null() {
                    let data = json!({"exercise":id,"rows":ex["sets"],"draft":s.draft,"busy":i.busy.get()});
                    for part in ["entry", "effort", "actions", "rows"] {
                        self.part(part, &data)?;
                    }
                }
                let clock = i.clock.borrow();
                let left = clock.remaining() as u32;
                attr(
                    &self.root,
                    ".rest-timer strong",
                    &format!("{}:{:02}", left / 60, left % 60),
                )?;
                attr(
                    &self.root,
                    ".rest-timer [role=status]",
                    if clock.running() {
                        "Đang nghỉ"
                    } else {
                        "Bộ đếm nghỉ"
                    },
                )?;
                display(
                    &self.root,
                    "[data-fitness-act=timerStart]",
                    !clock.running(),
                )?;
                let start = element(&self.root, "[data-fitness-act=timerStart]")?;
                Reflect::set(&start, &"disabled".into(), &(left == 0).into())?;
                let timer = element(&self.root, ".rest-timer")?;
                timer.set_attribute(
                    "class",
                    if clock.running() {
                        "rest-timer rest-timer--running"
                    } else {
                        "rest-timer"
                    },
                )?;
            }
        }
        let guide = !s.guide.is_null();
        if s.picker || summary || guide {
            let kind = if summary {
                "summary"
            } else if guide {
                "guide"
            } else {
                "picker"
            };
            self.modal
                .set_attribute("data-rust-fitness-overlay", kind)?;
            let title = if guide {
                "Cách thực hiện"
            } else if summary {
                "Hoàn tất buổi tập"
            } else {
                match s.discovery.mode.as_str() {
                    "filters" => "Lọc bài tập",
                    "place" => "Dụng cụ nơi tập",
                    _ => "Chọn bài tập",
                }
            };
            self.modal.set_attribute("aria-label", title)?;
            display(&self.modal, "[data-fit-guide-close]", guide)?;
            display(&self.modal, "[data-fit-sheet-close]", !guide)?;
            display(
                &self.modal,
                "[data-fit-sheet-back]",
                s.picker && s.discovery.mode != "results",
            )?;
            for (selector, suffix) in [
                ("[data-fit-sheet-head]", "header"),
                ("[data-fit-sheet-bar]", "toolbar"),
                ("ion-title", "title"),
                ("ion-content", "content"),
            ] {
                let class = if guide {
                    String::new()
                } else {
                    format!("{}-{suffix}", if s.picker { "eps" } else { "wsm" })
                };
                element(&self.modal, selector)?.set_attribute("class", &class)?;
            }
            element(&self.modal, "[data-fit-sheet-close]")?.set_attribute(
                "class",
                if s.picker {
                    "eps-icon-button eps-close"
                } else {
                    "wsm-close"
                },
            )?;
            display(&self.modal, "[data-fit-guide]", guide)?;
            if guide {
                self.part("guide", &s.guide)?;
            }
            display(&self.modal, "[data-fit-picklist]", s.picker)?;
            display(&self.modal, "[data-fit-summary]", summary)?;
            attr(&self.modal, "ion-title", title)?;
            if s.picker {
                self.part("pickcontrols", &s.discovery.snapshot())?;
                display(
                    &self.modal,
                    "[data-fit-exercises]",
                    s.discovery.mode == "results",
                )?;
                if s.discovery.mode == "results" {
                    self.part("exercises", &s.discovery.results)?;
                }
            }
            if summary && self.summary != s.summary {
                self.summary = s.summary.clone();
                let result = &s.summary;
                attr(
                    &self.modal,
                    ".wsm-hero__name",
                    result["training_day_name"]
                        .as_str()
                        .filter(|name| !name.is_empty())
                        .unwrap_or(if result["mode"] == "guided" {
                            "Buổi theo giáo án"
                        } else {
                            "Buổi tự do"
                        }),
                )?;
                attr(&self.modal, "[data-fit-count]", &count(result).to_string())?;
                attr(
                    &self.modal,
                    "[data-fit-kg]",
                    &format!(
                        "{} kg",
                        number(result["total_volume"].as_f64().unwrap_or_default())
                    ),
                )?;
                let time = match result["duration_minutes"].as_f64() {
                    Some(n) if n >= 1. => format!("{} phút", n.round()),
                    Some(n) if n >= 0. => "<1 phút".into(),
                    _ => "—".into(),
                };
                attr(&self.modal, "[data-fit-duration]", &time)?;
                self.part("review", result)?;
            }
        }
        if self.open != (s.picker || summary || guide) {
            self.open = s.picker || summary || guide;
            Reflect::set(
                &self.modal,
                &"breakpoints".into(),
                &if summary {
                    js(&json!([0, 0.7, 0.95]))?
                } else {
                    JsValue::UNDEFINED
                },
            )?;
            Reflect::set(
                &self.modal,
                &"initialBreakpoint".into(),
                &if summary {
                    0.7.into()
                } else {
                    JsValue::UNDEFINED
                },
            )?;
            Reflect::set(&self.modal, &"isOpen".into(), &self.open.into())?;
        }
        Ok(())
    }
}
impl Drop for Frame {
    fn drop(&mut self) {
        let _ = self
            .root
            .remove_event_listener_with_callback("click", self.click.as_ref().unchecked_ref());
        let _ = self
            .modal
            .remove_event_listener_with_callback("click", self.click.as_ref().unchecked_ref());
        let _ = self.modal.remove_event_listener_with_callback(
            "ionModalDidDismiss",
            self.dismissed.as_ref().unchecked_ref(),
        );
        let _ = Reflect::set(&self.modal, &"canDismiss".into(), &true.into());
        if let Some(document) = self.modal.owner_document()
            && let Ok(empty) = document.create_element("div")
        {
            let _ = Reflect::set(&self.modal, &"component".into(), &empty);
        }
        self.regions.clear();
        self.modal.set_text_content(None);
        let _ = Reflect::set(&self.modal, &"isOpen".into(), &false.into());
        self.modal.remove();
        self.root.set_inner_html("");
    }
}
