# Lịch nhắc khi chuyển giữa Leptos và Angular

Android có một danh sách thông báo cho cả ứng dụng. Hai màn dùng chung bốn mã nhắc bữa, tổng kết tuần và bảy mã nhắc tập.
Mốc đối chứng là `40a78411`. Mỗi phép thử bắt đầu với tài khoản thử mới.

| Luồng | Trước | Sau | Nguy cơ và phép kiểm |
|---|---|---|---|
| Mở ứng dụng, đổi ngày, quay lại từ nền | Runtime đọc quyền, hồ sơ và lịch tập rồi gọi bộ lập lịch Rust. | Giữ nguyên dữ liệu đầu vào và giờ địa phương. | Khởi động không được hiện hộp xin quyền. So 16 tổ hợp tùy chọn trong Chrome. |
| Từ tab Leptos sang Cài đặt còn dùng Angular | Mỗi host có hàng đợi riêng. Lệnh hủy đang chạy có thể kết thúc sau khi host mới đặt lịch. | Hai host dùng chung hàng đợi của tài liệu. | Ca đỏ giữ lệnh hủy của A, cho B đặt lịch rồi nhả A. B phải giữ đúng mã của B. |
| Bật nhắc trong Cài đặt | Chỉ nút bật xin quyền. Sau khi cấp quyền, thao tác tính lại lịch dùng kết quả vừa nhận. | Giữ cùng số lần xin quyền. | So kiểm tra quyền lúc mở với yêu cầu do người dùng bấm. |
| Nạp giáo án hoặc thay giáo án | FitnessStore tính lại lịch khi chủ hiện tại bật nhắc tập. | Panel Tập luyện gọi runtime của cùng tài khoản. | Kiểm việc nạp lại, ngày nghỉ, bài trống và mã ngày trong tuần. |
| Lưu hồ sơ khi một lượt đọc cũ chưa trả lời | ProfileStore công bố hàng mới theo tài khoản. | Runtime giữ hồ sơ vừa lưu cho bộ lập lịch. | Cho lượt đọc cũ kết thúc sau lần lưu, kiểm đúng hồ sơ và quyền khi đặt lịch tiếp. |
| Đăng xuất hoặc chuyển chủ trong lúc hủy lịch | Android dùng cùng các mã trên máy. | Kiểm lại phiên trước khi hủy và trước khi đặt. | Từ chối tác vụ cũ. Lỗi hủy phải trả về cho bên gọi và cho lượt sau tiếp tục. |

Lịch bữa và tuần dùng các mã từ 101 đến 104. Lịch tập dùng các mã từ 151 đến 157.
Thời gian, tên tiếng Việt, vòng lặp tuần và cách tính ngày giữ cùng hợp đồng với `reminderPlan`.

| Công việc | Bằng chứng cần có |
|---|---|
| Chia sẻ cổng tài khoản Android | Kiểm điểm vào lạnh, đăng nhập, cài mới và đọc hồ sơ trước và sau khi đổi thế hệ. |
| Nối hai host vào bộ lập lịch Rust | So `LocalNotifications`, `ReminderCoordinator`, `nativeSignedInPlatform` và `openSignedInRuntime` khi hủy lệnh đang chờ. |
| Nối màn Tập luyện | Mở ứng dụng Android, đổi màn và đối chiếu thông báo đã hẹn của đúng chủ. Kiểm reboot và mở khóa trước khi mở lại ứng dụng. |

## Đối chứng trên Android 17

Trên APK `ef43f758`, Tổng quan và Cài đặt dùng cùng tài liệu WebView trong phép thử.
Tắt “Bữa sáng” xóa cờ trong SQLite và xóa thông báo khỏi danh sách Android.
Bật lại đặt đúng một thông báo. ID 101 lặp lúc 07:30 theo giờ địa phương.

APK `02b99031` cũng vượt qua chuỗi thao tác này trên cùng máy Android 17. Lượt kiểm sau đó khởi động lại máy và mở khóa lần đầu bằng PIN thử.
Android phục hồi lịch trước khi bộ kiểm chỉnh đồng hồ đến gần giờ phát. Thông báo “Bữa sáng” xuất hiện sau hạn Android ghi nhận 2,004 giây.
Nhật ký khởi động không có lần mở MainActivity của ứng dụng. Android hẹn lần kế tiếp lúc 07:30 hôm sau.
[Bản ghi báo thức, lần phát và hai mã khởi động](</Users/khanhhuynh/.codex/visualizations/2026/11/28/01a220fb-eea4-7783-9fa4-e52500fb4c33/capacitor-leptos-mobile-services/standalone-fitness-shell-api37/final-reboot/result.json>).
