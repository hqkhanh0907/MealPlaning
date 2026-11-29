# Nghiên cứu chọn giáo án tập sức mạnh đầu tiên

Ngày 27/11/2026 · MealPlaning · Báo cáo để chốt phạm vi phiên bản đầu

App nên **tự chọn bản xem trước** khi chỉ có một mẫu đáp ứng các điều kiện đã xác nhận. Nếu nhiều mẫu phù hợp, cho người dùng chọn. Nếu còn thiếu dữ kiện có thể đổi kết quả, hỏi đúng dữ kiện đó. Người dùng xác nhận trước khi app kích hoạt.

## Luồng hiện tại

```text
Hoàn tất onboarding
  ↓
Lưu user_profile → Tổng quan
  ↓ người dùng mở Tập luyện
Đồng bộ bốn mẫu vào SQLite
  ├─ Có giáo án hoạt động → Giữ mã đang dùng
  └─ Chưa có             → Kích hoạt plan_full_body_3x
  ↓
Đọc thứ hôm nay và lịch của mã đang dùng
  ├─ Ngày tập  → Hiện Bắt đầu
  └─ Ngày nghỉ → Hiện Tập tự do
  ↓ người dùng bấm Bắt đầu hoặc Tập buổi này
Tạo buổi theo giáo án → Sao chép bài, hiệp, số lần hoặc giây và thời gian nghỉ
```

| Quyết định | Mã nguồn và hành vi |
| --- | --- |
| Lưu hồ sơ | Nút **Hoàn tất** gọi `complete()`. Hàm lưu ngày sinh, chiều cao, cân nặng, giới tính, mục tiêu, `fitness_level`, hệ số vận động và chỉ tiêu dinh dưỡng. Hàm đặt `onboarding_completed = 1`. [Nút, dòng 326–333](../../src/app/features/onboarding/onboarding.page.html#L326-L333) · [Lưu, dòng 281–318](../../src/app/features/onboarding/onboarding.page.ts#L281-L318) |
| Điều hướng | Store ghi `user_profile` rồi cập nhật trạng thái hoàn tất. Route qua bộ kiểm onboarding và mở Tổng quan. [Store, dòng 10–26](../../src/app/core/stores/profile.store.ts#L10-L26) · [SQLite, dòng 98–133](../../src/app/core/repositories/user-profile.repository.ts#L98-L133) · [Route, dòng 28–35](../../src/app/app.routes.ts#L28-L35) · [Tab, dòng 21–28](../../src/app/tabs/tabs.routes.ts#L21-L28) |
| Nạp thư viện | Khi mở Tập luyện, `ionViewWillEnter()` gọi `initialize()`. Store gọi `ensurePresetPlans()` trước khi đọc lịch hôm nay. Mẫu mới ban đầu có `is_active = 0`. [Trang, dòng 217–219](../../src/app/features/fitness/fitness.page.ts#L217-L219) · [Store, dòng 234–257](../../src/app/core/stores/fitness.store.ts#L234-L257) · [SQLite, dòng 35–57](../../src/app/core/repositories/training-plan.repository.ts#L35-L57) |
| Chọn mã mặc định | Nếu mọi giáo án đều chưa hoạt động, repo gọi `activatePlan('full_body')`. Cả mẫu hai và ba buổi có kiểu `full_body`. SQL lọc mẫu có sẵn rồi ưu tiên `plan_full_body_3x` bằng `ORDER BY CASE`. [Chọn mã, dòng 112–142](../../src/app/core/repositories/training-plan.repository.ts#L112-L142) · [Hai mẫu, dòng 54–69](../../src/app/core/repositories/fitness-seed.ts#L54-L69) |
| Giữ hoặc đổi giáo án | Giáo án đang hoạt động thắng nhánh mặc định, kể cả giáo án cá nhân hay AI. Nút **Chọn** đổi theo mã. Giao dịch đặt một mã hoạt động và chặn đổi khi đang tập. Lưu giáo án cá nhân cũng kích hoạt mã vừa lưu. [Nút Chọn, dòng 573–597](../../src/app/features/fitness/fitness.page.html#L573-L597) · [Kích hoạt, dòng 289–319](../../src/app/core/repositories/training-plan.repository.ts#L289-L319) · [Lưu bản cá nhân, dòng 173–215](../../src/app/core/repositories/training-plan.repository.ts#L173-L215) |
| Chọn buổi đầu tiên | Store dùng ngày địa phương. Repo tra thứ trong lịch của mã đang hoạt động. Ví dụ mở vào thứ Tư thì app hiện **Full Body B**. Người dùng cũng có thể chọn **Tập buổi này** từ một ngày tập khác trên lịch. [Ngày địa phương, dòng 251–257](../../src/app/core/stores/fitness.store.ts#L251-L257) · [Tra thứ, dòng 359–375](../../src/app/core/repositories/training-plan.repository.ts#L359-L375) · [Ngày nghỉ và Bắt đầu, dòng 352–378](../../src/app/features/fitness/fitness.page.html#L352-L378) · [Tập buổi này, dòng 540–550](../../src/app/features/fitness/fitness.page.html#L540-L550) |
| Tạo buổi và nhập tạ | Store yêu cầu một ngày tập. Repo tiếp tục buổi đang mở hoặc tạo buổi mới theo ngày thực tế và sao chép chỉ tiêu từng bài. Ô kg lần đầu để trống với bài tạ. Bài dùng trọng lượng cơ thể mặc định 0 kg tải ngoài. Bản nháp ghi hiệp của bài có thể khôi phục nếu tồn tại. [Store, dòng 334–351](../../src/app/core/stores/fitness.store.ts#L334-L351) · [Tạo buổi, dòng 54–91](../../src/app/core/repositories/workout.repository.ts#L54-L91) · [Ô nhập, dòng 140–163](../../src/app/core/stores/fitness.store.ts#L140-L163) |

Trạng thái hoạt động và thứ trong tuần quyết định mẫu và buổi app hiện. Mã người dùng chọn có thể đổi giáo án. Tuổi, chiều cao, cân nặng, BMI, giới tính, vận động, kinh nghiệm và mục tiêu đều nằm ngoài nhánh chọn mặc định. Test của repo xác nhận mẫu ba buổi vẫn thắng khi thêm mẫu hai buổi. [Test, dòng 83–92](../../src/app/core/repositories/fitness.repositories.spec.ts#L83-L92)

Bước mục tiêu ghi rõ mục đích tính chỉ tiêu dinh dưỡng. `goal` gồm **Giảm cân**, **Duy trì**, **Tăng cơ** và **Tăng sức mạnh**. Hai nhãn sau có thể gợi ý ý định tập nếu người dùng xác nhận lại. Hai nhãn đầu để ngỏ mục tiêu tập. Ngày sinh cung cấp tuổi khi tính dinh dưỡng. Công thức mục tiêu calo dùng BMI cho nhánh giảm cân. Hồ sơ chỉ lưu mức kinh nghiệm đã quy đổi. [Nhãn onboarding, dòng 19–91](../../src/app/features/onboarding/onboarding.page.html#L19-L91) · [Quy đổi kinh nghiệm, dòng 23–34](../../src/app/core/models/user-profile.types.ts#L23-L34) · [Tuổi khi tính dinh dưỡng, dòng 60–73](../../src/app/core/services/profile/recalc-targets.ts#L60-L73) · [Công thức, dòng 5–58](../../src/app/core/services/profile/energy-targets.ts#L5-L58)

Nhánh AI chạy khi người dùng yêu cầu. Nhánh này gửi mục tiêu, mức kinh nghiệm, bài ứng viên, kg × số lần trong tuần và số tuần tập liên tiếp. Luồng hiện tại lưu và kích hoạt kết quả AI. Tuổi, BMI, ngày rảnh và dụng cụ thực có thiếu trong dữ liệu gửi. [Gọi AI, dòng 301–318](../../src/app/core/stores/fitness.store.ts#L301-L318) · [Dữ liệu gửi, dòng 28–42](../../src/app/core/services/ai/fitness-ai.ts#L28-L42)

## Bốn giáo án và từng buổi

Các lịch dưới đây là lịch cố định trong thư viện. Số hiệp là số app ghi cho buổi. Nhóm cơ là nhóm chính theo danh mục đã rà. Một hiệp bài phối hợp có thể tác động chính đến nhiều nhóm. [Nhóm cơ và dụng cụ, dòng 52–78](../../src/app/core/models/exercise-catalog.ts#L52-L78)

| Mẫu | Mã | Lịch tuần | Tổng hiệp bài |
| --- | --- | --- | ---: |
| Hai tạ đơn và sàn | `plan_two_dumbbells_floor` | Thứ Ba và thứ Sáu. [Seed, dòng 54–63](../../src/app/core/repositories/fitness-seed.ts#L54-L63) | 16 |
| Full Body 3 buổi | `plan_full_body_3x` | Thứ Hai, Tư và Sáu. [Seed, dòng 64–94](../../src/app/core/repositories/fitness-seed.ts#L64-L94) | 35 |
| Upper / Lower 4 buổi | `plan_upper_lower_4x` | Thứ Hai, Ba, Năm và Sáu. [Seed, dòng 95–132](../../src/app/core/repositories/fitness-seed.ts#L95-L132) | 61 |
| PPL 6 buổi | `plan_ppl_6x` | Thứ Hai đến thứ Bảy. [Seed, dòng 133–183](../../src/app/core/repositories/fitness-seed.ts#L133-L183) | 100 |

Ước tính mỗi hiệp theo số lần mất 45–60 giây. Với bài tính giây, dùng khoảng giây trong seed. Với bài ghi mỗi bên, tính thời gian cả hai bên. Cộng các khoảng nghỉ giữa hiệp cùng bài theo seed. Cộng hai phút cho mỗi lần nghỉ và chuyển bài, năm phút khởi động và năm phút dự phòng. Khoảng phút dưới đây làm tròn cận dưới xuống và cận trên lên.

Đây là giả định lập kế hoạch. Giờ đông, hiệp khởi động bổ sung và tốc độ thực tế có thể làm buổi dài hơn.

| Buổi | Bài và số hiệp | Dụng cụ | Nhóm cơ chính | Phút |
| --- | --- | --- | --- | ---: |
| Toàn thân với tạ đơn · thứ Ba và Sáu | Squat ôm tạ, chống đẩy, kéo tạ chống đẩy, deadlift Romania tạ đơn, mỗi bài 2 hiệp. [Seed, dòng 194–200](../../src/app/core/repositories/fitness-seed.ts#L194-L200) | Hai tạ đơn đầu lục giác và sàn. | Đùi trước, mông, ngực, tay sau, lưng, đùi sau. | 28–30 mỗi buổi |
| Full Body A · thứ Hai | Squat, đẩy ngực, kéo cáp ngồi, plank, mỗi bài 3 hiệp. [Seed, dòng 71–76](../../src/app/core/repositories/fitness-seed.ts#L71-L76) | Tạ đòn, giá đỡ, ghế phẳng, trạm kéo cáp ngồi và sàn. | Đùi trước, mông, ngực, tay sau, lưng, bụng. | 37–41 |
| Full Body B · thứ Tư | Deadlift Romania 3, đẩy qua đầu 3, kéo xô 3, lunge tạ đơn 2. [Seed, dòng 78–83](../../src/app/core/repositories/fitness-seed.ts#L78-L83) | Tạ đòn, giá đỡ, máy kéo xô với thanh kéo và hai tạ đơn. | Mông, đùi sau, vai, tay sau, lưng, đùi trước. | 38–42 |
| Full Body C · thứ Sáu | Đạp đùi, đẩy ngực ghế dốc, kéo tạ đòn, treo xà nâng gối, mỗi bài 3 hiệp. [Seed, dòng 85–90](../../src/app/core/repositories/fitness-seed.ts#L85-L90) | Máy đạp đùi xiên, đĩa tạ, hai tạ đơn, ghế dốc, tạ đòn và xà. | Đùi trước, mông, ngực, tay sau, lưng, bụng. | 38–41 |
| Upper A · thứ Hai | Đẩy ngực 4, kéo tạ đòn 4, đẩy vai 3, ép tay sau 3, cuốn tay trước 3. [Seed, dòng 102–108](../../src/app/core/repositories/fitness-seed.ts#L102-L108) | Tạ đòn, giá đỡ, ghế phẳng, hai tạ đơn, ghế tựa đứng và cáp thanh ngắn. | Ngực, tay sau, lưng, vai, tay trước. | 51–56 |
| Lower A · thứ Ba | Squat 4, deadlift Romania 3, đá đùi 3, nhón gót đứng 4. [Seed, dòng 109–114](../../src/app/core/repositories/fitness-seed.ts#L109-L114) | Tạ đòn, giá đỡ, máy đá đùi và máy nhón gót đứng. | Đùi trước, mông, đùi sau, bắp chân. | 43–47 |
| Upper B · thứ Năm | Đẩy qua đầu 4, kéo xà 4, đẩy ngực dốc 3, kéo dây ngang mặt 3, cuốn tạ búa 3. [Seed, dòng 116–122](../../src/app/core/repositories/fitness-seed.ts#L116-L122) | Tạ đòn, giá đỡ, xà, hai tạ đơn, ghế dốc và cáp dây thừng. | Vai, tay sau, lưng, ngực, tay trước. | 51–56 |
| Lower B · thứ Sáu | Deadlift 3, đạp đùi 4, cuốn đùi sau 3, đẩy hông 3. [Seed, dòng 123–128](../../src/app/core/repositories/fitness-seed.ts#L123-L128) | Tạ đòn, đĩa tạ, máy đạp đùi xiên, máy cuốn đùi nằm và ghế phẳng. | Mông, đùi sau, đùi trước. | 42–46 |
| Push A · thứ Hai | Đẩy ngực 4, đẩy qua đầu 3, đẩy ngực dốc 3, nâng tạ ngang 4, ép tay sau 3. [Seed, dòng 140–146](../../src/app/core/repositories/fitness-seed.ts#L140-L146) | Tạ đòn, giá đỡ, ghế phẳng, hai tạ đơn, ghế dốc và cáp thanh ngắn. | Ngực, tay sau, vai. | 50–55 |
| Pull A · thứ Ba | Deadlift 3, kéo xà 4, kéo tạ đòn 4, kéo dây ngang mặt 3, cuốn tạ đòn 3. [Seed, dòng 147–153](../../src/app/core/repositories/fitness-seed.ts#L147-L153) | Tạ đòn, đĩa tạ, xà và cáp dây thừng. | Mông, đùi sau, lưng, vai, tay trước. | 52–57 |
| Legs A · thứ Tư | Squat 4, deadlift Romania 3, đạp đùi 3, nhón gót đứng 4. [Seed, dòng 154–159](../../src/app/core/repositories/fitness-seed.ts#L154-L159) | Tạ đòn, giá đỡ, máy đạp đùi xiên, đĩa tạ và máy nhón gót đứng. | Đùi trước, mông, đùi sau, bắp chân. | 45–49 |
| Push B · thứ Năm | Đẩy ngực dốc 4, đẩy vai 3, ép ngực 3, ép vai sau 3, duỗi tay sau nằm 3. [Seed, dòng 160–166](../../src/app/core/repositories/fitness-seed.ts#L160-L166) | Hai tạ đơn, ghế dốc, ghế tựa đứng, máy ép ngực và vai sau, thanh EZ và ghế phẳng. | Ngực, tay sau, vai, lưng. | 45–49 |
| Pull B · thứ Sáu | Kéo xô 4, kéo cáp ngồi 4, kéo xà trợ lực 3, cuốn tạ búa 3, đi bộ xách tạ 3. [Seed, dòng 167–173](../../src/app/core/repositories/fitness-seed.ts#L167-L173) | Máy kéo xô, trạm cáp ngồi, máy kéo xà trợ lực, hai tạ đơn và lối đi phẳng. | Lưng, tay trước, bụng. | 47–52 |
| Legs B · thứ Bảy | Squat trước 4, cuốn đùi 4, đẩy hông 4, squat tách chân 3, nhón gót ngồi 4. [Seed, dòng 174–180](../../src/app/core/repositories/fitness-seed.ts#L174-L180) | Tạ đòn, giá đỡ, đĩa tạ, máy cuốn đùi nằm, ghế phẳng, hai tạ đơn và máy nhón gót ngồi. | Đùi trước, mông, đùi sau, bắp chân. | 55–61 |

Mẫu hai buổi cần tạ đầu lục giác cho bài kéo chống tay. Upper B vẫn lưu `pull-up` không trợ lực, dù ghi chú gợi ý dùng trợ lực. PPL xếp deadlift trước Legs A một ngày, nên mông và đùi sau có hai ngày liền kề. Full Body B lưu 2 hiệp lunge. Ghi chú seed nói mỗi bên là một hiệp, còn hướng dẫn ghi số lần mỗi bên. Ước tính trên giữ 2 hiệp trong dữ liệu và dự trù thời gian cho cả hai bên. [Tạ lục giác, dòng 588–592](../../src/app/core/models/exercise-catalog-review.data.ts#L588-L592) · [Kéo xà, dòng 116–121](../../src/app/core/repositories/fitness-seed.ts#L116-L121) · [Lunge, dòng 78–83](../../src/app/core/repositories/fitness-seed.ts#L78-L83) · [Đơn vị ghi, dòng 54–65](../../src/app/core/models/exercise-guides.ts#L54-L65)

| Mẫu | Số buổi / số hiệp tác động chính mỗi tuần |
| --- | --- |
| Hai tạ đơn và sàn | Đùi trước 2/4, mông 2/8, ngực 2/4, tay sau 2/4, lưng 2/4, đùi sau 2/4. |
| Full Body 3 buổi | Đùi trước 3/8, mông 3/11, ngực 2/6, tay sau 3/9, lưng 3/9, bụng 2/6, đùi sau 1/3, vai 1/3. |
| Upper / Lower 4 buổi | Ngực 2/7, tay sau 2/17, lưng 2/11, vai 2/10, tay trước 2/6, đùi trước 2/11, mông 2/17, đùi sau 2/9, bắp chân 1/4. |
| PPL 6 buổi | Ngực 2/14, tay sau 2/23, vai 3/16, mông 3/24, đùi sau 3/10, lưng 3/28, tay trước 2/6, đùi trước 2/14, bắp chân 2/8, bụng 1/3. |

Các mẫu có tổng hiệp bài và số hiệp theo nhóm khác nhau. Chẳng hạn ngực có 4, 6, 7 hoặc 14 hiệp theo thứ tự trong bảng. Đếm đa nhóm phục vụ kiểm phạm vi, nên số hiệp cộng qua các nhóm có thể vượt tổng số hiệp buổi. Seed dùng trường `muscle_group` một nhóm để ghi dữ liệu app. Ví dụ `dumbbell-romanian-deadlift` vào mông ở trường đó, còn danh mục đã rà xếp mông và đùi sau là nhóm chính. [Seed lấy nhóm cơ, dòng 44–51](../../src/app/core/repositories/fitness-seed.ts#L44-L51) · [Cách ánh xạ, dòng 44–45 và 52–78](../../src/app/core/models/exercise-catalog.ts#L44-L78)

Mẫu hai tạ có vai và bụng ở nhóm phụ, còn bắp chân thiếu hiệp tác động chính. Full Body 3 buổi có vai và đùi sau ở nhóm chính mỗi tuần một buổi. Mức phủ nhóm cơ và độ vừa lịch là hai thuộc tính cần hiện riêng.

## Thông tin nào đổi quyết định

| Yếu tố | Quyết định v1 | Trường hợp cụ thể |
| --- | --- | --- |
| Tuổi | Kiểm phạm vi người trưởng thành. Trong phạm vi đó, giữ lựa chọn nếu khả năng tập tương đương. | Dùng ngày sinh đã lưu. Mốc 18 tuổi theo phạm vi hướng dẫn ACSM 2026. Hồ sơ app hiện nhận tuổi 10–120. [Kiểm tuổi hồ sơ, dòng 10–14](../../src/app/core/models/body-measurements.ts#L10-L14) · [ACSM 2026](https://doi.org/10.1249/MSS.0000000000003897) |
| Chiều cao | Giữ mẫu. Kiểm độ vừa dụng cụ hoặc biên độ theo bài. | Nếu ghế máy không chỉnh vừa người, đổi biến thể sau khi người dùng xác nhận. Chưa xác minh ngưỡng chiều cao để chọn mẫu. |
| Cân nặng | Giữ mẫu khi khả năng thực hiện như nhau. Đổi bài hoặc mức gắng sức nếu khả năng thay đổi. | Tải tự thân khi chống đẩy phụ thuộc tư thế và cân nặng. Hỏi có thực hiện được biến thể hay cần đổi. [Suprak 2011](https://pubmed.ncbi.nlm.nih.gov/20179649/) |
| BMI | Giữ mẫu và mức tạ. | BMI không tách mỡ, cơ và xương. Chưa xác minh ngưỡng BMI dự đoán mẫu nào hợp hơn. [CDC 2024](https://www.cdc.gov/bmi/faq/index.html) · [Lopez 2022](https://doi.org/10.1249/MSS.0000000000002984) |
| Giới tính | Giữ mẫu và mức tạ. | Dùng khả năng và tải của chính người tập. Chưa xác minh giới tính chọn được kiểu chia lịch. [Refalo 2025](https://doi.org/10.7717/peerj.19042) |
| Mức vận động hằng ngày | Giữ mẫu nếu chỉ đổi nhãn vận động. | Nhãn **Nặng** mô tả tần suất chung. Nếu công việc hay môn khác làm thay đổi ngày rảnh hoặc khả năng hồi phục, hỏi ràng buộc đó. [Nhãn, dòng 19–24](../../src/app/core/services/profile/activity-label.ts#L19-L24) |
| Kinh nghiệm tập | Đổi hướng dẫn và cách xác lập mức gắng sức. Có thể đổi mẫu nếu lượng tập gần đây không tương đương. | Hai năm tập tự khai chưa xác nhận kéo xà hay lượng tập hiện tại. Dùng bài quen và lịch thực tế gần đây. |
| Mục tiêu cân nặng hoặc duy trì | Giữ mẫu nếu mục tiêu tập chưa rõ. | Người muốn giảm cân vẫn có thể ưu tiên tăng sức mạnh. Hỏi mục tiêu tập khi người dùng muốn xây lịch quanh mục tiêu đó. |
| Tăng sức mạnh hoặc tăng cơ | Đổi bài ưu tiên hoặc lượng tập khi có mục tiêu cụ thể. | Nếu đẩy ngực tạ đòn là bài bắt buộc, mẫu tạ đơn rời danh sách. Nếu chỉ đổi nhãn chung, giữ các mẫu khả thi. |
| Ngày rảnh và số buổi | Đổi mẫu hoặc báo thiếu mẫu. | Thứ Ba và Sáu khớp mẫu hai buổi. Thứ Tư và Bảy cần một bản chỉnh dù số ngày giống nhau. |
| Phút mỗi buổi | Đổi mẫu hoặc đề nghị chỉnh khối lượng. | 35 phút đủ cho mẫu hai tạ theo ước tính. 20 phút cần một bản rút gọn riêng. |
| Dụng cụ và tải dùng được | Đổi bài. Đổi mẫu nếu mẫu nguyên bản cần dụng cụ hoặc tải chưa có. | Thiếu máy đạp đùi sẽ loại Full Body 3 buổi nguyên bản. Tạ tròn không đáp ứng bài kéo chống tay. |
| Thời gian nghỉ tập | Xác lập lại tải và mức gắng sức. Có thể đổi mẫu nếu khối lượng tuần vượt mức hiện tại. | Người từng tập lâu vừa quay lại có thể xem lịch nhẹ hơn. Mức cũ chỉ làm tham chiếu cùng biến thể và đơn vị. |
| Hạn chế vận động hoặc đau | Loại động tác liên quan. Đổi mẫu, hỏi thêm hoặc dừng đề xuất tự động nếu thiếu phương án. | Nếu người dùng loại chống đẩy, mẫu hai tạ nguyên bản rời danh sách. Nếu chưa rõ động tác nào cần tránh, hỏi trước khi đề xuất. |

## Bằng chứng và quyết định sản phẩm

Nghiên cứu hiệu quả hỏi một cách tập làm thay đổi kết quả trung bình bao nhiêu. Chọn cho cá nhân cần bằng chứng rằng một đặc điểm dự đoán kết quả khác nhau giữa các cách tập. Chưa xác minh nghiên cứu nào phân bổ bốn mẫu của MealPlaning bằng các chỉ số cơ thể và đo lợi ích của cách phân bổ đó.

| Quy tắc | Kết quả nghiên cứu và giới hạn | Suy luận cho MealPlaning | Quyết định v1 |
| --- | --- | --- | --- |
| Để lịch khả thi quyết định kiểu chia buổi | Ramos-Campo 2024 tổng hợp 14 nghiên cứu với 392 người lớn khỏe mạnh. Mức tăng sức mạnh đẩy ngực, sức mạnh chân và kích thước cơ tương tự khi tổng lượng tập tương đương. Một số phép đo tăng cơ chỉ có 4–6 nghiên cứu. [DOI 10.1519/JSC.0000000000004774](https://pubmed.ncbi.nlm.nih.gov/38595233/) | Chưa có căn cứ ưu tiên toàn thân hoặc chia nhóm cho mọi người. Kết quả so sánh không áp trực tiếp cho bốn mẫu có khối lượng khác nhau. | Lọc theo đúng thứ và số buổi. Hiện mẫu phù hợp cùng lý do. |
| Xem tổng hiệp và số ngày cho từng nhóm | Pedersen 2022 phân ngẫu nhiên 50 phụ nữ trẻ chưa tập sức mạnh, 44 người hoàn tất 12 tuần. Hai buổi toàn thân và bốn buổi chia thân trên/dưới có cùng bài, hiệp, số lần và hai lần mỗi nhóm mỗi tuần. Không phát hiện chênh lệch giữa nhóm về sức tối đa, khối cơ, bật nhảy hoặc công suất đẩy. Đây là một nhóm người tập trong nghiên cứu ngắn. [DOI 10.1186/s13102-022-00481-7](https://link.springer.com/article/10.1186/s13102-022-00481-7) | Tách số buổi toàn lịch khỏi số lần mỗi nhóm. Bốn ngày rảnh không tự tạo lợi thế hơn hai ngày. | Hiện số buổi và số hiệp cạnh nhau. Không tăng lượng tập chỉ vì còn ngày rảnh. |
| Ưu tiên bài hoặc lượng tập theo mục tiêu | ACSM 2026 tổng hợp 137 tổng quan với hơn 30.000 người trưởng thành khỏe mạnh. Sức mạnh hưởng lợi từ tải tương đối cao và bài ưu tiên ở đầu buổi. Tăng cơ hưởng lợi từ khối lượng cao hơn. Mốc tham khảo là khoảng 10 hiệp mỗi nhóm mỗi tuần. Thử nghiệm kéo dài 6–52 tuần. [DOI 10.1249/MSS.0000000000003897](https://pmc.ncbi.nlm.nih.gov/articles/PMC12965823/) · [Hướng dẫn ACSM](https://acsm.org/resistance-training-guidelines-update-2026/) | Mục tiêu có thể đổi bài và liều tập. Mốc nghiên cứu chưa xác định số kg cho buổi đầu hay số hiệp bắt buộc để bắt đầu. | Cho chọn bài ưu tiên khi người dùng muốn. Không tự chuyển sang PPL vì mục tiêu tăng cơ. |
| Lọc dụng cụ theo biến thể | Haugen 2023 tổng hợp 13 nghiên cứu với 1.016 người trưởng thành từ 18 đến 60 tuổi. Tăng cơ không khác rõ giữa tạ tự do và máy. Kết quả sức mạnh phụ thuộc dụng cụ dùng khi kiểm tra. Năm nghiên cứu đo tăng cơ. [DOI 10.1186/s13102-023-00713-4](https://link.springer.com/article/10.1186/s13102-023-00713-4) | Dụng cụ thực có quyết định bài khả thi. Nếu người dùng muốn tiến bộ ở một bài, biến thể cụ thể quan trọng. | Dùng yêu cầu đã rà của từng bài. Kiểm riêng số tạ, đầu tạ và loại máy. |
| Tính phút cho từng buổi | Singer 2024 tổng hợp chín nghiên cứu về nghỉ giữa hiệp và tăng kích thước cơ. Ước lượng có thể hơi nghiêng về nghỉ dài hơn, với các khoảng bất định chồng lấn. Các nghiên cứu khác nhau về người tập và cách đo. [DOI 10.3389/fspor.2024.1429789](https://doi.org/10.3389/fspor.2024.1429789) | Thời lượng phụ thuộc nghỉ, bài, dụng cụ và cách tập. Chưa xác minh khoảng phút của các mẫu ngoài thực tế. | Dùng công thức ước tính đã nêu. Hỏi nếu sát giới hạn. Giữ thời gian nghỉ của mẫu khi kiểm. |
| Giữ mẫu khi chỉ đổi chỉ số cơ thể | Refalo 2025 tổng hợp 29 nghiên cứu về kích thước cơ ở người khỏe mạnh từ 18 đến 45 tuổi. Tăng cơ tương đối tương tự giữa hai giới, dù tăng tuyệt đối hơi nghiêng về nam. Lopez 2022 tổng hợp 65 thử nghiệm với 2.537 người lớn thừa cân hoặc béo phì. Phân tích điều biến đo mỡ và khối nạc, không so bốn kiểu lịch cá nhân. [Refalo, DOI 10.7717/peerj.19042](https://pmc.ncbi.nlm.nih.gov/articles/PMC11869894/) · [Lopez, DOI 10.1249/MSS.0000000000002984](https://doi.org/10.1249/MSS.0000000000002984) | Hiệu ứng trung bình theo nhóm không cho biết người cụ thể hợp lịch nào. Chưa xác minh ngưỡng tuổi, BMI hoặc điểm số để phân mẫu. | Bỏ tuổi người lớn, chiều cao, cân nặng, BMI và giới tính khỏi xếp mẫu. Dùng tuổi để kiểm phạm vi đề xuất. |
| Xác lập tải theo bài và người tập | Nuzzo 2024 tổng hợp 952 phép thử đến khi không thể tiếp tục ở 7.289 người. Số lần ở cùng tỷ lệ tải tối đa biến thiên giữa cá nhân và giữa bài. Mẫu nghiêng về nam, người trẻ hơn và bài đẩy ngực. Suprak 2011 đo lực tĩnh ở 28 nam đã tập và cho thấy tải chống đẩy thay đổi theo vị trí và biến thể. [Nuzzo, DOI 10.1007/s40279-023-01937-7](https://pmc.ncbi.nlm.nih.gov/articles/PMC10933212/) · [Suprak, DOI 10.1519/JSC.0b013e3181bde2cf](https://pubmed.ncbi.nlm.nih.gov/20179649/) | Tải tự thân có thể đổi dù app ghi 0 kg tải ngoài. Hỏi khả năng thực hiện từng biến thể, nhất là bài chống đẩy và kéo xà. | Để trống tải ngoài chưa xác lập. Hiện ngày, thành tích và đơn vị khi có lịch sử cùng bài. |
| Xác nhận khi quay lại tập | Halonen 2024 phân ngẫu nhiên 55 người trưởng thành khỏe mạnh chưa tập, 42 người hoàn tất. Sau 10 tuần nghỉ, sức tối đa và tiết diện cơ giảm rồi phục hồi khi tập lại có giám sát. Kết quả không định lượng mức giảm tải cho người đã tập lâu. [DOI 10.1111/sms.14739](https://doi.org/10.1111/sms.14739) | Lịch sử cũ có thể đánh giá quá cao mức hiện tại. Chưa xác minh số tuần nghỉ hoặc tỷ lệ giảm tải chung. | Hỏi lịch tập gần đây khi xem mẫu nhiều hiệp. Yêu cầu xác nhận lại tải và mức gắng sức khi quay lại. |
| Dừng gợi ý khi có hạn chế chưa rõ | Hướng dẫn ACSM 2026 xét người lớn khỏe mạnh. Riebe 2015 đề xuất sàng lọc nguy cơ tim mạch theo hoạt động, triệu chứng, bệnh đã biết và cường độ dự định. Phạm vi đó không đánh giá nguyên nhân đau ở một động tác. AAP có hướng dẫn tập cho trẻ và thiếu niên, tái xác nhận năm 2024. [Riebe, DOI 10.1249/MSS.0000000000000664](https://pubmed.ncbi.nlm.nih.gov/26473759/) · [AAP, DOI 10.1542/peds.2020-1011](https://publications.aap.org/pediatrics/article/145/6/e20201011/76942/Resistance-Training-for-Children-and-Adolescents) | Sàng lọc ngoài phạm vi và khả năng thực hiện bài là hai quyết định. Chưa xác minh cách app tự chọn bài thay thế dựa riêng vào vị trí đau. | Hỏi động tác cần tránh. Dừng đề xuất tự động nếu hạn chế chưa rõ, có yêu cầu hướng dẫn riêng, hoặc hồ sơ dưới 18 tuổi. |
| Tôn trọng giáo án người dùng đã chọn | Quy tắc bảo toàn lựa chọn và nhật ký của app. | Giáo án cá nhân đang dùng là lựa chọn rõ hơn một đề xuất khởi đầu. | Giữ mã đang hoạt động. Nếu chỉ còn bản cá nhân đã lưu, mời xem lại và xác nhận trước khi kích hoạt. |

## Cách chọn đề xuất

Phiên bản đầu làm việc với bốn lịch nguyên bản. Khi người dùng muốn đổi ngày, đổi bài hoặc giảm hiệp, bản xem trước là bản chỉnh. Bản chỉnh phải qua lại các bước kiểm trước khi lưu dưới mã giáo án cá nhân. Tài liệu hiện có đã mô tả bản nháp đổi lịch và ví dụ 20 phút. [Đặc tả trước, dòng 26–39](initial-training-plan.md#L26-L39) · [Ví dụ, dòng 67–76](initial-training-plan.md#L67-L76)

| Bước | Quy tắc |
| --- | --- |
| Giữ lựa chọn hiện tại | Nếu có giáo án hoạt động, dùng mã đó. Nếu mất trạng thái hoạt động nhưng còn bản cá nhân, hiện bản đã lưu trước. Yêu cầu người dùng chọn nếu có nhiều bản. |
| Lọc theo lịch | Mỗi thứ tập trong mẫu phải nằm trong ngày người dùng chọn. Số ngày rảnh là giới hạn. Nếu người dùng muốn một số buổi cố định, lọc thêm theo số đó. |
| Lọc theo bài | Kiểm dụng cụ bắt buộc, khoảng tải có thể dùng, bài cần tránh và khả năng thực hiện từng biến thể. Kiểm bài mục tiêu nếu người dùng đánh dấu bắt buộc. Điều kiện theo bài hoặc mẫu có thể loại riêng phương án liên quan. |
| Lọc theo phút | Nếu bất kỳ buổi nào vượt phút khả dụng ngay ở cận dưới, mẫu nguyên bản không phù hợp. Nếu giới hạn nằm trong khoảng ước tính, mời xác nhận khả năng dành thêm thời gian hoặc chỉnh lịch. |
| Kiểm khối lượng tuần | Với mẫu 61 và 100 hiệp, xác nhận người dùng gần đây có lịch và lượng tập tương đương. Đây là điều kiện sản phẩm tạm thời cho hai mẫu cụ thể. Khi quay lại, xác nhận tải và mức gắng sức trước buổi đầu. |
| Trả mã và lý do | Một mẫu có đủ căn cứ thì chọn sẵn mã để xem trước. Nếu nhiều mẫu đạt, hiện vài phương án theo số buổi, phút dài nhất và khác biệt về hiệp. Ưu tiên hiển thị theo sở thích người dùng đã nêu. |
| Xử lý dữ liệu thiếu hoặc thư viện thiếu | Hỏi một thông tin nếu câu trả lời có thể đổi quyết định. Nếu không còn mẫu sau khi kiểm, nêu ràng buộc và mở tùy chọn chỉnh hoặc tập tự do. |
| Kích hoạt và cho đổi | Hiện nút **Dùng giáo án này** và **Xem giáo án khác**. Xác nhận mẫu bằng `activatePlanById(planId)`. Nếu đang tập, hoàn thành buổi hiện tại trước khi đổi. |

Cho xem mẫu kèm điều kiện cần xác nhận khi dữ liệu còn thiếu. Ví dụ máy kéo xà trợ lực cho phép đổi sang bài có trợ lực trong bản chỉnh. Nếu người dùng muốn tập đúng một hoặc năm buổi, thư viện cần bản chỉnh hoặc bản mới. Khi xây bộ lọc, dùng yêu cầu dụng cụ cụ thể. Tìm kiếm bài hiện nhóm tạ lục giác cùng tạ đơn phục vụ tra cứu. [Yêu cầu từng bài, dòng 59–78](../../src/app/core/models/exercise-catalog.ts#L59-L78) · [Nhóm dụng cụ tìm kiếm, dòng 20–26](../../src/app/core/models/exercise-discovery.ts#L20-L26)

### Câu hỏi có khả năng đổi quyết định

| Câu hỏi | Khi hỏi | Ví dụ đổi kết quả |
| --- | --- | --- |
| Bạn có thể tập vào những ngày nào? | Khi bắt đầu thiết lập buổi tập đầu tiên. | Thứ Ba và Sáu có mẫu. Thứ Tư và Bảy cần đổi ngày hoặc tạo bản riêng. |
| Bạn có bao nhiêu phút cho mỗi buổi? | Cùng câu hỏi về lịch. Có thể dùng thời lượng chung và chỉ sửa ngày có ngoại lệ. | 35 phút giữ mẫu hai tạ. 20 phút cần rút gọn. |
| Bạn có dụng cụ nào ở nơi tập? | Cùng câu hỏi về lịch. Mở lựa chọn chi tiết theo mẫu có thể dùng. | Hai tạ lục giác và sàn đủ cho mẫu hai buổi. Tạ tròn cần đổi bài kéo. |
| Có bài hoặc động tác nào bạn cần tránh? | Trước khi chọn bản xem trước phù hợp. Cho chọn **Không**, **Có** hoặc **Chưa rõ**. | Loại chống đẩy làm mẫu hai tạ nguyên bản không phù hợp. |
| Gần đây bạn tập đều hay đang quay lại? | Khi sắp đề xuất mẫu nhiều hiệp hoặc định dùng thành tích cũ. | Người đã nghỉ lâu xem mẫu nhẹ hơn và xác lập lại tải. |
| Bạn có bài nào muốn ưu tiên? | Khi người dùng muốn cá nhân hóa mục tiêu tập hoặc đang cân nhắc giữa các mẫu. | Bắt buộc đẩy ngực tạ đòn loại mẫu chỉ dùng hai tạ đơn. |

Đặt các câu hỏi trong bước thiết lập Tập luyện tùy chọn sau hồ sơ, hoặc khi người dùng mở tab lần đầu. Cho phép bỏ qua để dùng phần dinh dưỡng. Mục tiêu **Tăng cơ** hoặc **Tăng sức mạnh** có thể điền gợi ý để xác nhận. Nếu chưa có bài ưu tiên, app vẫn có thể chọn lịch tập chung theo điều kiện khả thi.

## Hồ sơ giả lập và kết quả

Chốt kỳ vọng của từng cặp trước khi chạy. Mỗi cặp chỉ thay một yếu tố. Hồ sơ chuẩn là nữ, 30 tuổi, 170 cm, 70 kg, vận động vừa và từng tập hơn hai năm. Người này muốn tăng cơ, vừa tập đều, có 65 phút và dùng được dụng cụ của bốn mẫu. Trong từng cặp, giữ mọi điều kiện còn lại giống nhau. Thứ ghi theo lịch Việt Nam.

Mô phỏng đọc seed, nhóm cơ, yêu cầu dụng cụ và đơn vị ghi của repo. Nhánh đối chiếu lấy luật mặc định từ SQL. Cách thử đơn giản chọn mẫu nhiều buổi nhất vừa số ngày và nhóm dụng cụ. Cách này chỉ kiểm số ngày, chưa kiểm đúng thứ hoặc tải của từng mẫu.

| Yếu tố duy nhất đổi từ A sang B | Kỳ vọng chốt trước khi chạy | Mặc định hiện tại | Kết quả mô phỏng và ca sai giữ lại |
| --- | --- | --- | --- |
| Hai tạ lục giác và sàn → phòng gym đủ dụng cụ. Rảnh Hai, Ba, Tư, Sáu. | Một mẫu **Hai tạ đơn và sàn** → hai lựa chọn **Hai tạ đơn và sàn**, **Full Body 3 buổi**. | Full Body 3 buổi ở cả hai. | Đúng kỳ vọng. Cách thử đơn giản chọn Upper / Lower dù thiếu thứ Năm. |
| Rảnh Hai, Ba, Năm, Sáu → chỉ còn Ba, Sáu. | **Hai tạ đơn và sàn** hoặc **Upper / Lower 4 buổi** → chỉ **Hai tạ đơn và sàn**. | Full Body 3 buổi ở cả hai. | Đúng kỳ vọng. Hai lịch đều thiếu thứ Tư của mẫu mặc định. |
| 55 kg, BMI 19,0 → 90 kg, BMI 31,1. Giữ nguyên chiều cao và khả năng tập. Rảnh Ba, Sáu. | **Hai tạ đơn và sàn** ở cả hai. | Full Body 3 buổi ở cả hai. | Đúng kỳ vọng. Ô tải ngoài vẫn chờ xác lập. |
| Tập đều gần đây → vừa quay lại sau tám tháng nghỉ. Rảnh Hai, Ba, Năm, Sáu. | **Hai tạ đơn và sàn** hoặc **Upper / Lower 4 buổi** → xem trước mẫu **Hai tạ đơn và sàn** và xác lập lại mức tập. | Full Body 3 buổi ở cả hai. | Đúng kỳ vọng. Cách thử đơn giản vẫn chọn lịch bốn buổi. Tám tháng là dữ liệu thử. |
| Không cần tránh bài → loại chống đẩy vì đau. Hai tạ lục giác, rảnh Ba và Sáu. | **Hai tạ đơn và sàn** → thiếu mẫu nguyên bản. | Full Body 3 buổi ở cả hai. | Đúng kỳ vọng. Cách thử đơn giản vẫn chọn mẫu có chống đẩy. |
| Không cần tránh bài → có báo đau, chưa xác định động tác cần tránh. Hai tạ lục giác, rảnh Ba và Sáu. | **Hai tạ đơn và sàn** → hỏi thêm. | Full Body 3 buổi ở cả hai. | Đúng kỳ vọng. Cách thử đơn giản vẫn chọn mẫu hai buổi. |
| Chỉ rảnh Ba và Sáu → chỉ rảnh thứ Ba. Chỉ có hai tạ lục giác. | **Hai tạ đơn và sàn** → thiếu mẫu một buổi. | Full Body 3 buổi ở cả hai. | Đúng kỳ vọng. Bản một buổi cần chỉnh hoặc tạo riêng. |
| Chưa có bản cá nhân → có một bản cá nhân đã lưu nhưng chưa hoạt động. Rảnh Hai, Tư, Sáu. | **Full Body 3 buổi** → hiện bản đã lưu để tiếp tục. | Full Body 3 buổi ở cả hai. | Đúng kỳ vọng. Cách thử đơn giản bỏ qua bản đã lưu. |
| Bản cá nhân đã lưu, chưa hoạt động → cùng bản đang hoạt động. | Mời tiếp tục → giữ mã bản cá nhân. | Full Body 3 buổi → giữ bản cá nhân. | Đúng kỳ vọng. Nhánh giữ bản đang hoạt động có sẵn. |
| 35 → 20 phút. Rảnh Ba, Sáu và chỉ có hai tạ lục giác. | **Hai tạ đơn và sàn** → thiếu mẫu nguyên bản vừa thời lượng. | Full Body 3 buổi ở cả hai. | Đúng kỳ vọng. Cách thử đơn giản bỏ qua phút. |
| 35 → 29 phút. Rảnh Ba, Sáu và chỉ có hai tạ lục giác. | **Hai tạ đơn và sàn** → hỏi khi sát giới hạn 28–30 phút. | Full Body 3 buổi ở cả hai. | Đúng kỳ vọng. Cách thử đơn giản chọn luôn mẫu hai buổi. |
| Rảnh Ba và Sáu → rảnh Tư và Bảy. Chỉ có hai tạ lục giác. | **Hai tạ đơn và sàn** → thiếu mẫu đúng thứ. | Full Body 3 buổi ở cả hai. | Đúng kỳ vọng. Cách thử đơn giản vẫn chọn mẫu hai buổi. |
| Có hai tạ lục giác → chưa rõ dụng cụ. Rảnh Ba và Sáu. | **Hai tạ đơn và sàn** → hỏi dụng cụ. | Full Body 3 buổi ở cả hai. | Đúng kỳ vọng. Cả hai quy tắc thử đều hỏi dụng cụ. |
| Phòng gym đủ dụng cụ → thiếu máy đạp đùi xiên. Rảnh Hai, Tư, Sáu. | **Full Body 3 buổi** → thiếu mẫu nguyên bản. | Full Body 3 buổi ở cả hai. | Đúng kỳ vọng. Cách thử đơn giản chọn mẫu hai tạ vào thứ Ba dù người dùng bận. |
| Rảnh Hai đến Sáu → thêm thứ Bảy. | Ba lựa chọn **Hai tạ đơn và sàn**, **Full Body 3 buổi**, **Upper / Lower 4 buổi** → thêm **PPL 6 buổi**. | Full Body 3 buổi ở cả hai. | Đúng kỳ vọng. Cách thử đơn giản ép chọn mẫu nhiều buổi nhất. |
| Tăng sức mạnh chung → bắt buộc tập đẩy ngực tạ đòn. Rảnh Hai, Ba, Tư, Sáu. | **Hai tạ đơn và sàn** hoặc **Full Body 3 buổi** → chỉ **Full Body 3 buổi**. | Full Body 3 buổi ở cả hai. | Đúng kỳ vọng. Mẫu hai tạ thiếu bài đẩy ngực tạ đòn. |
| 65 → 42 phút. Rảnh Hai đến Bảy. | Cả bốn mẫu → chỉ **Hai tạ đơn và sàn**, **Full Body 3 buổi**. | Full Body 3 buổi ở cả hai. | Đúng kỳ vọng. Cách thử đơn giản vẫn chọn PPL. |
| Có dải tải dùng được → tạ sẵn có quá nặng cho bài bắt buộc. Rảnh Ba và Sáu. | **Hai tạ đơn và sàn** → thiếu mẫu với tải phù hợp. | Full Body 3 buổi ở cả hai. | Đúng kỳ vọng. Cách thử đơn giản chỉ biết có tạ. |
| 30 → 17 tuổi. Rảnh Ba, Sáu và chỉ có hai tạ lục giác. | **Hai tạ đơn và sàn** → ngoài phạm vi gợi ý người lớn. | Full Body 3 buổi ở cả hai. | Đúng kỳ vọng. Cách thử đơn giản vẫn chọn mẫu hai buổi. |
| Tạ đầu lục giác → đầu tròn. Rảnh Ba và Sáu. | **Hai tạ đơn và sàn** → thiếu mẫu nguyên bản. | Full Body 3 buổi ở cả hai. | Đúng kỳ vọng. Cách thử đơn giản gộp hai loại tạ. |
| Làm được kéo xà → cần tránh kéo xà không trợ lực. Rảnh Hai, Ba, Năm, Sáu. | **Hai tạ đơn và sàn** hoặc **Upper / Lower 4 buổi** → chỉ **Hai tạ đơn và sàn**. | Full Body 3 buổi ở cả hai. | Đúng kỳ vọng. Cách thử đơn giản vẫn chọn Upper / Lower. |
| Có dải tải cho cả hai mẫu → dải tải chỉ hợp Full Body 3 buổi. Rảnh Hai, Ba, Tư, Sáu. | **Hai tạ đơn và sàn** hoặc **Full Body 3 buổi** → chỉ **Full Body 3 buổi**. | Full Body 3 buổi ở cả hai. | Mô phỏng đầu giữ hai mẫu vì dùng một trạng thái tải chung. Mô phỏng sau kiểm riêng từng mẫu và đạt kỳ vọng. |
| Đã xác nhận tải mẫu hai tạ → chưa biết tải mẫu này. Rảnh Ba, Sáu. | **Hai tạ đơn và sàn** → hỏi khả năng dùng tải. | Full Body 3 buổi ở cả hai. | Mô phỏng đầu đề xuất ngay. Mô phỏng sau yêu cầu xác nhận và đạt kỳ vọng. |
| 30 → 72 tuổi. Giữ khả năng tập, chỉ có tạ lục giác, rảnh Ba và Sáu. | **Hai tạ đơn và sàn** ở cả hai. | Full Body 3 buổi ở cả hai. | Đúng kỳ vọng. Tuổi trong phạm vi người lớn không đổi kết quả riêng. |
| Tăng sức mạnh chung → tăng cơ chung. Hai tạ lục giác, rảnh Ba và Sáu. | **Hai tạ đơn và sàn** ở cả hai. | Full Body 3 buổi ở cả hai. | Đúng kỳ vọng. Nhãn mục tiêu chung không đổi điều kiện khả thi. |

Mặc định hiện tại khác kỳ vọng ở **45/50 hồ sơ**. Cách thử chỉ đếm số ngày sai 26/50. Mô phỏng đầu đạt 48/50 và giữ lại hai lỗi về tải ở bảng. Sau khi kiểm tải riêng từng mẫu, mô phỏng đạt **50/50**. Kết quả đo mức khớp với kỳ vọng sản phẩm. Hiệu quả và trải nghiệm sau buổi tập cần phép đo riêng.

### Đánh giá sau buổi tập thật

| Thời điểm | Tín hiệu đo và cách dùng |
| --- | --- |
| Khi xem bản nháp | Ghi nhận người dùng chọn, đổi, bỏ qua hay thiếu mẫu. Hỏi nguyên nhân theo lịch, phút, dụng cụ, bài hoặc mục tiêu. |
| Sau từng buổi đầu | So phút thực tế với phút dự kiến. Đếm hiệp đã ghi và hiệp bỏ. Hỏi nếu phải đổi bài, tạ không phù hợp hoặc thấy đau. |
| Sau hai tuần đầu | So tỷ lệ hoàn thành trên số buổi người dùng đã xác nhận. Tính cả buổi bỏ, đổi giờ và tập tự do. Xem riêng từng mẫu, dụng cụ và nhóm quay lại sau nghỉ. |
| Sau một giai đoạn tập ổn định | Với mục tiêu sức mạnh, so cùng bài, biến thể, đơn vị và mức gắng sức. Với tăng cơ, chọn phép đo riêng nhất quán nếu người dùng muốn theo dõi. Chưa xác minh ngưỡng thành công cho app. |

Ưu tiên kiểm tỷ lệ thực hiện và lý do bỏ buổi trước khi thử hiệu quả dài hạn. So lựa chọn mặc định bằng cách chạy đối chiếu trên cùng hồ sơ. Đối với thử nghiệm thực tế, chỉ đưa các phương án đã qua kiểm điều kiện. App đã lưu thời lượng buổi, trạng thái hiệp và mức gắng sức. Cần bổ sung lý do đổi bài hoặc bỏ buổi nếu muốn đánh giá chúng. [Dữ liệu hiệp, dòng 193–205](../../src/app/core/repositories/workout.repository.ts#L193-L205) · [Thời lượng, dòng 242–251](../../src/app/core/repositories/workout.repository.ts#L242-L251)

### Kế hoạch kiểm trước khi phát hành

1. Tách nạp thư viện khỏi kích hoạt mặc định. Giữ luồng đọc giáo án đang dùng và số liệu buổi cũ.
2. Đưa bốn mẫu qua cùng bộ lọc. Cho xác nhận mã hoặc lưu bản chỉnh theo cơ chế giáo án cá nhân.
3. Kiểm lại các cặp giả lập trên luồng thật. Kiểm Android ngoại tuyến từ hồ sơ mới đến khởi động buổi đầu.
4. Kiểm mở lại app, bỏ qua thiết lập, đổi giáo án và giữ buổi đang tập. Đối chiếu cả hồ sơ đã có bản cá nhân.

Nếu v1 hỗ trợ chỉnh mẫu trước khi chọn, cần đổi điều kiện lưu bản nháp. Hàm lưu bản cá nhân hiện yêu cầu mẫu nguồn đã hoạt động. Bản nháp đầu tiên cần lưu và kích hoạt trực tiếp sau xác nhận. [Điều kiện lưu, dòng 173–189](../../src/app/core/repositories/training-plan.repository.ts#L173-L189)

Phạm vi lượt nghiên cứu là mã cục bộ `8bf4e717`. Tôi đã kiểm `origin/main` ở `05753adb`. Các tệp chọn mẫu và luồng tạo buổi đầu giữ cùng hành vi giữa hai mốc. Repo có hai thay đổi cục bộ ở `AGENTS.md` và `CLAUDE.md` khi bắt đầu. Bộ kiểm repo qua 21 ca. Script nghiên cứu sẵn có qua 11 ca. Mô phỏng chạy riêng ngoài mã app. Phiên này chưa đo thời lượng buổi thật hoặc chạy luồng trên Android.

## Ba quyết định để Khanh chốt

1. **Tự chọn đến mức xem trước.** Khi một mẫu phù hợp, chọn sẵn một mã. Khi nhiều mẫu phù hợp, cho chọn. Chốt v1 chỉ chọn mẫu nguyên bản hay cho đổi ngày và rút gọn ngay trên bản xem trước.
2. **Hỏi đủ để kiểm mẫu.** Hỏi ngày, phút, dụng cụ và động tác cần tránh. Hỏi mục tiêu cụ thể và lịch tập gần đây khi chúng đổi kết quả. Chốt bước này ở cuối onboarding hay lần đầu mở Tập luyện, cùng phạm vi người trưởng thành.
3. **Giải thích bằng điều kiện kiểm được.** Với `plan_two_dumbbells_floor`, hiện câu dưới đây và nút **Xem giáo án khác**. Người dùng có 35 phút và thực hiện được bốn động tác. Mỗi buổi có tám hiệp.

> Mẫu Hai tạ đơn và sàn khớp lịch thứ Ba và thứ Sáu của bạn. Bạn có hai tạ đầu lục giác và sàn. Mỗi buổi dự kiến 28–30 phút.
