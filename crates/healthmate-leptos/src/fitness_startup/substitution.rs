use super::*;
use healthmate_domain::{fitness::is_timed_exercise, recommendation::expand_equipment};
use leptos::prelude::*;
use serde::Deserialize;
#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Facts {
    id: String,
    name: String,
    movement_pattern: String,
    primary: Vec<String>,
    required: Option<Vec<String>>,
    per_side: bool,
    equipment_label: String,
}
#[derive(Default)]
pub(super) struct Replacement {
    opened: String,
    place: Value,
    facts: Vec<Facts>,
    reason: String,
    selected: String,
    gear: String,
    at_place: bool,
}
impl Replacement {
    fn source<'a>(&'a self, ex: &Value) -> Option<&'a Facts> {
        self.facts.iter().find(|e| e.id == ex["exercise_id"])
    }
    fn choices<'a>(&'a self, ex: &Value, session: &Value, home: &Value) -> Vec<&'a Facts> {
        let Some(source) = self.source(ex) else {
            return vec![];
        };
        if self.reason == "pain" {
            return vec![];
        }
        let keys: Vec<String> = self.place["equipment"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|v| v.as_str().map(str::to_owned))
            .collect();
        let gear = expand_equipment(&keys);
        let used = session["exercises"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|x| &x["exercise_id"])
            .collect::<Vec<_>>();
        let practiced = |id: &str| {
            home["last"]
                .as_array()
                .is_some_and(|xs| xs.iter().any(|e| e["exercise_id"] == id))
        };
        let blocked = matches!(self.reason.as_str(), "busy" | "missing");
        let mut found: Vec<_> = self
            .facts
            .iter()
            .filter_map(|e| {
                let required = e.required.as_ref()?;
                let n = e
                    .primary
                    .iter()
                    .filter(|p| source.primary.contains(p))
                    .count();
                if n == 0
                    || source.movement_pattern != e.movement_pattern
                    || is_timed_exercise(&e.id) != is_timed_exercise(&source.id)
                    || used.iter().any(|id| id.as_str() == Some(&e.id))
                    || !required.iter().all(|k| gear.contains(k.as_str()))
                    || blocked
                        && !self.gear.is_empty()
                        && expand_equipment(required).contains(self.gear.as_str())
                {
                    return None;
                }
                Some((practiced(&e.id), n, e.per_side == source.per_side, e))
            })
            .collect();
        thread_local! {static SORT: js_sys::Intl::Collator=js_sys::Intl::Collator::new(&js_sys::Array::of1(&"vi".into()),&js_sys::Object::new());}
        found.sort_by(|a, b| {
            b.0.cmp(&a.0)
                .then(b.1.cmp(&a.1))
                .then(b.2.cmp(&a.2))
                .then_with(|| {
                    SORT.with(|c| {
                        let n = c
                            .compare()
                            .call2(
                                &JsValue::UNDEFINED,
                                &a.3.name.as_str().into(),
                                &b.3.name.as_str().into(),
                            )
                            .ok()
                            .and_then(|v| v.as_f64())
                            .unwrap_or(0.);
                        n.partial_cmp(&0.).unwrap_or(std::cmp::Ordering::Equal)
                    })
                })
        });
        found.into_iter().take(5).map(|e| e.3).collect()
    }
    fn first(&mut self, e: &Value, session: &Value, home: &Value) {
        self.selected = self
            .choices(e, session, home)
            .first()
            .map(|e| e.id.clone())
            .unwrap_or_default();
    }
    pub(super) fn snapshot(&self, inner: &Inner, s: &State, ex: &Value) -> Result<Value, JsValue> {
        if self.opened.is_empty() || ex["id"] != self.opened {
            return Ok(json!({"open":false}));
        }
        let labels = self
            .source(ex)
            .and_then(|e| e.required.as_ref())
            .into_iter()
            .flatten()
            .map(|k| {
                Ok(json!([
                    k,
                    inner
                        .sync("equipmentLabel", &json!(k))?
                        .as_string()
                        .unwrap_or_default()
                ]))
            })
            .collect::<Result<Vec<_>, JsValue>>()?;
        Ok(
            json!({"open":true,"reason":self.reason,"place":self.place,"at":self.at_place,"gear":self.gear,"gears":labels,"selected":self.selected,"choices":self.choices(ex,&s.session,&s.home).iter().map(|e|json!({"id":e.id,"name":e.name,"equipment":e.equipment_label})).collect::<Vec<_>>()}),
        )
    }
}
impl Inner {
    pub(super) async fn substitution(&self, rev: u32, k: &str, v: &str) -> Result<(), JsValue> {
        let ex = self.selected();
        let (session, home) = {
            let s = self.state.borrow();
            (s.session.clone(), s.home.clone())
        };
        if ex.is_null() {
            return Ok(());
        }
        if k == "substitute" {
            let facts = json_value(self.sync("catalogFacts", &home["exercises"])?)?;
            let places = self.command(rev, json!({"op":"fitnessPlaces"})).await?;
            let place = places
                .as_array()
                .and_then(|ps| ps.iter().find(|p| p["id"] == session["place_id"]))
                .cloned()
                .unwrap_or(Value::Null);
            let mut r = Replacement {
                opened: text(&ex, "id"),
                facts: serde_json::from_value(facts)
                    .map_err(|_| fail("Không đọc được bài tập."))?,
                place,
                reason: "busy".into(),
                ..Default::default()
            };
            r.gear = r
                .source(&ex)
                .and_then(|e| e.required.as_ref())
                .and_then(|e| e.first())
                .cloned()
                .unwrap_or_default();
            r.first(&ex, &session, &home);
            self.state.borrow_mut().replacement = r;
            return Ok(());
        }
        if k == "subApply" {
            let (id, at) = {
                let s = self.state.borrow();
                let r = &s.replacement;
                if r.opened != ex["id"]
                    || !r
                        .choices(&ex, &session, &home)
                        .iter()
                        .any(|e| e.id == r.selected)
                {
                    return Ok(());
                }
                (r.selected.clone(), r.at_place)
            };
            let sid = self
                .command(
                    rev,
                    json!({"op":"replaceMovement","id":ex["id"],"replacement":id,"atPlace":at}),
                )
                .await?;
            if sid != session["id"] {
                return Err(fail("Không đọc được buổi tập sau khi đổi bài."));
            }
            let updated = self
                .command(rev, json!({"op":"getSession","sessionId":sid}))
                .await?;
            if updated["id"] != sid {
                return Err(fail("Không đọc được buổi tập sau khi đổi bài."));
            }
            let preferred = updated["exercises"]
                .as_array()
                .and_then(|xs| xs.iter().find(|e| e["exercise_id"] == id))
                .map(|e| text(e, "id"));
            {
                let mut s = self.state.borrow_mut();
                s.session = updated;
                s.replacement = Replacement::default();
                s.success = "Đã đổi bài tập.".into();
            }
            return self.select(preferred.as_deref());
        }
        let mut s = self.state.borrow_mut();
        let r = &mut s.replacement;
        if r.opened != ex["id"] {
            return Ok(());
        }
        match k {
            "subReason" => {
                if !matches!(v, "busy" | "missing" | "pain" | "other") {
                    return Ok(());
                }
                r.reason = v.into();
                r.at_place = v == "missing" && !r.place.is_null();
                if v == "missing" {
                    let keys: Vec<String> =
                        serde_json::from_value(r.place["equipment"].clone()).unwrap_or_default();
                    let available = expand_equipment(&keys);
                    let gear = r.source(&ex).and_then(|e| e.required.as_ref());
                    r.gear = gear
                        .and_then(|g| {
                            g.iter()
                                .find(|x| !available.contains(x.as_str()))
                                .or(g.first())
                        })
                        .cloned()
                        .unwrap_or_default();
                }
                r.first(&ex, &session, &home);
            }
            "subGear" => {
                r.gear = v.into();
                r.first(&ex, &session, &home);
            }
            "subSelect" => {
                if r.choices(&ex, &session, &home).iter().any(|e| e.id == v) {
                    r.selected = v.into();
                }
            }
            "subPlace" => r.at_place = v == "yes" && !r.place.is_null(),
            "subClose" => r.opened.clear(),
            _ => {}
        }
        Ok(())
    }
}
type Send = UnsyncCallback<(&'static str, String)>;
pub(super) fn view(data: ReadSignal<Value>, send: Send) -> impl IntoView {
    move || {
        let d = data.get();
        if d["open"] != true {
            return view!{<button type="button" class="action" on:click=move |_|send.run(("substitute",String::new()))>"Đổi bài tập"</button>}.into_any();
        }
        let reason = text(&d, "reason");
        let list = d["choices"].as_array().cloned().unwrap_or_default();
        let options = d["gears"].as_array().cloned().unwrap_or_default();
        let place_name = text(&d["place"], "name");
        let content = if reason == "pain" {
            view!{<p>"Bạn có thể dừng bài này. Dùng nút Bỏ qua hiệp hoặc chuyển sang bài khác khi sẵn sàng."</p>}.into_any()
        } else if list.is_empty() {
            view!{<p>"Chưa tìm thấy bài cùng mục đích với dụng cụ đã biết. Bạn có thể bỏ qua hiệp hoặc thêm bài khác."</p>}.into_any()
        } else {
            view!{<p>"Các bài dưới đây có cùng kiểu chuyển động và nhóm cơ chính với bài gốc."</p>{d["place"]["equipment"].is_null().then(||view!{<p>"Nơi tập chưa khai dụng cụ. Chỉ hiển thị bài không cần dụng cụ."</p>})}
    {list.iter().enumerate().map(|(i,e)|{let id=text(e,"id");let key=id.clone();view!{<button type="button" class="choice" data-replacement=id.clone() aria-pressed=(d["selected"]==id).to_string() on:click=move |_|send.run(("subSelect",key.clone()))><strong>{if i==0{"Gợi ý · "}else{""}}{text(e,"name")}</strong><span>{text(e,"equipment")}</span></button>}}).collect_view()}
    <h3>"Áp dụng cho"</h3><div class="actions"><button type="button" aria-pressed=(d["at"]!=true).to_string() on:click=move |_|send.run(("subPlace","no".into()))>"Chỉ buổi này"</button>{(!place_name.is_empty()).then(||view!{<button type="button" aria-pressed=(d["at"]==true).to_string() on:click=move |_|send.run(("subPlace","yes".into()))>"Buổi này và lần sau tại "{place_name}</button>})}</div>
    <button type="button" class="apply" on:click=move |_|send.run(("subApply",String::new()))>"Áp dụng bài đã chọn"</button>}.into_any()
        };
        view!{<section class="replacement" aria-label="Đổi bài tập"><h3>"Vì sao bạn muốn đổi bài?"</h3><div class="actions">{[("busy","Dụng cụ đang bận"),("missing","Nơi tập thiếu dụng cụ"),("pain","Đau khi tập"),("other","Lý do khác")].into_iter().map(|(k,name)|view!{<button type="button" aria-pressed=(k==reason).to_string() on:click=move |_|send.run(("subReason",k.into()))>{name}</button>}).collect_view()}</div>
  {(options.len()>1&&matches!(reason.as_str(),"busy"|"missing")).then(||view!{<p>"Dụng cụ chưa dùng được"</p><div class="actions">{options.iter().map(|o|{let key=o[0].as_str().unwrap_or("").to_owned();view!{<button type="button" aria-pressed=(o[0]==d["gear"]).to_string() on:click=move |_|send.run(("subGear",key.clone()))>{o[1].as_str().unwrap_or("").to_owned()}</button>}}).collect_view()}</div>})}
  {content}<button type="button" class="action" on:click=move |_|send.run(("subClose",String::new()))>"Đóng"</button></section>}.into_any()
    }
}
