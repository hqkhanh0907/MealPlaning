# Giáo án tập luyện độc lập

Mốc đối chiếu là `a34dd49b47155fed009bf853db052819faef74fb`. Màn Android hiện mở `/training/plans` trong Ionic. `LeptosWorkoutPlans` dùng Rust để vẽ lịch tuần. Angular vẫn đọc cơ sở dữ liệu và điều khiển các thao tác bên dưới.

## Điểm vào và hành vi sản phẩm

| Luồng | Nguồn đối chiếu | Hành vi cần giữ |
|---|---|---|
| Vào Giáo án | `WorkoutPlans.ionViewWillEnter`, `FitnessStore.initializeWorkspace`, `refresh` | Nạp bài mẫu, giáo án mẫu, tối đa 1.000 bài, giáo án đang dùng và trạng thái buổi tập. Gọi bộ nhắc sau khi nạp thành công. |
| Xem lịch tuần | `LeptosWorkoutPlans.dispatch`, `fitness/schedule.rs::week` | Xem ngày nghỉ và các bài của ngày tập. Giữ nhãn giây hoặc lần. Chỉ mở buổi có bài khi chưa có buổi đang tập. |
| Xem các giáo án | `manualOpen`, `TrainingPlanRepository.listPlans`, `PlanPreview.details` | “Tất cả giáo án” mở danh sách. Chỉ đọc chi tiết sau khi mở một giáo án. Hiện ngày tập, hướng dẫn bài và thứ tự từ SQLite. |
| Chọn trực tiếp | `FitnessStore.activatePlan`, `activatePlanById` | Chặn đổi trong buổi đang tập. Trong một giao dịch, kiểm đích rồi kích hoạt đích và tắt giáo án trước. Làm mới nhắc lịch và màn hình sau ghi. |
| Điền điều kiện | `WorkoutPlanFinder.load`, `preferences`, `recommendWorkout` | Đọc ngày sinh, nơi tập, dụng cụ, lịch đã lưu, thời lượng, động tác cần tránh và kinh nghiệm. Tách trả lời thiếu, cần chọn thủ công và đủ điều kiện. |
| Xem đề xuất | `WorkoutPlanFinder.preview`, `prepareComposed`, `refreshPreview` | Xem trước thành công lưu lần lượt dụng cụ, nơi mặc định và lịch tìm kiếm. Giữ ranh giới ba lần ghi. Kiểm lại điều kiện khi quay về. |
| Áp dụng đề xuất | `confirmOption`, `apply`, `WorkoutPlans.applied` | Kiểm rõ người dùng đã xác nhận tùy chọn. Giáo án đổi lịch hoặc rút gọn tạo bản cá nhân. Giáo án gốc có thể chọn trực tiếp. Kiểm lại ID đang dùng. |
| Bắt đầu buổi | `startGuidedDay`, `previewComposed`, `startComposed`, `startFree` | Dùng cùng dữ liệu nơi tập và bộ thay thế bài với Hôm nay. Buổi đã có giữ nguyên. Mở Session sau khi tạo và đọc lại thành công. |
| Sửa giáo án | `PlanEditor`, `savePersonalPlan`, `persistPersonalPlan` | Sửa tên, đổi ngày, thêm, thay hoặc bỏ bài. Số hiệp, khoảng lặp và thời gian nghỉ hiển thị khi chọn bài. Giáo án cá nhân giữ ID. |
| Soạn AI | `FitnessStore.generateAiCustomPlan`, `FitnessAi.generateTrainingPlan`, `training-plan.prompt.ts` | Cần mạng và người dùng đủ 18 tuổi. Hạn chế bài theo hồ sơ và dụng cụ. Giữ nguyên schema, prompt, đơn vị và lỗi. Chỉ dựng bản nháp. |
| Chấp nhận AI | `acceptAiPlan`, `dismissAiPlan`, `TrainingPlanRepository.createAiPlan` | Kiểm tuổi, buổi đang tập và điều kiện đã lưu cùng bản nháp. Giao dịch kiểm ID giáo án đang dùng. Lưu rồi mở Hôm nay. Bỏ nháp vô hiệu kết quả trễ. |
| Quay lại và đổi tài khoản | `WorkoutNavigation`, `WorkoutPlans.visit`, `ionViewWillLeave` | Trả về đúng nguồn. Giữ ưu tiên hộp thoại và bàn phím. Mọi yêu cầu trễ phải khớp chủ tài khoản và thế hệ phiên. |

## Mã Rust có sẵn

| Thành phần | Khả năng dùng lại | Phần cần so |
|---|---|---|
| `healthmate_store::fitness::plans` | Đọc danh sách, ngày, giáo án đang dùng, lịch tìm kiếm, sao chép giáo án cá nhân, tạo và chọn giáo án AI. | So khóa, thứ tự dòng, lỗi, đồng bộ, ranh giới commit và trường hợp ghi xong nhưng mất phản hồi. |
| `healthmate_domain::recommendation` | Đề xuất, điều kiện dụng cụ, giới hạn phút, ngày tập và kiểm bản nháp. | So đầu vào Angular theo tuổi, câu trả lời bỏ ngỏ, ngày lặp, thời lượng và dụng cụ đổi sau khi xem trước. |
| `fitness_home`, `workout_start`, `fitness_history` | Nạp tài khoản, bài mẫu, lịch hôm nay, tiến độ, nơi tập, hiệp gần nhất và tạo buổi. | Xác nhận cập nhật màn Hôm nay và luồng lưu đã tồn tại. |
| `groq-platform`, `healthmate-services` | Cổng HTTP có kiểm phiên và schema cho giáo án. | Đối chiếu prompt và phép lọc của `FitnessAi` trước khi dùng ở màn độc lập. Dùng provider thử cục bộ. |

## Phân giao và tiếp nhận

Các tệp mới thuộc `fitness_plans_startup/`, `plans-standalone/` và module `fitness_plans.rs` bên Capacitor. Shell, bảng lệnh Java, module chung và bộ nhắc giữ người phụ trách hiện tại. Bộ chọn bài dùng cùng danh mục với Thư viện.

| Đợt | Phép đối chiếu | Điều kiện trước khi bật |
|---|---|---|
| Danh sách và chọn | Chạy TrainingPlanRepository gốc và Rust trên SQLite cùng dữ liệu. So đọc lười, danh sách trống, tên trùng, thứ tự ngày và bài, đổi lịch và lỗi giao dịch. | Kết quả, hàng con, phiên bản workspace và việc xếp lịch đồng bộ trùng nhau. |
| Tìm kiếm và chỉnh sửa | So biểu mẫu và bộ điều khiển gốc. Thử bài tính giây, đổi chỗ hai ngày, bản mẫu, bản cá nhân, buổi đang tập và hết quyền. | Không bỏ bản xem trước hợp lệ hoặc ghi nháp vào tài khoản sau khi đăng xuất. |
| AI | Giả lập có và thiếu cấu hình, mạng, độ tuổi, phản hồi sai schema, bài lạ, trùng ngày và thay đổi nơi tập. | Bỏ nháp không tạo giáo án. Chấp nhận đúng một lần. Kết quả trễ giữ kín dữ liệu theo tài khoản. |
| Android | Mở từ Dashboard, Hôm nay và đường dẫn trực tiếp. So ảnh, tab, Back, sửa, hủy, bắt đầu buổi và mở Lịch sử. | Đối chiếu APK và SQLite trên Android 17 trước khi đổi cờ mặc định. |

Chưa bật màn Giáo án độc lập. Bằng chứng của Lịch sử và Hôm nay thuộc hai luồng đã kiểm riêng.

## Kết quả trên máy phát triển

Bộ so SQLite đạt **52/52 trường hợp** trên TrainingPlanRepository tại `a34dd49b` và đường vào native `workout_data::execute`. Cả ba phép kiểm Rust release của crate Capacitor đều đạt. Đổi giáo án lỗi thời dừng trước lệnh ghi. Lưu lại lịch tìm kiếm giống hệt vẫn gọi một lần kiểm quyền và lên lịch đồng bộ. Phiên bản workspace giữ nguyên trong trường hợp đó.

Chấp nhận giáo án AI có hai bước. Bước đầu ghi giáo án, kích hoạt và lên lịch đồng bộ. Bước sau đọc tóm tắt bằng ID vừa tạo. Một trigger thử làm tóm tắt biến mất sau commit. Cả hai phiên bản đều giữ giao dịch và báo đúng lỗi đọc.

Bộ so `FitnessAi` đạt **21/21 trường hợp** bằng provider cục bộ. Phép kiểm Rust release của crate domain đạt. Nó đối chiếu nguyên văn prompt, thứ tự bài, giới hạn 80 bài, dụng cụ, đơn vị, thời lượng, lỗi và nội dung bản nháp. Bản hiện tại giữ bộ kiểm schema của Groq. Cổng native đạt Clippy với `-D warnings`.

## Mất phản hồi trong lúc lưu

Mỗi lần người dùng xác nhận một thay đổi mới, màn Giáo án cấp UUID cho yêu cầu. Bản sao giáo án hoặc giáo án AI dùng UUID đó làm ID. Bản sửa giáo án cá nhân giữ ID hiện tại.

Giao dịch ghi biên nhận vào `app_config` của cùng tài khoản. Biên nhận chứa loại thao tác, ID giáo án và mã SHA-256 của nội dung yêu cầu. Khóa, ghi chú và nội dung đầy đủ của bản nháp không đi vào biên nhận. Biên nhận tồn tại cho đến khi xóa cơ sở dữ liệu của tài khoản. Lược đồ đồng bộ không xuất bảng này.

Nếu mất phản hồi, màn hình đọc biên nhận rồi kiểm giáo án hiện tại trước khi báo thành công. Nếu người dùng đã chọn giáo án khác, màn báo xung đột. Nếu biên nhận chưa tồn tại, lần xác nhận lại được phép gửi cùng UUID. Cùng UUID với nội dung khác làm lệnh ghi thất bại.

Hai luồng xử lý đồng thời gửi cùng UUID chỉ ghi một lần. Mở lại cơ sở dữ liệu vẫn đọc đúng biên nhận. Đổi nội dung hoặc giáo án nguồn dưới cùng UUID làm lệnh bị từ chối. Thử lại sau khi chọn giáo án khác giữ nguyên lựa chọn mới. Khi trigger chặn ghi biên nhận, giao dịch hoàn tác mọi hàng giáo án. Bản xuất đồng bộ không chứa bảng hoặc khóa biên nhận.

## Tệp nguồn và phép kiểm

Mỗi nhóm dưới đây ghi thư mục gốc và tên từng tệp của phần Giáo án. Shell dùng chung do người phụ trách shell nối.

| Thư mục | Tệp |
|---|---|
| `crates/healthmate-capacitor/src/` | `fitness_plans.rs`, `workout_data.rs`, `lib.rs` |
| `crates/healthmate-capacitor/tests/` | `fitness_plans.rs` |
| `crates/healthmate-store/src/fitness/` | `mod.rs`, `places.rs`, `plans.rs`, `plans/receipts.rs` |
| `crates/healthmate-domain/src/` | `lib.rs`, `training_plan_ai.rs` |
| `crates/healthmate-domain/tests/` | `training_plan_ai.rs` |
| `crates/healthmate-leptos/src/fitness_plans_startup/` | `mod.rs`, `controller.rs`, `mutations.rs`, `frame.rs`, `frame.html`, `ai_view.rs`, `editor.rs`, `editor_view.rs`, `finder.rs`, `finder_view.rs` |
| `crates/healthmate-leptos/src/` | `lib.rs`, `fitness_library_startup/frame.rs`, `account/startup/onboarding.rs` |
| `crates/healthmate-leptos/tests/` | `fitness-plans-startup.mjs`, `dashboard-startup.mjs` |
| `src/app/features/fitness/leptos/plans-standalone/` | `enabled.ts`, `panel.ts`, `types.ts`, `overlays.ts`, `ai.ts`, `plans.scss` |
| Cùng thư mục | `plans.parity.ts`, `editor.parity.ts`, `finder.parity.ts`, `mutations.parity.ts`, `plan-data.oracle.cjs`, `plan-ai.oracle.cjs`, `plan-provider.oracle.cjs`, `plans-routing.oracle.cjs`, `utf16.oracle.cjs` |
| `src/app/features/fitness/leptos/` | `document-route.ts`, `training-navigation.ts`, `training-panel.ts`, `fitness.routes.ts`, `retained-fitness.page.html`, `standalone/data.ts`, `library-standalone/types.ts` |
| `src/app/core/` | `leptos-text.ts`, `services/ai/calendar-menu-request.ts` |
| `src/` | `main.android.ts`, `global.scss` |
| `scripts/android-native/mealplan-sync/` | `MealPlanWorkoutPlugin.java` |

Để chạy lại hai bộ so sánh, dùng Rust 1.100.1 và một bản sao có commit đối chiếu. Khi chạy từ bản xuất mã rời, đặt `FITNESS_PLANS_ORACLE_REPO` tới thư mục Git có commit đó.

```sh
cargo test --release --locked --manifest-path crates/healthmate-capacitor/Cargo.toml --test fitness_plans -- --nocapture
cargo test --release --locked --manifest-path crates/healthmate-domain/Cargo.toml --test training_plan_ai -- --nocapture
```

TypeScript strict, ESLint và các ca định tuyến thuần đã đạt. Phép so Calendar bằng WASM có sẵn giữ nguyên chuỗi tiếng Việt, emoji và mã UTF-16 lẻ. Chưa nghiệm thu WASM mới, các luồng Chrome hoặc ảnh Android cho Giáo án. Cờ mặc định vẫn tắt.
