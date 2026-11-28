# Trang Cài đặt trên Android

Trang gốc là SettingsPage tại `367faac2`. LeptosSettingsPage kế thừa trang này. Hai host cùng gọi AccountSync, AccountSession, ProfileStore, GroqCredentials và ReminderCoordinator.

| Điểm gọi | Luồng gốc | Phép đối chiếu |
| --- | --- | --- |
| Nút bánh răng ở Tổng quan, Lịch ăn, Quản lý, Tập luyện | Đẩy /settings lên lịch sử của tab. Back phải trở về vị trí trước. | Mở trang trực tiếp và từ tab. Back đóng xác nhận thu hồi trước khi quay lại. |
| ionViewWillEnter | Lấy trạng thái đồng bộ và kiểm quyền thông báo. Danh sách thiết bị chờ người dùng mở. | Đếm riêng lần đọc trạng thái, kiểm quyền, xin quyền và đọc thiết bị. |
| AccountSync và WorkoutConflict | Đồng bộ ngay, chọn bản máy chủ hoặc bản máy. Xung đột tập luyện cần lựa chọn cho từng trường. | Giữ nguyên operationId, revision và các lựa chọn trong controller đồng bộ. Bỏ quyết định cho xung đột cũ. |
| DeviceSessionsPanel | Giữ danh sách khi tải lại. Chỉ phiên khác mới có nút Thu hồi. Hủy không gửi lệnh. | So nhãn, đuôi ID, lỗi offline, hết hạn, từ chối, số lệnh và trạng thái của người B. |
| Liên kết hồ sơ | Họ tên, cơ thể, mục tiêu, vận động mở đúng route. Mục tiêu và tuổi hiển thị theo hồ sơ và ngày hiện hành. | So DOM gốc qua đổi ngày, cập nhật tên cùng thế hệ và mục tiêu trống. |
| Năm công tắc nhắc | Phục hồi trạng thái cũ khi đang xin quyền. Bật mới xin quyền. Tắt giữ quyền hiện tại. | So thứ tự ghi tùy chọn, lên lịch và hiển thị hướng dẫn khi từ chối. |
| GroqCredentials | Hộp nhập khóa thuộc Android. Hủy không báo thành công. Hai nút không chạy đồng thời. | Truyền duy nhất trạng thái cấu hình. So thông báo sau hủy, thành công, lỗi và đổi chủ. |
| Đăng xuất | Chặn nhấn lặp. Xóa phiên thành công rồi mới dọn lịch và về /account. | Kiểm lỗi xóa phiên, phiên B đến muộn và nút Back vật lý. |

Controller Rust dùng lại ba vùng hiển thị hiện hành. Port cung cấp các tác dụng phía hệ điều hành và controller đồng bộ đang hoạt động trong document. Cờ route mặc định do shell quản lý. Nghiệm thu Android cần APK chứa đúng lần tích hợp này.

## Kết quả trước khi nối route

Bộ gốc chạy 26/26 ca. Hai ca mới lúc đầu thất bại vì WASM chưa có màn Cài đặt độc lập. Bộ mở rộng sau đó chạy đạt 36/36 trong Chrome Headless.

Phép so DOM dùng trực tiếp SettingsPage của Angular. Hai màn hiển thị cùng nhãn, mục tiêu, thiết bị, năm công tắc và tám trạng thái đồng bộ. Các thao tác hủy, thu hồi, cấp quyền, gỡ cấu hình và đăng xuất dùng các cổng thử tại máy.

Một phép thử nối màn Cài đặt với controller đồng bộ Rust thật trong cùng document. Hai lần nhấn chỉ tạo một lệnh. Lựa chọn giữ số lần tập mang đúng operationId và revision của xung đột đang hiển thị.

Phản hồi quyền cũ không ghi đè kết quả từ hộp xin quyền mới. Sau khi thay thế tài khoản hoặc thế hệ, màn cũ dọn danh sách và bỏ qua phản hồi muộn. Lệnh dọn sau đăng xuất đi qua cổng kiểm tra trạng thái đã đăng xuất của shell.

Bundle của panel có 56 module phụ thuộc. Không module nào nhập Angular hoặc Ionic Angular khi chạy. APK 61b1c300 sau đó hoàn tất phép so Android 17 với APK 02b99031. [Kết quả thiết bị](2026-11-29-rust-settings-retained.md)
