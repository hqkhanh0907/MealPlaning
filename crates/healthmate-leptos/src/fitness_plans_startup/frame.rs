use crate::{fitness::mount_fitness, region::RegionHandle};
use js_sys::Function;
use serde_json::{Value, json};
use wasm_bindgen::{JsCast, prelude::*};
use web_sys::{Element, Event, HtmlElement};

const FRAME: &str = include_str!("frame.html");
fn find(host: &Element, selector: &str) -> Result<Element, JsValue> {
    host.query_selector(selector)?
        .ok_or_else(|| js_sys::Error::new("Missing workout plans element").into())
}
fn hidden(node: &Element, hide: bool) -> Result<(), JsValue> {
    if hide {
        node.set_attribute("hidden", "")
    } else {
        node.remove_attribute("hidden")
    }
}
fn element(name: &str, text: Option<&str>) -> Result<Element, JsValue> {
    let node = web_sys::window()
        .and_then(|w| w.document())
        .ok_or(JsValue::NULL)?
        .create_element(name)?;
    node.set_text_content(text);
    Ok(node)
}
fn label(row: &Value, key: &str) -> String {
    row[key].as_str().unwrap_or_default().to_owned()
}
fn call(action: &Function, kind: &str, id: &str) {
    let _ = action.call2(&JsValue::UNDEFINED, &kind.into(), &id.into());
}
pub(super) struct Frame {
    root: HtmlElement,
    week: RegionHandle,
    finder: RegionHandle,
    ai: RegionHandle,
    click: Closure<dyn FnMut(Event)>,
    _week_action: Closure<dyn FnMut(JsValue)>,
    last_grid: Value,
}
impl Frame {
    pub(super) fn new(root: HtmlElement, action: Function) -> Result<Self, JsValue> {
        root.set_inner_html(FRAME);
        let action_week = action.clone();
        let week_action = Closure::new(move |v: JsValue| {
            let field = |k: &str| {
                js_sys::Reflect::get(&v, &k.into())
                    .ok()
                    .and_then(|x| x.as_string())
                    .unwrap_or_default()
            };
            call(&action_week, &field("type"), &field("value"));
        });
        let week = mount_fitness(
            find(&root, "[data-plan-week]")?.dyn_into()?,
            "week",
            r#"{"plan":null,"selected":null,"loading":true,"busy":false,"active":false}"#,
            week_action.as_ref().unchecked_ref::<Function>().clone(),
        )?;
        let handler = week_action.as_ref().unchecked_ref::<Function>().clone();
        let finder = super::finder_view::mount_finder(
            find(&root, "[data-plan-finder]")?.dyn_into()?,
            "{}",
            handler.clone(),
        )?;
        let ai =
            super::ai_view::mount_ai(find(&root, "[data-plan-ai]")?.dyn_into()?, "{}", handler)?;
        let click = Closure::new(move |e: Event| {
            let Some(target) = e.target().and_then(|t| t.dyn_into::<Element>().ok()) else {
                return;
            };
            let Ok(Some(button)) = target.closest("[data-plan-action]") else {
                return;
            };
            if button.has_attribute("disabled") {
                return;
            }
            let kind = button.get_attribute("data-plan-action").unwrap_or_default();
            if kind == "navigate" {
                e.prevent_default();
            }
            if kind == "detail" {
                e.prevent_default();
            }
            let id = button
                .get_attribute("data-id")
                .or_else(|| button.get_attribute("href"))
                .unwrap_or_default();
            call(&action, &kind, &id);
        });
        root.add_event_listener_with_callback("click", click.as_ref().unchecked_ref())?;
        Ok(Self {
            root,
            week,
            finder,
            ai,
            click,
            _week_action: week_action,
            last_grid: Value::Null,
        })
    }
    pub(super) fn update(&mut self, s: &Value) -> Result<(), JsValue> {
        self.week.update(&s["week"].to_string())?;
        hidden(
            &find(&self.root, "[data-plan-finder]")?,
            s["showFinder"] != true,
        )?;
        self.finder.update(&s["finder"].to_string())?;
        self.ai.update(&s["ai"].to_string())?;
        hidden(
            &find(&self.root, "[data-plan-loading]")?,
            s["loading"] != true,
        )?;
        let error = find(&self.root, "[data-plan-error]")?;
        find(&error, "[role=alert]")?.set_text_content(s["error"].as_str());
        hidden(&error, s["error"].is_null())?;
        hidden(
            &find(&error, "[data-plan-action=retry]")?,
            s["loading"] == true || !s["progress"].is_null(),
        )?;
        let success = find(&self.root, "[data-plan-success]")?;
        success.set_text_content(s["success"].as_str());
        hidden(&success, s["success"].is_null())?;
        let manual = s["manual"] == true;
        find(&self.root, "[data-plan-action=manual]")?
            .set_attribute("aria-expanded", if manual { "true" } else { "false" })?;
        let grid = find(&self.root, "[data-plan-grid]")?;
        hidden(&grid, !manual)?;
        if !manual {
            self.last_grid = Value::Null;
            grid.set_text_content(None);
            return Ok(());
        }
        let fields = json!([s["plans"], s["active"], s["busy"], s["details"]]);
        if fields == self.last_grid {
            return Ok(());
        }
        self.last_grid = fields;
        grid.set_text_content(None);
        for row in s["plans"].as_array().into_iter().flatten() {
            let id = label(row, "id");
            let selected = row["is_active"] == 1;
            let card = element("article", None)?;
            card.set_class_name(if selected {
                "plan-card plan-card--active"
            } else {
                "plan-card"
            });
            let summary = element("div", None)?;
            let name = label(row, "name");
            summary.append_with_node_2(
                &element("strong", Some(&name))?.into(),
                &element(
                    "span",
                    Some(&format!(
                        "{} buổi/tuần · {} bài",
                        row["frequency"], row["planned_exercises"]
                    )),
                )?
                .into(),
            )?;
            card.append_with_node_2(&summary, &element("p", row["description"].as_str())?.into())?;
            let preview = element("app-plan-preview", None)?;
            let detail = element("details", None)?;
            detail.set_class_name("plan-preview");
            let toggle = element("summary", Some("Xem trước giáo án"))?;
            toggle.set_attribute("data-plan-action", "detail")?;
            toggle.set_attribute("data-id", &id)?;
            detail.append_child(&toggle)?;
            if let Some(v) = s["details"].get(&id) {
                detail.set_attribute("open", "")?;
                if let Some(days) = v.as_array() {
                    for (i, day) in days.iter().filter(|d| d["is_rest_day"] == 0).enumerate() {
                        let day_node = element("details", None)?;
                        day_node.set_class_name("preview-day");
                        if i == 0 {
                            day_node.set_attribute("open", "")?;
                        }
                        let day_number = day["day_of_week"].as_u64().unwrap_or(0);
                        let day_label = if day_number == 0 {
                            "Chủ nhật".into()
                        } else {
                            format!("Thứ {}", day_number + 1)
                        };
                        day_node.append_child(
                            &element(
                                "summary",
                                Some(&format!("{} · {}", day_label, label(day, "name"))),
                            )?
                            .into(),
                        )?;
                        let list = element("ul", None)?;
                        for e in day["exercises"].as_array().into_iter().flatten() {
                            let li = element("li", None)?;
                            let name = e["exercise_name_vi"]
                                .as_str()
                                .filter(|s| !s.is_empty())
                                .or(e["exercise_name"].as_str());
                            li.append_child(&element("strong", name)?.into())?;
                            li.append_child(&element("br", None)?.into())?;
                            let purpose = element("span", e["purpose"].as_str())?;
                            li.append_child(&purpose)?;
                            li.append_child(&element("br", None)?.into())?;
                            let guide = element("button", Some("Cách thực hiện"))?;
                            guide.set_class_name("guide-link");
                            guide.set_attribute("type", "button")?;
                            guide.set_attribute("data-plan-action", "guide")?;
                            guide.set_attribute("data-id", &label(e, "exercise_id"))?;
                            li.append_child(&guide)?;
                            list.append_child(&li)?;
                        }
                        day_node.append_child(&list)?;
                        detail.append_child(&day_node)?;
                    }
                    if id == "plan_two_dumbbells_floor" {
                        detail.append_child(&element("p",Some("Mỗi tuần có 4 hiệp trực tiếp cho từng nhóm trong mẫu: đùi trước, ngực, lưng và đùi sau. Đây là mẫu khởi đầu cho người lớn khỏe mạnh."))?.into())?;
                        detail.append_child(&element("p",Some("Mẫu chọn 2 hiệp × 8–12 lần trong khoảng tham khảo cho người mới. Mốc nghỉ 90 giây dùng để ước tính thời lượng. Bạn có thể nghỉ thêm và tự chọn mức tạ."))?.into())?;
                        let sources = element("p", None)?;
                        for (index, (href, title)) in [
                            (
                                "https://pubmed.ncbi.nlm.nih.gov/19204579/",
                                "ACSM 2009 · số hiệp và số lần",
                            ),
                            (
                                "https://pmc.ncbi.nlm.nih.gov/articles/PMC12965823/",
                                "ACSM 2026 · tần suất và cá nhân hóa",
                            ),
                        ]
                        .iter()
                        .enumerate()
                        {
                            if index > 0 {
                                sources.append_child(&element("br", None)?.into())?;
                            }
                            let link = element("a", Some(title))?;
                            link.set_attribute("href", href)?;
                            link.set_attribute("target", "_blank")?;
                            link.set_attribute("rel", "noopener noreferrer")?;
                            sources.append_child(&link)?;
                        }
                        detail.append_child(&sources)?;
                    }
                } else {
                    let status = element("p", Some(v.as_str().unwrap_or("Đang đọc giáo án…")))?;
                    if v == false {
                        status.set_text_content(Some("Chưa đọc được giáo án."));
                        status.set_attribute("role", "alert")?;
                        let retry = element("button", Some("Thử lại"))?;
                        retry.set_attribute("type", "button")?;
                        retry.set_attribute("data-plan-action", "retryDetail")?;
                        retry.set_attribute("data-id", &id)?;
                        status.append_child(&retry)?;
                    } else {
                        status.set_attribute("role", "status")?;
                    }
                    detail.append_child(&status)?;
                }
            }
            preview.append_child(&detail)?;
            card.append_child(&preview)?;
            let active = s["active"] == true;
            let select = element(
                "ion-button",
                Some(if active && !selected {
                    "Hoàn thành buổi hiện tại"
                } else if selected {
                    "Đang dùng"
                } else {
                    "Chọn"
                }),
            )?;
            select.set_attribute(
                "aria-label",
                &if active {
                    "Đang có buổi tập, hoàn thành trước khi đổi giáo án".into()
                } else if selected {
                    format!("{name} đang được chọn")
                } else {
                    format!("Chọn {name}")
                },
            )?;
            select.set_attribute("data-plan-action", "activate")?;
            select.set_attribute("data-id", &id)?;
            select.set_attribute("fill", "clear")?;
            select.set_attribute("size", "small")?;
            if active || selected || s["busy"] == true {
                select.set_attribute("disabled", "")?;
            }
            card.append_child(&select)?;
            grid.append_child(&card)?;
        }
        Ok(())
    }
}
impl Drop for Frame {
    fn drop(&mut self) {
        let _ = self
            .root
            .remove_event_listener_with_callback("click", self.click.as_ref().unchecked_ref());
        self.week.dispose();
        self.finder.dispose();
        self.ai.dispose();
        self.root.set_text_content(None);
    }
}
