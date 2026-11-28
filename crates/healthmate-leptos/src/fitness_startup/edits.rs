use super::*;
impl Inner {
    pub(super) async fn edit(&self, rev: u32, kind: &str, value: &str) -> Result<(), JsValue> {
        let (session, date, undo) = {
            let s = self.state.borrow();
            (s.session.clone(), s.date.clone(), s.undo.clone())
        };
        if kind == "dismissUndo" {
            self.state.borrow_mut().undo = None;
            return Ok(());
        }
        let sid = if kind == "undo" {
            let Some(id) = undo else {
                return Ok(());
            };
            id
        } else {
            let Some(id) = session["id"].as_str() else {
                return Ok(());
            };
            id.to_owned()
        };
        let id = match kind {
            "cancel" | "undo" => sid.as_str(),
            _ => value,
        };
        let title = match kind {
            "deleteSet" => {
                let Some(set) = session["exercises"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .flat_map(|e| e["sets"].as_array().into_iter().flatten())
                    .find(|s| s["id"] == id)
                else {
                    return Ok(());
                };
                format!("Xóa hiệp {}?", set["set_number"])
            }
            "removeExercise" => {
                if !session["exercises"]
                    .as_array()
                    .is_some_and(|m| m.iter().any(|e| e["id"] == id))
                {
                    return Ok(());
                }
                "Xóa bài khỏi buổi tập?".into()
            }
            "cancel" => "Hủy buổi tập?".into(),
            _ => String::new(),
        };
        if kind != "undo" {
            let (message, cancel, accept) = match kind {
                "cancel" => (
                    "Buổi này sẽ dừng. Bạn có thể hoàn tác ngay sau khi hủy.",
                    "Giữ lại",
                    "Hủy buổi",
                ),
                "removeExercise" => ("Bạn sẽ mất các hiệp đã ghi cho bài này.", "Hủy", "Xóa"),
                _ => ("Ứng dụng sẽ xóa vĩnh viễn hiệp này.", "Hủy", "Xóa"),
            };
            if self
                .effect(
                    rev,
                    "confirm",
                    json!({"title":title,"message":message,"cancel":cancel,"accept":accept}),
                )
                .await?
                != true
            {
                return Ok(());
            }
        }
        let op = match kind {
            "deleteSet" => "deleteSet",
            "removeExercise" => "removeExerciseFromSession",
            "cancel" => "cancelSession",
            _ => "undoCancel",
        };
        let mut c = json!({"op":op,"id":id});
        if kind == "cancel" {
            c["now"] = self.clock_value()?["iso"].clone();
        }
        let result = self.command(rev, c).await;
        if kind == "undo" && self.current(rev) {
            self.state.borrow_mut().undo = None;
        }
        if let Err(original) = result {
            if !self.current(rev) {
                return Err(original);
            }
            let committed = if matches!(kind, "cancel" | "undo") {
                self.command(rev, json!({"op":"workoutSessionStatus","id":sid}))
                    .await?
                    == if kind == "undo" {
                        "active"
                    } else {
                        "cancelled"
                    }
            } else {
                let row = self
                    .command(rev, json!({"op":"getSession","sessionId":sid}))
                    .await?;
                row["id"] == sid
                    && row["exercises"].as_array().is_some_and(|moves| {
                        if kind == "removeExercise" {
                            !moves.iter().any(|e| e["id"] == id)
                        } else {
                            !moves
                                .iter()
                                .flat_map(|e| e["sets"].as_array().into_iter().flatten())
                                .any(|s| s["id"] == id)
                        }
                    })
            };
            if !committed {
                return Err(original);
            }
            self.next_read_version();
        }
        if matches!(kind, "undo" | "cancel") {
            if kind == "cancel" {
                let mut s = self.state.borrow_mut();
                s.undo = Some(sid);
                s.rest = 0.;
                s.selected.clear();
                self.clock.borrow_mut().reset(0.);
            }
            self.load(rev, date).await?;
            self.state.borrow_mut().success = if kind == "cancel" {
                "Đã hủy buổi tập."
            } else {
                "Đã khôi phục buổi tập."
            }
            .into();
            if kind == "cancel" {
                self.effect(rev, "navigate", json!("/training/today"))
                    .await?;
            }
        } else {
            let updated = self
                .command(rev, json!({"op":"getSession","sessionId":sid}))
                .await?;
            if updated["id"] != sid {
                return Err(fail("Không đọc được buổi tập."));
            }
            {
                let mut s = self.state.borrow_mut();
                s.session = updated;
                s.success = if kind == "deleteSet" {
                    "Đã xóa hiệp."
                } else {
                    "Đã xóa bài khỏi buổi tập."
                }
                .into();
            }
            if kind == "removeExercise" && self.state.borrow().selected == id {
                self.select(None)?;
            }
        }
        Ok(())
    }
}
