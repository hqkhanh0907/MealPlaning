# Vòng đời của màn hình sau đăng nhập

## Điểm gọi hiện tại

| Điểm vào | Tác động cần kiểm |
| --- | --- |
| DatabaseProvider sau kiểm hồ sơ và đồng bộ lần đầu | Hẹn nạp danh mục một lần sau 3000 ms. Việc nạp không chặn khởi động. |
| App sau lần render đầu | Xử lý trạng thái hiển thị rồi ẩn splash. Trên Android có tài khoản, đặt status bar, mở NetworkStore và dọn nhật ký AI. |
| Sự kiện visibilitychange và pageshow | Hủy timer ngày cũ. Khi hiển thị, đối chiếu nhắc lịch, làm mới mục tiêu theo ngày và hỏi trạng thái đồng bộ. |
| Timer ngày | Kiểm khi đến nửa đêm địa phương. Năm lần đầu giới hạn một giây, sau đó giới hạn một phút. |
| Timer đồng bộ | Cứ 5 giây, chỉ hỏi trạng thái khi document hiển thị. |
| NetworkStore | Đọc trạng thái hiện tại. Một listener Capacitor cập nhật tín hiệu khi kết nối thay đổi. |
| ReminderCoordinator | Kiểm chủ sở hữu, quyền, tùy chọn tập và chương trình tập. Quy tắc Rust chọn 11 ID hiện có. |
| Cleanup nhật ký AI | Xóa bản ghi cũ hơn 30 ngày, giữ các bản mới và cấu hình của tài khoản. |
| Startup tài khoản và onboarding độc lập | Đã có listener, seed, status và việc dọn khi kết thúc. Hai nhóm listener không được giữ cùng document sau bàn giao. |

## Ranh giới kiểm thử

Chụp thứ tự tác động khi mở, ẩn, hiện lại và qua nửa đêm. Đếm lần nạp danh mục, dọn nhật ký, lấy trạng thái và đăng ký listener. Đổi thế hệ tài khoản khi một tác vụ còn chờ. Hủy runtime rồi kiểm timer và listener cũ. So sánh với App hiện tại trước khi nối màn hình mới.

## Triển khai và kết quả

Trên Android, DatabaseProvider giao timer seed cho runtime ngay sau đồng bộ ban đầu. App giao các tác động khi render qua cùng runtime. Rust chọn thứ tự tác động và thời gian chờ. TypeScript gọi DOM, Capacitor và các dịch vụ ứng dụng đã có. Các đường web hoặc thiếu export WASM vẫn chạy bộ hẹn giờ cũ.

Mỗi document chỉ giữ một runtime theo tài khoản và thế hệ đăng nhập. Bàn giao trong cùng phiên giữ bộ đếm và timer. Handle cũ mất quyền dispose runtime mới. Khi đổi phiên, runtime hủy tác động còn chờ. Pagehide giữ runtime cho bfcache và giải phóng khi đóng hẳn document.

Trước khi sửa, hai lần start đồng thời tạo hai listener mạng. Nếu shell đóng trong khi plugin đang đăng ký, listener đến muộn vẫn cập nhật tín hiệu. Kiểm thử tái hiện hai lần đăng ký và không lần gỡ nào. Sau khi sửa, hai lần start dùng một promise và gỡ đúng một handle.

Hai kiểm thử Rust đạt với Rust 1.100.1. Chrome Headless chạy đạt 37 kiểm thử liên quan, gồm App, DatabaseProvider, WASM thực, NetworkStore và chính sách nhắc lịch. Các cổng OS dùng dữ liệu thử. Phép kiểm bao gồm hủy trước khi seed, bfcache, bước đồng hồ cục bộ, đổi phiên ngay trong tác động và bàn giao cùng document.

Lát này chuẩn bị vòng đời cho Dashboard độc lập. Lượt nghiệm thu bên dưới dùng host Angular. Việc gắn Dashboard trực tiếp trong bootstrap thuộc lát tiếp theo.

## Nghiệm thu host Angular trên Android 17

Hai APK cài sạch trên cùng máy ảo API 37, ARM64, trang nhớ 16 KiB. Cả hai dùng cùng tài khoản và dữ liệu giả. Máy ở chế độ máy bay.

Bản đối chứng có SHA-256 `5328684a86750efa8136775fdcef2918392a073cad2d961ecb06582ea428f49e`. Bản ứng viên từ tree `fecae03f2368ff8f821b1d631c4d6da227107ba4` có SHA-256 `9da86f285bc35e0aa3e74107846153d4380868e1e9af3de5a72dd3892d216256`.

Khi vào Cài đặt, mỗi bản nạp danh mục đúng một lần và đọc trạng thái mạng đúng một lần. Cả hai xóa bản ghi AI 32 ngày tuổi và giữ bản ghi 28 ngày tuổi. Trong 5,6 giây chạy nền, ứng dụng không hỏi trạng thái đồng bộ. Khi hiện lại, cả hai hỏi lại trạng thái.

Trên ứng viên, bộ đo WebView ghi một lần tạo runtime Rust và 11 lần gọi hàm xử lý sự kiện. Hai số tương ứng trên bản đối chứng đều bằng 0. Lần đo dùng host Angular hiện hành. Adapter khởi động Dashboard độc lập sẽ có phép nghiệm thu riêng.

Bằng chứng nằm trong thư mục visualization `capacitor-leptos-mobile-services/calendar-copy-runtime-groq-api37`, tại `baseline/calendar-runtime/lifecycle.json` và `candidate/calendar-runtime/lifecycle.json`.
