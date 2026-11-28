# Cài đặt sau khi Ionic đã mở một trang Angular

Mốc so sánh là `40a78411`. Sau khi chuyển sang form Quản lý, Angular Router và Ionic giữ ngăn xếp điều hướng. Khi người dùng mở Cài đặt từ đây, route phải dùng lại các store đã gắn vào document.

| Điểm vào | Hành vi cần giữ | Phép thử |
| --- | --- | --- |
| /settings và bốn route chỉnh sửa | Lưu trang nguồn trong lịch sử Ionic. Web hoặc Android chưa đủ khả năng tiếp tục dùng host gốc. | Chọn route dưới cả hai trạng thái cờ và khi thiếu generation. |
| SettingsPage.ionViewWillEnter | Lấy trạng thái đồng bộ và kiểm quyền thông báo khi quay lại. Giữ danh sách thiết bị trong cùng trang. | Mở, vào form rồi quay lại. Đếm yêu cầu và so nội dung đang hiển thị. |
| Họ tên | AccountSession cập nhật tên đã xác nhận. Lưu thành công mở /settings. | Kiểm họ tên trên trang chủ và lỗi khi phiên đã đổi. |
| Cơ thể, mục tiêu, vận động | ProfileStore ghi rồi đọc lại hàng đã lưu. Điều hướng Back một lần. | Đối chiếu dữ liệu và route khi lưu xong. Thử Back trong lúc giao dịch đang chờ. |
| Đồng bộ và xung đột | Các nút gọi AccountSync hiện hữu. Không mở thêm controller hoặc tạo lượt sync lúc bootstrap. | So thao tác, operationId, revision và số lệnh. |
| Thiết bị, Groq và thông báo | Giữ xác nhận thu hồi, hủy hộp nhập khóa, thứ tự xin quyền và ghi tùy chọn. | Đổi thế hệ giữa lúc chờ. Xác nhận đúng chủ trước mọi tác động tiếp theo. |
| Đăng xuất | AccountSession xóa phiên. Chỉ dọn lịch và quay về /account nếu tài khoản vẫn trống. | Chèn lần đăng nhập mới giữa xóa phiên và trả lời. |

Các phép thử route dùng Router thật, hai panel Rust và dữ liệu tổng hợp. Hai APK đối chiếu chạy trên cùng bản Android 17.

## Ranh giới giữa lưu tùy chọn và đóng trang

Trên WASM ban đầu, phép thử giữ phản hồi ghi rồi đóng trang. Một lần ghi thành công dẫn tới 0 lần cập nhật lịch. Khi quay lại trang cũ trước lúc hộp quyền trả lời, phiên bản đó còn bắt đầu ghi cho lượt trước.

Màn Cài đặt mới tách lượt mở trang khỏi phiên tài khoản. Câu trả lời quyền thuộc đúng lượt hỏi. Sau một lần ghi đã xác nhận, bộ lập lịch kiểm lại chủ, generation và trạng thái thu hồi trước khi chạm lịch của Android.

Bộ thử của các cổng Ionic giữ nguyên chủ và generation, rồi đánh dấu native đã thu hồi phiên. Trước khi sửa, thao tác vẫn cập nhật lịch và ghi tùy chọn tập. Sau khi sửa, cả hai số đếm đều bằng 0.

## Kết quả trên trình duyệt

Chrome chạy đạt 18/18 ca retained. Cùng chạy với màn Cài đặt, bộ thử đạt 33/33 ca trên WASM có SHA-256 `59f8669d5fddddfad4249768dc07b79f1414470ebe3d3607d8f23475e606c5e9`.

Hai phiên bản đều đi từ đúng form nguyên liệu qua Cài đặt và Cơ thể. SQLite giữ chiều cao 179 cm, cân nặng 61,5 kg và mục tiêu Protein nhập tay 100 g. Sau khi Ionic báo `stackDidChange`, nút Back đưa người dùng về đúng nguyên liệu ban đầu.

Khi quay lại trước lúc lưu xong, nút Lưu tiếp tục khóa. Sau commit, form hiện chiều cao mới, mở khóa và giữ đúng route. Nếu người dùng tạm sang trang khác trước khi bấm Lưu, lần quay lại giữ bản nháp.

Năm ca trên WASM xác nhận một lần ghi dẫn tới một lần cập nhật lịch cho đúng phiên. Đổi chủ hoặc generation chặn lịch cũ. Câu trả lời quyền đến sau khi rời trang hoặc sau một vòng đi và về không bắt đầu ghi.

Phép thử loader dùng các bản WASM thật. Android với generation hiện hành chọn panel mới. Web, Android thiếu generation và WASM chưa có thao tác suspend chọn lại host gốc.


## Đối chiếu APK Android 17

Máy thử `emulator-5738` chạy API 37, ARM64 và trang bộ nhớ 16 KiB. Gói đối chứng `02b99031` và gói thử `61b1c300` dùng hai tài khoản tổng hợp khi cài mới.

Nút Back khôi phục đúng query và fragment của Lịch ăn. Sau khi đi từ form Quản lý sang Cài đặt, hai host đều hiển thị chiều cao 181,5 cm đã ghi trong SQLite. Phép thử giữ phản hồi native trong WebView rồi nhấn Back trước khi trả phản hồi. Tài khoản B giữ nguyên hồ sơ.

Chín trạng thái có 18 cặp ảnh, gồm ảnh vùng ứng dụng và ảnh WebView. Số pixel RGB khác nhau bằng 0 cho cả 18 cặp. Plugin thật từ chối generation cũ. Kết quả danh sách và thu hồi thiết bị đến từ fixture tại máy.

Khi phản hồi ghi trả sau chuyển giao từ Rust sang Ionic, Android lên lịch bữa trưa đúng một lần. Tắt công tắc hủy lịch bữa trưa và giữ lịch bữa sáng. Reboot thật chỉ khôi phục lịch bữa sáng sau lần mở khóa đầu tiên. Android đăng thông báo trước khi Activity mở lại. Đăng xuất xóa toàn bộ lịch do ứng dụng quản lý.

[Bằng chứng, hai APK và trình tái hiện](/Users/khanhhuynh/.codex/visualizations/2026/11/28/01a220fb-eea4-7783-9fa4-e52500fb4c33/capacitor-leptos-mobile-services/standalone-settings-routes-api37/Ket-qua.md)
