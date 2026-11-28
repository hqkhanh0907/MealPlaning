# Chuyển từ Tổng quan sang đúng bữa trong Lịch ăn

Tổng quan có ba điểm gọi. Nút thêm bữa mở bộ chọn theo ngày. Liên kết bữa dự kiến đưa focus tới đúng món. Ghi tay từ ảnh dùng ngày chụp và chỉ hủy bản nháp sau khi mở Lịch ăn thành công.

| Luồng | Trước | Sau | Phép kiểm hồi quy |
|---|---|---|---|
| Thêm bữa hoặc ghi tay | CalendarStore giữ ngày đến lúc vào tab | Rust giữ yêu cầu trong document. Lịch ăn lấy đúng ngày một lần | Đổi qua lại giữa hai tab, hủy điều hướng và thử lại |
| Mở món dự kiến | Hai trang chia sẻ object có ngày, loại bữa và ID | Angular chuyển mã yêu cầu trong trạng thái điều hướng. Rust trả dữ liệu cho đúng phiên | Kiểm đúng nút nhận focus sau khi tải hàng SQLite |
| Hai điều hướng liên tiếp | Nếu lần trước thất bại, chỉ xóa yêu cầu đang chờ của lần đó | Mỗi thao tác có mã riêng. Hủy lần cũ không xóa lần mới | Hai thao tác cùng ngày kết thúc ngược thứ tự |
| Đổi phiên hoặc quay Back | Store tồn tại trong document | Lần nhận kiểm cả chủ lẫn generation. Mã cũ không mở lại bộ chọn | Hai tài khoản và hai lần đăng nhập cùng tài khoản |
| Mở lại app và liên kết thường | Không có yêu cầu nếu mở tab bình thường | Dữ liệu nằm trong bộ nhớ WASM của document. URL chỉ chứa đường dẫn màn hình | Mở lại, tải mới, click có phím bổ trợ và mở tab trực tiếp |

Điểm nhận chung là `CalendarPage.ionViewWillEnter`. Trang Leptos dùng cùng kết quả để chờ dữ liệu rồi đặt focus. Bản web và trường hợp thiếu bundle Rust tiếp tục dùng các signal cũ.

| Việc thực hiện | Cách kiểm |
|---|---|
| Chuyển quyền giữ yêu cầu vào Rust | Kiểm mã, phiên, lấy một lần và hủy sau khi có yêu cầu mới |
| Gắn vào thao tác thực tế | Bấm nút trên Tổng quan rồi vào Calendar. So ngày, trạng thái bộ chọn và món nhận focus |

Chrome đã chạy đủ 14 ca với Router, SQLite và WASM thật. Bốn ca đổi phiên ban đầu cho thấy nút của món cũ vẫn nhận focus sau khi dữ liệu về. Bản sửa kiểm lại phiên lúc dữ liệu về và ngay trong khung hình đặt focus.

Trên Android 17, cả hai APK đặt focus vào đúng món bữa trưa và mở đúng bộ chọn khi bấm Thêm món. Tải lại màn không lặp thao tác. Bản Rust ghi hai yêu cầu và tiêu thụ đúng hai lần. Hai ảnh sau chuyển cảnh khớp từng pixel trong vùng ứng dụng. [Kết quả trên thiết bị](/Users/khanhhuynh/.codex/visualizations/2026/11/28/01a220fb-eea4-7783-9fa4-e52500fb4c33/capacitor-leptos-mobile-services/document-navigation-frame-photo-api37/navigation-comparison.json)
