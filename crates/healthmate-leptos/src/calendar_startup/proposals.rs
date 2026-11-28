use super::*;

impl State {
    pub(super) async fn open_picker(self: &Rc<Self>, meal: &str) -> Result<(), JsValue> {
        if meal_label(meal).is_empty() {
            return Ok(());
        }
        self.close();
        let seq = self.dialog_generation.get();
        *self.dialog.borrow_mut() = json!({"kind":"logging","meal":meal});
        let issue = if self.online.get() {
            self.issue()
        } else {
            json!("Cần kết nối mạng để AI gợi ý món.")
        };
        *self.picker.borrow_mut() = json!({"mealLabel":meal_label(meal).to_lowercase(),"initialServings":self.servings.get(),"allDishes":*self.catalog.borrow(),"recentDishes":*self.recent.borrow(),"loading":true,"aiLoading":false,"aiDisabledReason":issue,"aiSuggestions":[]});
        self.paint();
        let root = self
            .request("openPicker", &json!({"id":seq,"meal":meal}))
            .await?
            .dyn_into::<HtmlElement>()?;
        if !self.alive.get() || self.dialog_generation.get() != seq {
            return Ok(());
        }
        if let Some(f) = self.frame.borrow_mut().as_mut() {
            f.open_picker(root, &self.picker.borrow(), seq)?;
        }
        let list = self
            .request("catalog", &Value::Null)
            .await
            .and_then(|r| self.for_display(&r));
        if !self.alive.get() || self.dialog_generation.get() != seq {
            return Ok(());
        }
        let result = if let Ok(rows) = list {
            self.catalog.replace(rows.clone());
            self.picker.borrow_mut()["allDishes"] = rows;
            self.request("recent", &json!(20))
                .await
                .and_then(|r| self.for_display(&r))
        } else {
            Err(JsValue::FALSE)
        };
        if !self.alive.get() || self.dialog_generation.get() != seq {
            return Ok(());
        }
        if let Ok(rows) = result {
            self.recent.replace(rows.clone());
            self.picker.borrow_mut()["recentDishes"] = rows;
        }
        self.picker.borrow_mut()["loading"] = json!(false);
        self.paint();
        Ok(())
    }
    pub(super) async fn menu_ai(self: &Rc<Self>) -> Result<(), JsValue> {
        if self.dialog.borrow()["kind"] != "logging" || self.picking.get() {
            return Ok(());
        }
        if !self.online.get() {
            self.toast("Cần kết nối mạng để AI gợi ý món");
            return Ok(());
        }
        let seq = self.dialog_generation.get();
        let date = self.date();
        let meal = self.dialog.borrow()["meal"]
            .as_str()
            .unwrap_or("")
            .to_owned();
        self.picking.set(true);
        self.picker.borrow_mut()["aiLoading"] = json!(true);
        self.paint();
        let run=async {
            let dishes=self.request("catalog",&Value::Null).await?;
            if !Array::is_array(&dishes)||Array::from(&dishes).length()==0{
                self.toast("Chưa có món trong thư viện. Hãy tạo món trước khi dùng AI");return Ok(Value::Null);
            }
            let args=js(&json!({"date":date,"mealType":meal,"targets":self.target(),"currentTotals":*self.totals.borrow()}))?;
            Reflect::set(&args,&"dishes".into(),&dishes)?;
            let raw=self.bound_raw("menuAI",&args).await?;
            self.for_display(&raw)
        }.await;
        if !self.alive.get() || self.dialog_generation.get() != seq {
            return Ok(());
        }
        self.picking.set(false);
        self.picker.borrow_mut()["aiLoading"] = json!(false);
        if self.date() == date && self.dialog.borrow()["meal"] == meal {
            match run {
                Ok(items) if items.is_array() => {
                    let count = items.as_array().map_or(0, Vec::len);
                    self.picker.borrow_mut()["aiSuggestions"] = items;
                    self.toast(&format!(
                        "AI đã gợi ý {count} món cho {}",
                        meal_label(&meal).to_lowercase()
                    ));
                }
                Err(e) => self.toast(
                    &error_text(&e)
                        .unwrap_or_else(|| "AI chưa gợi ý được món, vui lòng thử lại".into()),
                ),
                _ => {}
            }
        }
        self.paint();
        Ok(())
    }
    pub(super) fn for_display(&self, raw: &JsValue) -> Result<Value, JsValue> {
        decode(raw).or_else(|_| decode(&self.call("displayText", raw)?))
    }
    async fn logged(&self, date: &str) -> Result<JsValue, JsValue> {
        let row = self.request("day", &json!(date)).await?;
        self.call("loggedContext", &row)
    }
    pub(super) async fn day_ai(self: &Rc<Self>) -> Result<(), JsValue> {
        if self.planning.get() {
            return Ok(());
        }
        if !self.online.get() {
            self.toast("Cần kết nối mạng để AI chọn món");
            return Ok(());
        }
        let date = self.date();
        self.planning.set(true);
        self.paint();
        let run = async {
            let dishes = self.request("catalog", &Value::Null).await?;
            if !Array::is_array(&dishes) || Array::from(&dishes).length() == 0 {
                self.toast("Chưa có món trong thư viện. Hãy tạo món trước khi dùng AI");
                return Ok(());
            }
            let before = self.logged(&date).await?;
            let targets = self.target();
            let target_revision = self.target_revision.get();
            let date_revision = self.date_revision.get();
            if self.date() != date {
                return Ok(());
            }
            let input = js(&json!({"date":date,"targets":targets}))?;
            Reflect::set(&input, &"dishes".into(), &dishes)?;
            for key in ["logged", "loggedMeals"] {
                let k = JsValue::from(key);
                Reflect::set(&input, &k, &Reflect::get(&before, &k)?)?;
            }
            let raw = self.bound_raw("dayAI", &input).await?;
            let after = self.logged(&date).await?;
            let k = JsValue::from("key");
            if self.date() != date
                || Reflect::get(&before, &k)? != Reflect::get(&after, &k)?
                || targets != self.target()
                || target_revision != self.target_revision.get()
                || date_revision != self.date_revision.get()
            {
                self.toast("Ngày, mục tiêu hoặc bữa đã ghi đã thay đổi. Hãy tạo lại gợi ý.");
                return Ok(());
            }
            if !Array::is_array(&raw) {
                return Err(JsValue::FALSE);
            }
            let list = Array::from(&raw);
            if list.length() == 0 {
                self.toast("Đã đạt mục tiêu đang áp dụng. Lịch ăn hiện tại được giữ nguyên.");
                return Ok(());
            }
            let items = Array::new();
            for row in list.iter() {
                let item = js_sys::Object::new();
                for key in ["mealType", "dishId", "servings"] {
                    let k = JsValue::from(key);
                    Reflect::set(&item, &k, &Reflect::get(&row, &k)?)?;
                }
                items.push(&item);
            }
            let cmd = js(&json!({"op":"replaceDatePlan","date":date}))?;
            Reflect::set(&cmd, &"items".into(), &items)?;
            let count = self
                .bound_raw("command", &cmd)
                .await?
                .as_f64()
                .ok_or(JsValue::FALSE)?;
            self.toast(&format!(
                "AI đã chọn {} món cho ngày này",
                ryu_js::Buffer::new().format(count)
            ));
            self.call("changed", &JsValue::NULL)?;
            self.refresh().await
        }
        .await;
        self.planning.set(false);
        self.paint();
        if let Err(e) = run {
            self.toast(
                &error_text(&e)
                    .unwrap_or_else(|| "AI chưa tạo được kế hoạch, vui lòng thử lại".into()),
            );
        }
        Ok(())
    }
}
