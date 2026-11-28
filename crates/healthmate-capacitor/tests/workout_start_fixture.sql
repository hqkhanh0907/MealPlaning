INSERT INTO exercise(id,name,name_vi,muscle_group,category,equipment,source,created_at) VALUES
 ('push-up','Push up','Hít đất','chest','compound','Bodyweight','db','2025-01-01'),
 ('dumbbell-floor-press','Floor press','Đẩy sàn','chest','compound','dumbbell','db','2025-01-01'),
 ('side-plank','Side plank','Plank nghiêng','abs','isolation','Bodyweight','db','2025-01-01'),
 ('biceps-curl','Curl','Cuốn tay','biceps','isolation','dumbbell','db','2025-01-01');
INSERT INTO training_plan(id,name,type,frequency,is_active,created_at) VALUES
 ('plan','Giáo án','full_body',3,1,'2025-01-01');
INSERT INTO training_plan_day(id,training_plan_id,day_of_week,name,is_rest_day,sort_order) VALUES
 ('guided','plan',1,'Buổi chân',0,1),('empty','plan',2,'Ngày rỗng',0,2),('rest','plan',3,'Nghỉ',1,3);
INSERT INTO planned_exercise(id,training_plan_day_id,exercise_id,sets,reps_min,reps_max,rest_seconds,notes,sort_order) VALUES
 ('px-b','guided','side-plank',3,20,40,0,'',1),('px-a','guided','push-up',4,7,12,75,'Giữ nhịp',0);
INSERT INTO workout_session(id,date,training_day_name,mode,origin,place_id,started_at,completed_at,created_at,status) VALUES
 ('history','2025-02-03','Buổi trước','free','composed','ed35d641-b355-493a-ad5f-6e055a6d0708','2025-02-03T02:00:00Z','2025-02-03T03:00:00Z','2025-02-03','completed'),
 ('null-history','2025-01-12',NULL,'free',NULL,NULL,'2025-01-12T03:00:00Z','2025-01-12T04:00:00Z','2025-01-12','completed'),
 ('cancelled','2025-01-10',NULL,'free','free',NULL,'2025-01-10T03:00:00Z',NULL,'2025-01-10','cancelled');
INSERT INTO workout_exercise(id,workout_session_id,exercise_id,sort_order,planned_sets,planned_min,planned_max,planned_rest,planned_notes,original_exercise_id,use_at_place,next_weight_kg,completion_note) VALUES
 ('h-z','history','side-plank',1,2,30,60,0,'',NULL,NULL,NULL,'Lịch sử'),
 ('h-a','history','dumbbell-floor-press',1,3,6,8,90,'Giữ vai','push-up',1,28,'Ghi nhận');
INSERT INTO workout_set(id,workout_exercise_id,set_number,weight_kg,reps,rest_seconds,completed_at,created_at,status) VALUES
 ('h-set','h-a',1,24,8,90,'2025-02-03 02:12:00','2025-02-03 02:12:00','logged');
