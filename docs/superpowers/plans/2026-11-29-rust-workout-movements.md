# Thêm và đổi bài trong buổi tập

Màn buổi tập và thư viện gọi `FitnessStore.addExerciseToActive` hoặc thay bài đang chọn. Khi chưa có buổi, store mở buổi tự do trước khi thêm bài. Khi hoàn tất, cùng màn chuyển sang đánh giá từng bài.

| Điểm vào của WorkoutRepository | Hợp đồng đối chiếu |
|---|---|
| addExerciseToSession | Chỉ nhận buổi đang tập. Nếu bài đã tồn tại, trả ID cũ và bỏ qua thứ tự mới. Nếu thêm mới, dùng UUID và thứ tự chỉ định hoặc lớn nhất cộng một. |
| replaceMovement | Kiểm buổi, nơi tập và bài trùng trước khi ghi. Nếu chưa có hiệp, cập nhật cùng hàng. Nếu đã có hiệp, giữ hàng cũ và thêm hàng mới sau cùng. |
| Đọc sau khi thêm hoặc đổi | Đọc chi tiết sau commit. Lỗi đọc vẫn giữ lần ghi. Giao dịch ngoài giữ nguyên kết nối và quyền hoàn tác. |
| recordCompletionNote | Màn đánh giá lưu lý do đã cắt khoảng trắng. Giới hạn 300 đơn vị UTF-16. Chỉ cập nhật bài thuộc buổi hoàn thành. |
| completionSummary | Khi có nơi tập và đủ điều kiện tăng tải, tìm mức tạ nặng hơn nhỏ nhất trong lịch sử cùng nơi. |
| confirmNextLoad | Màn đánh giá ghi mức tạ kế tiếp hoặc xóa mức đã chọn. Kiểm lại trạng thái buổi và các hiệp bên trong giao dịch. |

Phần đầu chuyển hai thao tác trong buổi đang tập. Phần đánh giá dùng bộ dữ liệu riêng cho tải tập, hiệp tính thời gian, ghi chú và mức tạ lịch sử.

Hai helper hiện tại của Day đọc chi tiết trước khi commit. Dùng chung phần kiểm và ghi hàng. Cổng Android trả ID trước, rồi repository đọc chi tiết bằng cùng tài khoản và thế hệ đăng nhập.

Nguồn đối chiếu là `WorkoutRepository` tại `9e08a46d`. Bộ thử chạy từng thao tác trên SQLite mới. Nó so kết quả trả về, tồn tại của hiệp cũ, dữ liệu kê đơn, thứ tự, guard, yêu cầu đồng bộ và phiên bản workspace.

## Kết quả trên máy phát triển

Rust khớp 31 ca thêm hoặc đổi bài và 41 ca đánh giá sau buổi. Mỗi ca đối chiếu kết quả và ba bảng SQLite. Các hàng sinh mới còn phải có UUID v4 hợp lệ.

| Trường hợp | Hành vi đã đo |
|---|---|
| Hai yêu cầu cùng thêm một bài | Cả hai nhận cùng ID. Một yêu cầu ghi hàng và gọi guard. |
| Đổi bài khi đã có hiệp | Hàng cũ giữ hiệp. Hàng mới nằm sau cùng. Số hiệp kế hoạch còn lại trừ cả hiệp đã bỏ qua. |
| Đổi tài khoản khi chờ hoặc đăng xuất lúc đọc | Cổng từ chối phiên cũ. Repository không gửi lại thao tác. |
| Ghi chú cho bài chưa hoàn tất hoặc ID thiếu | Cập nhật thành công với không hàng nào đổi. Guard và yêu cầu đồng bộ vẫn chạy mỗi bước một lần. |
| Ghi chú dài | 150 emoji hai đơn vị UTF-16 vừa giới hạn 300. Emoji thứ 151 làm lệnh bị từ chối. |
| Bỏ mức tạ đã chọn | Giá trị null xóa mức tạ nếu bài đủ điều kiện. Giá trị không hữu hạn từ biểu mẫu báo lỗi. |
| Xem tiến bộ | Chỉ thêm trường mức tạ nặng hơn nếu có nơi tập và bài đủ điều kiện. SQL chỉ tra lịch sử cùng nơi và cùng bài. |

32 ca Chrome kiểm cổng thật của repository với plugin giả. Hai bộ đối chiếu gọi WorkoutRepository tại commit gốc trên SQLite của máy phát triển. Migration và bộ điều hợp cơ sở dữ liệu lấy từ mã đang kiểm. APK của lát tạo buổi trước đó chỉ phục vụ đối chứng cho lát đó.

Phép rà độc lập tái hiện một khác biệt khi SQL chèn âm vô cực vào mục tiêu số lần lặp. JSON chuyển giá trị này thành null. Rust hiện giữ giá trị SQLite gốc để tính điều kiện tăng tải trong cùng lần đọc. Năm ca tổng hợp bao phủ mục tiêu, số hiệp, số lần lặp, thời lượng và tải. Phép thử không chứng minh giao diện có thể tạo các giá trị này.

Chạy `cargo test --locked --manifest-path crates/healthmate-capacitor/Cargo.toml --test workout_movement -- --nocapture` để đối chiếu cả hai bộ dữ liệu. Chạy `cargo test --locked -p healthmate-domain --test workout_review` để so hợp đồng số nguyên của Day với số thực trong SQLite. Từ bản xuất mã, đặt `WORKOUT_MOVEMENT_ORACLE_REPO` trỏ đến kho có commit gốc.

## Nghiệm thu Android 17

Hai lượt chạy trên `emulator-5732`, API 37, ở chế độ máy bay. APK đối chứng có SHA-256 `56ea79b533b03ffe470f80917b20345a97a065d325bd49fbf0b0d070539f03a2`. APK dùng Rust có SHA-256 `e6b73822a4b65c7aacb678d866ffb06f4dbbf512619bdb3ba6cf013dea51893b`. Cây nguồn lần lượt là `99eecb67f4d4fc168bdcf80670dac54f907ecb13` và `f6ffe6c09496a62df6a3e2b3e008cb9bb7815a72`.

Hai lần chọn cùng bài trong bộ tìm kiếm giữ một UUID và một hàng. Đổi bài trước khi có hiệp giữ ID, ghi quy tắc cho phòng tập và giữ ghi chú kế hoạch. Đổi lần nữa sau một hiệp bỏ qua tạo hàng mới và còn hai hiệp dự kiến. Hiệp cũ vẫn thuộc hàng đầu tiên.

Sau khi hoàn tất, lịch sử cùng nơi tập đưa ra 13 kg mỗi tay. Chọn 14 kg mỗi tay ghi 28 kg vào SQLite. Ghi lý do cho bài chưa đủ hiệp lưu đúng `Buổi thử 🎂` sau khi cắt khoảng trắng. Phép gọi bằng thế hệ đăng nhập cũ trả `workout_session_changed` và giữ nguyên phiên bản dữ liệu. Tài khoản khác giữ nguyên hồ sơ, buổi, bài và hiệp.

Phép đo ghi nhận đủ sáu lệnh ở plugin native qua giao diện. Bốn trong năm cặp ảnh giống từng pixel trên vùng ứng dụng 720 × 1180. Ảnh ngay sau lần đổi bài đầu tiên có một đoạn biểu mẫu lặp trong khung hình của APK `e6b73822`. Các giá trị SQLite khớp. [Báo cáo hai APK và năm cặp ảnh](/Users/khanhhuynh/.codex/visualizations/2026/11/28/01a220fb-eea4-7783-9fa4-e52500fb4c33/capacitor-leptos-mobile-services/standalone-calendar-workout-api37/workout-review-comparison.json)

Lượt riêng lặp đúng thao tác trên APK đối chứng và APK cuối `f2b727bcf8dc35268368adbf725a6574a07451e124a7b8fe7073572fc6674e0a`. Bộ kiểm chờ đến khi bảng chọn, bảng thay bài và hoạt ảnh Ionic đều đóng. Hai APK cùng có một biểu mẫu hiển thị và một ô nhập tạ. Vị trí và kích thước biểu mẫu khớp nhau.

Trong khoảng bốn giây, ba cặp ảnh màn hình Android khớp từng pixel trên vùng ứng dụng. Ba cặp ảnh lấy trực tiếp từ WebView cũng khớp từng pixel. Lượt này xác nhận giao diện ổn định trên APK cuối. Lượt đầu không xác định nguyên nhân của đoạn biểu mẫu lặp trên APK `e6b73822`. [Số phần tử DOM và so sánh sáu cặp ảnh](/Users/khanhhuynh/.codex/visualizations/2026/11/28/01a220fb-eea4-7783-9fa4-e52500fb4c33/capacitor-leptos-mobile-services/standalone-calendar-workout-api37/workout-review-stable-comparison.json)
