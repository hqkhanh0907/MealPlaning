use super::*;
use healthmate_domain::nutrition::valid_planned_servings;

impl State {
    fn row(&self, id: &str) -> Option<Value> {
        let plan = self.plan.borrow();
        plan["meal_slots"].as_array()?.iter().find_map(|slot| {
            slot["planned_dishes"]
                .as_array()?
                .iter()
                .find(|p| p["id"] == id)
                .map(|p| {
                    let mut row = p.clone();
                    row["meal"] = slot["meal_type"].clone();
                    row
                })
        })
    }
    async fn changed(self: &Rc<Self>) -> Result<(), JsValue> {
        self.call("changed", &JsValue::NULL)?;
        if self.visible.get() {
            self.refresh().await
        } else {
            self.invalidate_key();
            Ok(())
        }
    }
    async fn command(&self, command: Value) -> Result<JsValue, JsValue> {
        self.request("command", &command).await
    }
    async fn add_to(
        &self,
        date: &str,
        meal: &str,
        dish: &Value,
        servings: &Value,
    ) -> Result<(), JsValue> {
        let day = decode(
            &self
                .command(json!({"op":"getOrCreateDay","date":date}))
                .await?,
        )?;
        let id = day["id"].as_str().ok_or(JsValue::FALSE)?;
        self.command(json!({"op":"addToDayMeal","dayId":id,"mealType":meal,"dishId":dish,"servings":servings})).await?;
        Ok(())
    }
    async fn set_date(self: &Rc<Self>, date: &str, day_view: bool) -> Result<(), JsValue> {
        self.focus.borrow_mut().take();
        self.pin_date(date);
        if day_view {
            self.week_mode.set(false);
        }
        self.refresh().await
    }
    async fn selected_slot(self: &Rc<Self>, meal: &str) -> Result<(), JsValue> {
        if meal_label(meal).is_empty() {
            return Ok(());
        }
        let dialog = self.dialog.borrow().clone();
        self.overlay(Value::Null);
        match dialog["kind"].as_str() {
            Some("addMeal") => self.open_picker(meal).await?,
            Some("move") => {
                if dialog["date"] != self.date()
                    || dialog["meal"] == meal
                    || self.plan.borrow()["date"] != self.date()
                {
                    return Ok(());
                }
                let slot = self.plan.borrow()["meal_slots"]
                    .as_array()
                    .and_then(|slots| slots.iter().find(|s| s["meal_type"] == meal))
                    .and_then(|s| s["id"].as_str())
                    .map(str::to_owned);
                let Some(slot) = slot else {
                    self.toast("Bữa đích không tồn tại");
                    return Ok(());
                };
                if self
                    .command(json!({"op":"movePlannedDish","id":dialog["id"],"slotId":slot}))
                    .await
                    .is_err()
                {
                    self.toast("Không thể di chuyển món. Vui lòng thử lại.");
                    return Ok(());
                }
                self.toast(&format!(
                    "Đã chuyển \"{}\" sang {}",
                    dialog["name"].as_str().unwrap_or(""),
                    meal_label(meal).to_lowercase()
                ));
                self.changed().await?;
            }
            _ => {}
        }
        Ok(())
    }
    fn choose_date(&self, mut dialog: Value) {
        let today = self.today.borrow();
        let min = shift(&today, -365).unwrap_or_else(|| today.clone());
        let max = shift(&today, 365).unwrap_or_else(|| today.clone());
        let date = self.date().clamp(min.clone(), max.clone());
        dialog["selected"] = json!(date);
        dialog["min"] = json!(min);
        dialog["max"] = json!(max);
        dialog["today"] = json!(*today);
        drop(today);
        self.overlay(dialog);
    }
    async fn confirm(self: &Rc<Self>) -> Result<(), JsValue> {
        let d = self.dialog.borrow().clone();
        let kind = d["kind"].as_str().unwrap_or_default();
        let name = d["name"].as_str().unwrap_or_default();
        match kind {
            "mark" | "unmark" => {
                self.overlay(Value::Null);
                self.command(json!({"op":if kind=="mark"{"markCompleted"}else{"unmarkCompleted"},"id":d["id"]})).await?;
                self.changed().await?;
            }
            "date" | "copyDate" => {
                let raw = d["selected"].as_str().unwrap_or("");
                let date = raw.clamp(
                    d["min"].as_str().unwrap_or(""),
                    d["max"].as_str().unwrap_or("9999-12-31"),
                );
                self.overlay(Value::Null);
                if kind == "date" {
                    return self.set_date(date, false).await;
                }
                if d["date"] == date {
                    self.toast("Chọn một ngày khác để sao chép món.");
                    return Ok(());
                }
                let source = self
                    .command(json!({"op":"getCopySource","id":d["id"]}))
                    .await
                    .and_then(|v| decode(&v));
                let result = match source {
                    Ok(p) if !p.is_null() => {
                        self.add_to(
                            date,
                            d["meal"].as_str().unwrap_or(""),
                            &p["dish_id"],
                            &p["servings"],
                        )
                        .await
                    }
                    _ => Err(JsValue::FALSE),
                };
                if result.is_ok() {
                    self.toast(&format!("Đã sao chép \"{name}\" sang {date}"));
                    self.changed().await?;
                } else {
                    self.toast("Không thể sao chép món. Vui lòng thử lại.");
                }
            }
            "copyWeek" => {
                self.overlay(Value::Null);
                let days = weekday_range(&self.date());
                if self.copying_week.get() || days.first().is_none_or(|s| d["start"] != *s) {
                    return Ok(());
                }
                self.copying_week.set(true);
                self.paint();
                let from: Vec<_> = days.iter().filter_map(|s| shift(s, -7)).collect();
                let res = self
                    .command(json!({"op":"copyPreviousWeek","from":from,"to":days}))
                    .await
                    .and_then(|v| decode(&v));
                self.copying_week.set(false);
                self.paint();
                match res {
                    Ok(row) => {
                        let n = row["copiedCount"].as_u64().unwrap_or(0);
                        if n == 0 {
                            self.toast("Tuần trước không có món để sao chép");
                        } else {
                            self.toast(&format!(
                                "Đã sao chép {n} món từ tuần trước ({} ngày)",
                                row["daysAffected"].as_u64().unwrap_or(0)
                            ));
                        }
                        self.changed().await?;
                    }
                    Err(_) => self.toast("Không thể sao chép tuần trước. Vui lòng thử lại."),
                }
            }
            _ => {}
        }
        Ok(())
    }
    async fn pick_option(self: &Rc<Self>, choice: &str) -> Result<(), JsValue> {
        let mut dialog = self.dialog.borrow().clone();
        if dialog["kind"] != "menu" {
            return Ok(());
        }
        let id = dialog["id"].as_str().unwrap_or("").to_owned();
        match choice {
            "move" => {
                dialog["kind"] = json!("move");
                dialog["title"] = json!("Di chuyển sang bữa nào?");
                self.overlay(dialog);
            }
            "copy" => {
                dialog["kind"] = json!("copyDate");
                self.choose_date(dialog);
            }
            "servings" => {
                if self.row(&id).is_none_or(|d| d["is_completed"] != 0) {
                    self.overlay(Value::Null);
                    return Ok(());
                }
                dialog["kind"] = json!("servings");
                dialog["saving"] = json!(false);
                self.overlay(dialog.clone());
                let _ = self.call("showServings", &js(&dialog)?);
            }
            "delete" => {
                self.overlay(Value::Null);
                let receipt = self.request("remove", &json!(id)).await?;
                let name = dialog["name"].as_str().unwrap_or("");
                if receipt.is_null() || receipt.is_undefined() {
                    self.toast(&format!("Đã xoá \"{name}\""));
                } else {
                    let key = self.id.get().wrapping_add(1);
                    self.id.set(key);
                    self.undo.borrow_mut().push_back(Undo {
                        id: key,
                        message: format!("Đã xoá \"{name}\""),
                        receipt,
                    });
                    self.call("setUndoTimer", &js(&json!({"id":key,"ms":8000}))?)?;
                    self.paint();
                }
                self.changed().await?;
            }
            _ => {}
        }
        Ok(())
    }
    async fn edit_servings(self: &Rc<Self>, number: &Value) -> Result<(), JsValue> {
        let d = self.dialog.borrow().clone();
        if d["kind"] != "servings" || d["saving"] == true {
            return Ok(());
        }
        let id = d["id"].as_str().unwrap_or_default();
        let n = number
            .as_f64()
            .or_else(|| number.as_str()?.trim().parse::<f64>().ok());
        let Some(n) = n.filter(|n| valid_planned_servings(*n)) else {
            self.toast("Nhập khẩu phần từ 0,1 đến 20.");
            return Ok(());
        };
        if d["date"] != self.date() || self.row(id).is_none_or(|row| row["is_completed"] != 0) {
            self.toast("Món đã thay đổi. Hãy mở lại tùy chọn.");
            self.overlay(Value::Null);
            return Ok(());
        }
        let alert = self.dialog_generation.get();
        self.dialog.borrow_mut()["saving"] = json!(true);
        self.paint();
        if self
            .command(json!({"op":"editServings","id":id,"servings":n}))
            .await
            .is_ok()
        {
            if self.dialog_generation.get() == alert && self.dialog.borrow()["kind"] == "servings" {
                self.overlay(Value::Null);
            }
            self.changed().await?;
        } else if self.alive.get()
            && self.dialog_generation.get() == alert
            && self.dialog.borrow()["kind"] == "servings"
        {
            self.dialog.borrow_mut()["saving"] = json!(false);
            self.toast("Không thể lưu khẩu phần. Vui lòng thử lại.");
            self.paint();
        }
        Ok(())
    }
    async fn yesterday(self: &Rc<Self>) -> Result<(), JsValue> {
        if self.copying_yesterday.replace(true) {
            return Ok(());
        }
        self.paint();
        let date = self.date();
        let result = self
            .command(json!({"op":"copyDayIntoEmpty","from":shift(&date,-1),"to":date}))
            .await
            .and_then(|v| decode(&v));
        self.copying_yesterday.set(false);
        self.paint();
        if date != self.date() || !self.alive.get() {
            return Ok(());
        }
        match result {
            Ok(row) => {
                let count = row["copiedCount"].as_u64().or(row.as_u64()).unwrap_or(0);
                if count > 0 {
                    self.toast(&format!("Đã sao chép {count} món từ hôm qua"));
                    self.changed().await?;
                } else {
                    self.toast("Không có món mới để sao chép.");
                }
            }
            Err(_) => self.toast("Chưa thể sao chép món. Hãy thử lại."),
        }
        Ok(())
    }
    pub(super) async fn dispatch(self: Rc<Self>, a: Value) -> Result<(), JsValue> {
        if !self.alive.get() {
            return Ok(());
        }
        let kind = a["type"].as_str().unwrap_or_default();
        if let Some(id) = a["pickerId"].as_u64()
            && (id != u64::from(self.dialog_generation.get())
                || self.dialog.borrow()["kind"] != "logging")
        {
            return Ok(());
        }
        match kind {
            "datePicker" => self.choose_date(json!({"kind":"date"})),
            "dateSelected" | "today" => {
                let mut d = self.dialog.borrow_mut();
                if matches!(d["kind"].as_str(), Some("date" | "copyDate")) {
                    let value = if kind == "today" {
                        self.today.borrow().clone()
                    } else {
                        a["date"].as_str().unwrap_or("").chars().take(10).collect()
                    };
                    if parse_local_date(&value).is_some() {
                        d["selected"] = json!(value);
                    }
                }
                drop(d);
                self.paint();
            }
            "close" => self.overlay(Value::Null),
            "dismissedPicker" => {
                if let Some(id) = a["id"].as_u64().and_then(|value| u32::try_from(value).ok())
                    && let Some(f) = self.frame.borrow_mut().as_mut()
                {
                    f.close_picker(id);
                }
                if self.dialog.borrow()["kind"] == "logging"
                    && a["id"].as_u64() == Some(u64::from(self.dialog_generation.get()))
                {
                    self.overlay(Value::Null);
                }
            }
            "dismissedServings" => {
                if self.dialog.borrow()["kind"] == "servings" {
                    self.overlay(Value::Null);
                }
            }
            "toggleView" => {
                self.week_mode.set(!self.week_mode.get());
                self.focus.borrow_mut().take();
                self.refresh().await?;
            }
            "weekDay" => {
                self.set_date(a["date"].as_str().unwrap_or(""), true)
                    .await?
            }
            "weekNav" | "swipe" => {
                if kind != "swipe" || !self.week_mode.get() {
                    let step = a["delta"].as_i64().unwrap_or(0);
                    if let Some(date) = shift(&self.date(), step) {
                        self.set_date(&date, false).await?;
                    }
                }
            }
            "copyWeek" => {
                if !self.copying_week.get() {
                    self.overlay(
                        json!({"kind":"copyWeek","start":weekday_range(&self.date()).first()}),
                    );
                }
            }
            "copyYesterday" => self.yesterday().await?,
            "openSettings" => {
                self.request("navigate", &json!("/settings")).await?;
            }
            "mark" | "unmark" | "options" => {
                if let Some(row) = a["id"].as_str().and_then(|id| self.row(id)) {
                    self.overlay(json!({"kind":if kind=="options"{"menu"}else{kind},"id":row["id"],"name":row["dish_name"],"meal":row["meal"],"date":self.date(),"servings":row["servings"],"editable":row["is_completed"]==0}));
                }
            }
            "confirm" => self.confirm().await?,
            "option" => self.pick_option(a["value"].as_str().unwrap_or("")).await?,
            "servingsInput" => self.edit_servings(&a["value"]).await?,
            "slot" => self.selected_slot(a["meal"].as_str().unwrap_or("")).await?,
            "dismissUndo" | "undo" => {
                let head = self.undo.borrow_mut().pop_front();
                if let Some(item) = head {
                    self.call("clearUndoTimer", &item.id.into())?;
                    self.paint();
                    if kind == "undo" {
                        self.bound_raw("restore", &item.receipt).await?;
                        self.toast(&item.message.replace("Đã xoá", "Đã hoàn tác xoá"));
                        self.changed().await?;
                    }
                }
            }
            "plan" | "add" => {
                self.open_picker(if kind == "plan" {
                    "breakfast"
                } else {
                    a["meal"].as_str().unwrap_or("breakfast")
                })
                .await?
            }
            "servings" => {
                if self.dialog.borrow()["kind"] == "logging"
                    && let Some(n) = a["value"].as_f64().filter(|n| (0.5..=20.0).contains(n))
                {
                    self.servings.set(n);
                }
            }
            "selected" => {
                let meal = self.dialog.borrow()["meal"]
                    .as_str()
                    .unwrap_or_default()
                    .to_owned();
                if meal.is_empty() || self.adding.replace(true) {
                    return Ok(());
                }
                let seq = self.dialog_generation.get();
                let date = self.date();
                let result = self
                    .add_to(&date, &meal, &a["dishId"], &a["servings"])
                    .await;
                if self.dialog_generation.get() == seq {
                    self.adding.set(false);
                }
                result?;
                if self.dialog_generation.get() == seq {
                    self.overlay(Value::Null);
                    self.toast(&format!(
                        "Đã thêm \"{}\" vào {} ({} khẩu phần)",
                        a["dishName"].as_str().unwrap_or(""),
                        meal_label(&meal).to_lowercase(),
                        ryu_js::Buffer::new().format(a["servings"].as_f64().unwrap_or(1.))
                    ));
                }
                self.changed().await?;
            }
            "create" => {
                let closed = self
                    .request("closePicker", &json!(self.dialog_generation.get()))
                    .await?
                    .as_bool()
                    == Some(true);
                if closed {
                    self.overlay(Value::Null);
                    self.request("navigate", &json!("/tabs/management/dish/new"))
                        .await?;
                }
            }
            "ai" => self.day_ai().await?,
            "pickerAi" => self.menu_ai().await?,
            _ => {}
        }
        Ok(())
    }
}
