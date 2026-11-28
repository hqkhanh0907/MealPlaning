use super::{State, error_text, js, json_value, model};
use crate::dashboard_photo_draft::{DashboardPhotoDraft, open_dashboard_photo_draft};
use js_sys::Array;
use serde_json::{Value, json};
use std::rc::Rc;
use wasm_bindgen::{JsCast, JsValue};

pub(super) struct Review {
    capture: String,
    date: String,
    warning: Value,
    editor: DashboardPhotoDraft,
}
impl State {
    pub(super) async fn pending(&self) {
        let seq = self.meta_seq.get().wrapping_add(1);
        self.meta_seq.set(seq);
        let Ok(raw) = self.bound("pending", &Value::Null).await else {
            return;
        };
        let Ok(reply) = json_value(&raw) else { return };
        let Some(items) = reply["items"].as_array() else {
            return;
        };
        if seq == self.meta_seq.get()
            && reply["ownerId"].as_str() == Some(&self.owner)
            && items
                .iter()
                .all(|r| r["ownerId"].as_str() == Some(&self.owner))
        {
            self.metadata.replace(items.to_owned());
            self.photo_view();
        }
    }
    fn photo_view(&self) {
        let holding = self.draft.borrow();
        let mut v = self.view.borrow_mut();
        let busy = v["foodImageLoading"] == true;
        v["photoRecovery"] = if busy || holding.is_some() {
            json!([])
        } else {
            Value::Array(self.metadata.borrow().iter().map(|r|json!({"captureId":r["captureId"],"mealType":r["mealType"],"dateLabel":model::display_date(r["date"].as_str().unwrap_or("")),"ready":r["state"]=="ready","requiresConfirmation":r["requiresConfirmation"]==true})).collect())
        };
        let mut review = Value::Null;
        let mut valid = false;
        if let Some(d) = holding.as_ref()
            && let Ok(response) = d.editor.view(&self.binding)
            && let Ok(edit) = json_value(&response)
            && let Some(rows) = edit["portions"].as_array()
        {
            valid = d.editor.can_save(&self.binding);
            let portions: Vec<_> = rows
                .iter()
                .map(|r| {
                    model::portion(r, |n, p| {
                        self.call("number", &js(&json!([n, p])).unwrap_or(JsValue::NULL))
                            .ok()
                            .and_then(|v| v.as_string())
                            .unwrap_or_default()
                    })
                })
                .collect();
            review = json!({"captureId":d.capture,"mealType":edit["mealType"],"dateLabel":model::display_date(&d.date),"imageQualityWarning":d.warning,"portions":portions});
        }
        v["photoDraft"] = review;
        v["canSavePhoto"] = json!(valid);
        drop(v);
        drop(holding);
        self.paint();
    }
    fn cancel(&self) {
        if self.view.borrow()["photoSaving"] == true {
            return;
        }
        self.draft.borrow_mut().take();
        self.view.borrow_mut()["photoError"] = json!("");
        self.photo_view();
    }
    async fn analyze(&self, resume: Option<&str>) {
        let recovering = resume.is_some();
        if self.view.borrow()["online"] != true {
            self.update(
                if recovering {
                    "recoveryError"
                } else {
                    "photoError"
                },
                json!("Cần kết nối mạng để dùng AI"),
            );
            return;
        }
        if self.view.borrow()["foodImageLoading"] == true || self.draft.borrow().is_some() {
            return;
        }
        let context = if let Some(id) = resume {
            let list = self.metadata.borrow();
            let Some(row) = list.iter().find(|x| {
                x["captureId"] == id && x["state"] == "ready" && x["ownerId"] == self.owner
            }) else {
                return;
            };
            json!({"captureId":id,"date":row["date"],"mealType":row["mealType"],"confirm":row["requiresConfirmation"]==true})
        } else {
            let Ok(day) = self.call("date", &JsValue::NULL) else {
                return;
            };
            let hour = self
                .call("hour", &JsValue::NULL)
                .ok()
                .and_then(|v| v.as_f64())
                .unwrap_or(12.);
            json!({"date":day.as_string(),"mealType":if hour<10.{"breakfast"}else if hour<15.{"lunch"}else{"dinner"}})
        };
        {
            let mut v = self.view.borrow_mut();
            v["photoError"] = json!("");
            if recovering {
                v["recoveryError"] = json!("");
            }
            v["foodImageLoading"] = json!(true);
        }
        self.photo_view();
        let result = self.bound("photoProposal", &context).await.and_then(|r| {
            let data = json_value(&r)?;
            let id = data["captureId"].as_str().ok_or(JsValue::FALSE)?;
            let meal = context["mealType"].as_str().ok_or(JsValue::FALSE)?;
            let day = context["date"].as_str().ok_or(JsValue::FALSE)?;
            if data["ownerId"] != self.owner
                || data["mealType"] != meal
                || data["date"] != day
                || resume.is_some_and(|expected| expected != id)
            {
                return Err(JsValue::FALSE);
            }
            let a = &data["analysis"];
            let items = js(&a["items"])?.dyn_into::<Array>()?;
            let editor = open_dashboard_photo_draft(self.binding.clone(), meal.to_owned(), items)?;
            self.draft.replace(Some(Review {
                capture: id.to_owned(),
                date: day.to_owned(),
                warning: a["imageQualityWarning"].clone(),
                editor,
            }));
            Ok(())
        });
        if !self.alive.get() {
            return;
        }
        {
            let mut v = self.view.borrow_mut();
            v["foodImageLoading"] = json!(false);
            if let Err(e) = &result {
                let msg = error_text(e);
                let lower = msg.to_lowercase();
                if !lower.contains("cancelled") && !lower.contains("canceled") {
                    v[if recovering {
                        "recoveryError"
                    } else {
                        "photoError"
                    }] = json!(if msg.is_empty() {
                        "Chưa phân tích được ảnh. Hãy thử lại."
                    } else {
                        &msg
                    });
                }
            }
        }
        self.photo_view();
        if result.is_ok() {
            self.focus("photo");
        }
        self.pending().await;
    }
    async fn save_review(self: &Rc<Self>) {
        if self.view.borrow()["photoSaving"] == true {
            return;
        }
        let submission = {
            let mut drafts = self.draft.borrow_mut();
            let Some(d) = drafts.as_mut() else { return };
            let Ok(value) = d.editor.begin_save(&self.binding) else {
                return;
            };
            let Ok(mut payload) = json_value(&value) else {
                return;
            };
            payload["captureId"] = json!(d.capture);
            payload
        };
        {
            let mut v = self.view.borrow_mut();
            v["photoError"] = json!("");
            v["photoSaving"] = json!(true);
        }
        self.photo_view();
        let result = self.bound("photoSave", &submission).await;
        if !self.alive.get() {
            return;
        }
        self.view.borrow_mut()["photoSaving"] = json!(false);
        if result.is_err() {
            if let Some(d) = self.draft.borrow_mut().as_mut() {
                d.editor.retry(&self.binding);
            }
            self.view.borrow_mut()["photoError"] =
                json!("Chưa lưu được bữa ăn. Khẩu phần vừa sửa vẫn còn để thử lại.");
            self.photo_view();
            return;
        }
        self.draft.borrow_mut().take();
        self.metadata
            .borrow_mut()
            .retain(|i| i["captureId"] != submission["captureId"]);
        self.photo_view();
        let _ = self.call("toast", &"Đã lưu bữa ăn vào nhật ký.".into());
        let iso = self.date.borrow().clone();
        let _ = self.refresh(iso).await;
        self.pending().await;
    }
    pub(super) async fn photo_action(self: &Rc<Self>, a: &Value) {
        let kind = a["type"].as_str().unwrap_or("");
        match kind {
            "analyzeMealPhoto" => self.analyze(None).await,
            "resumePhoto" => {
                if let Some(id) = a["captureId"].as_str() {
                    self.analyze(Some(id)).await;
                }
            }
            "discardPendingPhoto" => {
                let id = &a["captureId"];
                let present = self
                    .metadata
                    .borrow()
                    .iter()
                    .any(|i| i["captureId"] == *id && i["ownerId"] == self.owner);
                if !present {
                    return;
                }
                self.update("recoveryError", json!(""));
                if self
                    .bound("photoDiscard", &json!({"captureId":id}))
                    .await
                    .is_err()
                {
                    if self.alive.get() {
                        self.update("recoveryError", json!("Chưa bỏ được ảnh. Hãy thử lại."));
                    }
                } else {
                    self.metadata.borrow_mut().retain(|r| r["captureId"] != *id);
                    self.photo_view();
                    self.pending().await;
                }
            }
            "cancelPhoto" => {
                self.cancel();
                self.pending().await;
            }
            "savePhoto" => self.save_review().await,
            "enterPhotoMealManually" => {
                if self.view.borrow()["photoSaving"] == true {
                    return;
                }
                let date = self
                    .draft
                    .borrow()
                    .as_ref()
                    .map(|d| d.date.clone())
                    .unwrap_or_else(|| self.date.borrow().clone());
                self.update("photoError", json!(""));
                if self
                    .navigate("/tabs/calendar", json!({"kind":"add","date":date}))
                    .await
                {
                    self.cancel();
                    self.pending().await;
                } else if self.alive.get() {
                    self.update(
                        "photoError",
                        json!("Chưa mở được màn ghi tay. Vui lòng thử lại."),
                    );
                }
            }
            "selectPhotoMeal" | "setPhotoName" | "setPhotoGrams" | "setPhotoIncluded" => {
                let key = match kind {
                    "selectPhotoMeal" => "meal",
                    "setPhotoName" => "name",
                    "setPhotoGrams" => "grams",
                    _ => "included",
                };
                let arg = if key == "included" {
                    &a["checked"]
                } else {
                    &a["value"]
                };
                let value = if key == "grams" && arg.is_null() {
                    JsValue::from_f64(f64::NAN)
                } else {
                    js(arg).unwrap_or(JsValue::NULL)
                };
                if let Some(d) = self.draft.borrow_mut().as_mut() {
                    let _ =
                        d.editor
                            .edit(&self.binding, key, a["index"].as_f64().unwrap_or(0.), value);
                }
                self.photo_view();
            }
            _ => {}
        }
    }
}
