# Tạo ngày và thêm món dự kiến bằng Rust

Màn Lịch ăn gọi CalendarStore.addDishToMeal từ bảng chọn món. Dashboard có thể mở bảng chọn qua Calendar. CalendarStore.addDish cũng nhận trực tiếp ID ô bữa ăn. Sau khi lưu, store làm mới dữ liệu hiển thị.

| Điểm gọi | Hành vi trước và sau | Phép kiểm |
|---|---|---|
| DayPlanRepository.getOrCreateForDate | Ngày mới có mục tiêu calo và protein bằng 0. Bốn ô bữa ăn có vị trí từ 0 đến 3. Ngày đã có giữ nguyên dữ liệu. | So từng cột, UUID, thời gian, thứ tự và toàn bộ ô. Ngày cũ thiếu ô vẫn thiếu ô. |
| CalendarStore.hydrateDayPlan | Tìm ngày, chỉ tạo khi cần, rồi đọc lại. Các lượt đồng thời trong cùng repository chia sẻ một promise. | Mở ngày mới hai lần và chạy đồng thời trên hai kết nối. |
| PlannedDishRepository.addToSlot | Chèn món ở thứ tự lớn nhất trong ô cộng một. Khẩu phần do ràng buộc SQLite kiểm. | Số lẻ, hai biên, khoảng trống thứ tự, thiếu ô, thiếu món và lỗi trigger. |
| PlannedDishRepository.addToDateMealType | Tạo ngày xong mới tìm ô và thêm món. Nếu món không hợp lệ, ngày vừa tạo vẫn tồn tại. | So hai giao dịch, guard trước ghi, lịch sau commit và số hàng khi bước hai lỗi. |
| Gợi ý AI, kế hoạch ngày và ghi ảnh | replaceDatePlan và PhotoMealRepository.save đang mở giao dịch ngoài. Các thao tác con phải thấy dữ liệu chưa commit của cùng kết nối. | Ép lỗi cuối giao dịch. Không còn ngày, ô hoặc bữa vừa tạo. |
| Sao chép món, ngày và tuần | copyToDate dùng hàm tìm ô theo ngày. copyDay dùng getOrCreateForDate bên trong giao dịch sao chép. | Giữ nguyên món nguồn, thứ tự đích và ranh giới giao dịch đang mở. |

Các lệnh của plugin MealPlanMeals là `getOrCreateDay`, `addToSlot` và `addToDayMeal`. Lệnh cuối nhận ID ngày đã tạo. Các lệnh trả hàng SQLite và cờ thay đổi. Đường ghi có giao dịch ngoài tiếp tục dùng kết nối của bên gọi.

| Công việc | Điều kiện đạt |
|---|---|
| Đối chiếu cùng dữ liệu | Chạy DayPlanRepository và PlannedDishRepository của commit `367cef88` trên bản sao SQLite, so đầu ra với Rust. |
| Kiểm bảo toàn dữ liệu | So các hàng trả về, khóa ngoại, thời gian SQLite, change_version và số lần đặt lịch. |
| Kiểm giao dịch | Chứng minh hai lần chèn vào cùng ô nhận thứ tự khác nhau, và lỗi muộn hủy toàn bộ giao dịch ngoài. |

## Kết quả đối chiếu

Chạy `MEAL_PLAN_ORACLE_REVISION=367cef88 cargo test --locked --manifest-path crates/healthmate-capacitor/Cargo.toml --test meal_plan`. Hai repository Angular và Rust cho cùng kết quả trong 20 tình huống. Oracle kiểm đủ cột, liên kết, thứ tự, thời gian SQLite, số lần đặt lịch và change_version. Oracle kiểm định dạng UUID v4 trước khi ghép các ID do mỗi bên tự tạo.

Hai lần thêm đồng thời vào cùng ô tạo hai hàng với thứ tự khác nhau. Hai lần tạo cùng ngày chỉ tạo bốn ô. Lỗi sau khi thêm món trong giao dịch ngoài hủy cả ngày và món.

Phép thử trên hai kết nối WAL phát hiện một khác biệt. Khi kết nối khác đang ghi, Angular vẫn đọc được giá trị đã commit của ngày cũ. Bản Rust đầu đòi khóa ghi và gặp SQLITE_BUSY. Bản sau đọc trước qua kết nối chỉ đọc. Nếu thiếu ngày, Rust mở giao dịch ghi và kiểm tra lại.

Bốn ca Rust đạt trên commit đối chứng và nhánh web hiện tại. Clippy đạt với `-D warnings`. Chạy thêm bộ Chrome cho DayPlanRepository, PlannedDishRepository, PhotoMealRepository và CalendarStore đạt 80/80 ca. Chúng bao gồm lưu ảnh, rollback, thay kế hoạch AI và sao chép ngày.

## Nghiệm thu qua Lịch ăn trên Android 17

Máy ảo ARM64 API 37 chạy ngoại tuyến. Mỗi APK bắt đầu sau khi xóa dữ liệu ứng dụng, gỡ gói cũ và cài mới. APK đối chứng có SHA-256 `a5fe5a724e43bef683e834e5ac14fd9421fd85856796a76bee7021ed4b19bcfd`. APK cuối có SHA-256 `a732ca441b19d9996126e7e755684acb3565e76ca15eb88ea0e2936da0b3f6b8`.

Từ chế độ tuần, chọn một ngày trống tạo đúng bốn ô. Chọn cùng món hai lần tạo hai UUID khác nhau với khẩu phần 1 và 1,5. Thứ tự trong bữa sáng là 0 và 1. Ngày, ID của bốn ô và hàng đầu tiên giữ nguyên.

Để tái hiện món không còn tồn tại, bộ kiểm mở bảng chọn rồi xóa món thử và ngày trống trước khi nhấn thêm. Cả hai APK giữ ngày mới cùng bốn ô khi lệnh chèn món báo lỗi. Không có bữa nào trong ngày đó. Khi đổi tài khoản, bộ đọc Rust xác nhận đúng chủ mới và trả danh sách trống cho hai ngày thử.

Manifest nguồn, kết quả SQLite và ảnh của ba bản nằm trong [hồ sơ Android 17](</Users/khanhhuynh/.codex/visualizations/2026/11/28/01a220fb-eea4-7783-9fa4-e52500fb4c33/capacitor-leptos-mobile-services/planned-meals-onboarding-api37>).
