# Ghi bữa ăn và đổi khẩu phần bằng Rust

Ba điểm vào của `PlannedDishRepository` là `markCompleted`, `unmarkCompleted` và `editServings`. `CalendarStore` gọi cả ba từ màn Lịch ăn. `PhotoMealRepository` đánh dấu bữa đã ăn trong cùng giao dịch tạo nguyên liệu và món.

| Luồng | Trước | Sau | Phép kiểm hồi quy |
|---|---|---|---|
| Đánh dấu đã ăn | Đọc công thức hiện tại, nhân theo khẩu phần, ghi đủ năm giá trị dinh dưỡng và giờ SQLite | Rust ghi cùng bộ giá trị trong một giao dịch | So với Angular trên hai tệp mới có cùng món và khẩu phần thập phân |
| Đánh dấu lại | Bữa đã ghi giữ nguyên thời gian và dinh dưỡng | Không gọi guard, không cập nhật hàng | Sửa công thức giữa hai lần đánh dấu |
| Bỏ đánh dấu | Xóa giờ và năm giá trị. Một lệnh UPDATE vẫn chạy khi hàng thiếu hoặc đã bỏ đánh dấu | Giữ số lần ghi, lên lịch và tác dụng của trigger | So đếm công việc, giá trị null và change_version |
| Đổi khẩu phần | Bữa dự kiến chỉ đổi số phần. Bữa đã ăn lấy dinh dưỡng mới theo công thức hiện tại | Giữ giờ ghi bữa và UUID | So cả hai nhánh sau khi sửa nguyên liệu |
| ID thiếu hoặc ghi lỗi | Báo lỗi nếu đánh dấu hay đổi phần cho bữa thiếu. SQLite hoàn tác nếu lệnh ghi lỗi | Giữ lỗi, dấu đồng bộ và trạng thái trước giao dịch | Ép trigger từ chối cập nhật |
| Xác nhận ảnh | Giao dịch do luồng ảnh mở phải thấy hàng món vừa thêm | Vẫn dùng kết nối của giao dịch ngoài | Rollback muộn phải xóa cả bữa và snapshot |

`healthmate_store::meals` đã có hàm ghi cho các đường gọi khác. Lát này giữ ngữ nghĩa riêng của repository tại điểm vào Android. Đặc biệt, bỏ đánh dấu một ID thiếu là thao tác hợp lệ. Sửa công thức không tự cập nhật bữa đã ăn.

| Công việc | Cách kiểm |
|---|---|
| Đối chiếu repository trước khi port | Dùng cùng đầu vào cho Angular và Rust, kiểm từng cột và số lần ghi |
| Gắn các lệnh vào đường chạy Android | Kiểm đúng tài khoản, thế hệ, giao dịch ngoài và lỗi nhận phản hồi |
| Nghiệm thu từ giao diện | Ghi bữa, sửa phần, bỏ đánh dấu và mở lại trên Android 17 |

## Đối chiếu với repository Angular

Chạy `MEAL_LOG_ORACLE_REVISION=367cef88 cargo test --locked --manifest-path crates/healthmate-capacitor/Cargo.toml --test meal_log`. Oracle nạp trực tiếp PlannedDishRepository từ commit này và dùng NativeDatabase trên một bản sao SQLite. Rust chạy trên bản sao còn lại. Bộ kiểm so từng cột, thời gian SQLite, số lần gọi guard, lịch sau commit và change_version.

Cả 17 tình huống khớp. Chúng gồm món thiếu, công thức trống, công thức thiếu, món đã ghi, đổi công thức, lỗi trigger và các biên khẩu phần. Ba ca độc lập kiểm tra quyền, hai lần ghi đồng thời và lỗi muộn trong giao dịch ngoài. Bốn ca Rust đạt với cả repository cũ và nhánh TypeScript đang giữ cho web.

Lệnh `cargo clippy --locked --manifest-path crates/healthmate-capacitor/Cargo.toml --test meal_log -- -D warnings` đạt. Lệnh đối chứng `cargo test --locked -p healthmate-store --test nutrition_journey` đạt ba ca, gồm đường ghi ảnh và đường đổi khẩu phần đã có.

## Nghiệm thu trên Android 17

Trên APK ARM64 `730c6b908b8d1d3de777c4ea73b6869494114f17f4d9caf14ec621f0f282171b`, màn Lịch ăn đổi khẩu phần dự kiến từ 1,5 lên 2,5. Nút Ghi đã ăn lưu 234,375 kcal cùng bốn giá trị macro và thời gian SQLite. Sau khi đổi công thức, hàng đã ghi vẫn giữ 234,375 kcal.

Màn Lịch ăn cho sửa khẩu phần lúc món còn dự kiến. Phép kiểm gọi trực tiếp MealPlanMeals để đổi khẩu phần của món đã ghi thành 3. Rust tính lại 450 kcal theo công thức mới và giữ nguyên thời gian đã ăn. Nút Bỏ đánh dấu xóa thời gian và cả năm giá trị dinh dưỡng. Mở lại màn Lịch ăn vẫn thấy món ở trạng thái dự kiến với ba khẩu phần.

APK sau sửa xác nhận giao dịch có SHA-256 `a5fe5a724e43bef683e834e5ac14fd9421fd85856796a76bee7021ed4b19bcfd`. Chạy lại toàn bộ luồng với tài khoản thử khác cho cùng kết quả. Khi sửa phần rồi ghi bữa, bridge gọi `binding, apply, binding, apply`. Mỗi thao tác nhận đúng chủ, đúng phiên và giá trị null từ giao dịch đã ghi. Hai ca kiểm riêng cho hàng chờ đồng bộ và xác nhận từ server cũng đạt trên APK này.
