# Ràng buộc phiên cho thiết bị và khóa Groq trong Cài đặt

Mốc Android đối chứng là `05b3137c`. Vault lưu chủ và thế hệ đăng nhập. Cổng native kiểm cả hai trước khi dùng thông tin của phiên.

| Nơi gọi | Trước | Sau | Nguy cơ và phép kiểm |
|---|---|---|---|
| AccountSession liệt kê thiết bị | Gửi ownerId rồi kiểm lại tài khoản khi có phản hồi. | Gửi thêm thế hệ khi phiên có giá trị này. | Một lượt đăng nhập cũ không được đọc danh sách mới dù cùng chủ. |
| AccountSession thu hồi thiết bị | Gửi ownerId và ID thiết bị. | Kiểm thế hệ trong phiên dùng cho yêu cầu mạng. | Kiểm chọn nhầm thiết bị, hủy xác nhận và dùng lại thế hệ cũ. |
| GroqCredentials đọc trạng thái, nhập hoặc gỡ khóa | Kiểm chủ và revision của khóa ở vault. | Kiểm thêm thế hệ trước khi đọc, hiện hộp nhập hoặc xóa. | Nhập khóa đầu tiên phải hoạt động khi vault chưa có khóa. |
| Gửi yêu cầu AI | Cổng generate kiểm thế hệ và điều kiện có khóa. | Giữ thứ tự kiểm thế hệ trước điều kiện có khóa. | Kiểm cùng chủ vừa đăng nhập lại, có khóa và chưa có khóa. |

| Công việc | Kết quả |
|---|---|
| Giữ đường gọi thiếu generation | Java giữ cách xử lý theo chủ. Chrome kiểm hình dạng đối số cũ. |
| Gọi từ phiên native có generation | Phép thử Angular ban đầu gửi thiếu thế hệ. Sau khi sửa, cả 14 ca về AI và khóa đều đạt. |
| Đối chiếu trên máy ảo | Plugin thật từ chối thế hệ cũ cho list, revoke, status, configure và clear. |

Danh sách thiết bị và phản hồi thu hồi thành công dùng dữ liệu mô phỏng tại cầu nối. Lượt kiểm quyền phiên cũ gọi trực tiếp plugin đã cài.
[Bằng chứng Android 17](</Users/khanhhuynh/.codex/visualizations/2026/11/28/01a220fb-eea4-7783-9fa4-e52500fb4c33/capacitor-leptos-mobile-services/standalone-settings-routes-api37/Ket-qua.md>).
