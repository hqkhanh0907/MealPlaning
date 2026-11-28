# Cài đặt độc lập bằng Rust và Leptos

Mốc đối chứng là `367faac2`. Trang Cài đặt hiện dùng Leptos để dựng ba khu vực và bốn biểu mẫu. Angular vẫn mở route, quản lý phiên, điều phối lưu, gọi đồng bộ và lên lịch lại thông báo.

Đích Android gồm `/settings`, `/settings/body`, `/settings/goals`, `/settings/activity` và `/settings/name`. Cài đặt là trang đẩy lên từ tab hiện hành. Nút Back phải trở lại đúng tab, ngày và bản nháp trước đó.

## Nơi gọi và hành vi cần giữ

| Luồng | Trước | Sau | Có regression không |
|---|---|---|---|
| DatabaseProvider khởi tạo tài khoản | Chuẩn bị schema khi cần, đọc trạng thái đồng bộ. Nếu hồ sơ mới và có mạng, yêu cầu khôi phục trước khi đọc lại hồ sơ. | Dùng cùng cổng native và bộ điều phối Rust. | Lần khởi tạo không được tải lại WebView vì một revision đã biết. |
| Vòng đời đã đăng nhập và SettingsPage.ionViewWillEnter | Lấy trạng thái khi hiện lại màn. Thông báo từ revision mới có thể tải lại tài liệu. | Giữ cờ reload, trạng thái đang chạy và thứ tự công bố. | Trả lời chậm của phiên cũ không được tải lại tài liệu của chủ mới. |
| Đồng bộ, chọn bản máy chủ hoặc bản máy | AccountSync gộp lệnh đồng thời thành một Promise. Lỗi chuyển giao diện sang offline và giữ dữ liệu trên máy. | Dùng cùng owner, action, lần ghi và lựa chọn sử dụng bản máy chủ. | Bấm hai lần không gửi thêm một lệnh khi lệnh đầu còn chạy. |
| Hai thiết bị sửa cùng hiệp | Nút áp dụng cần đủ lựa chọn cho conflict đang hiển thị. Native nhận operationId, revision và lựa chọn từng trường. | Giữ đúng xung đột và các lựa chọn hiện hành. | Một quyết định của phiên hoặc revision cũ không được áp vào conflict mới. |
| Xem thiết bị và thu hồi | Chỉ hiện danh sách của tài khoản hiện tại. Mở xác nhận trước thu hồi. Tách lỗi offline, hết hạn và bị cấm. | Panel Rust dùng dữ liệu công khai từ plugin hiện hành. | Không đưa khóa hoặc token vào WASM. Giữ máy hiện tại khi thu hồi thiết bị khác. |
| Hồ sơ, cơ thể, mục tiêu và vận động | Renderer Rust giữ dữ liệu biểu mẫu. ProfileStore ghi xong mới đọc lại. Lưu thành công quay lại một lần. | Dùng cùng kho hồ sơ, UUID, giờ và quy tắc tính mục tiêu. | Giữ mục tiêu nhập tay, lịch sử cân nặng và lỗi lưu. Đổi tài khoản phải bỏ bản nháp. |
| Đổi họ tên | Gọi rename native theo owner và generation. Lỗi xác thực có nhãn khác lỗi kết nối. Thành công trở về Cài đặt. | Rust điều phối phản hồi trên cùng thế hệ và giữ lịch sử điều hướng. | Không lưu tên của người A vào hồ sơ người B. |
| Quyền và lịch nhắc | Vào trang chỉ kiểm quyền. Bật nhắc mới xin quyền. Khi từ chối, giữ công tắc cũ và hướng dẫn mở Cài đặt Android. | Giữ các ID thông báo, tùy chọn theo tài khoản và lịch tập trong giáo án. | Không xin quyền khi mở trang. Không hủy nhắc của phiên mới khi tác vụ cũ trả về. |
| Cấu hình Groq | Plugin hiển thị hộp nhập và lưu khóa. Hủy hộp nhập không báo đã lưu. Không đưa khóa vào WebView. | Rust quản lý phần hiển thị và trạng thái đang chạy. | Kết quả cũ phải bị bỏ qua nếu tài khoản thay đổi. |
| Đăng xuất | Chặn nhấn lặp, xóa phiên, xóa lịch rồi về màn đăng nhập. Lỗi xóa phiên giữ người dùng ở Cài đặt. | Cổng Android kiểm owner và generation trước khi xóa. | Không xóa dữ liệu thử đã commit hoặc lịch của chủ mới. |

## Triển khai

| Lát | Phép kiểm |
|---|---|
| Bộ điều phối đồng bộ dùng chung | So AccountSync ở `367faac2` với Rust qua trạng thái, lần gọi native, reload, yêu cầu lặp và phản hồi đến muộn. |
| Panel thiết bị và hành động tài khoản | Dùng hai chủ, hai thế hệ, cùng một tên hiển thị, lỗi HTTP và quyết định thu hồi bị hủy. |
| Trang chính và bốn editor | Dùng lại `mountSettings` và `mountSettingsEditor`. So DOM và SQL với host cũ. |
| Ghép route vào document đã đăng nhập | Kiểm đường mở trực tiếp, query và fragment, Back vật lý, quay về tab nguồn, khôi phục sau mất tiến trình. |
| APK | Cài mới cùng fixture trên Android 17. So ảnh và thử cả lịch thông báo sau reboot trước khi mở lại ứng dụng. |

Khóa Groq, dịch vụ AI và tài khoản mạng trong các phép thử dùng fixture tại máy. Plugin Android, SQLite và luồng UI chạy thật trên APK nghiệm thu.

## Bộ điều phối đồng bộ

Oracle gọi dịch vụ AccountSync từ Git tại `367faac2`. Nó so 18 trạng thái cùng các lệnh native, số lần tải lại và dữ liệu xung đột trả cho giao diện.

Trước khi chuyển, WASM thiếu điểm vào `openAccountSync`. Bản Rust đạt cả 18 ca, gồm đọc lần đầu, mất mạng, revision tăng, revision giảm, lựa chọn xung đột, gộp lệnh lặp và đổi chủ giữa lúc chờ.

Ba ca Chrome dùng AccountSync của ứng dụng và WASM thật. Đăng nhập lại cùng chủ nhưng đổi thế hệ xóa ngay nội dung trước đó. Đổi tên hiển thị giữ cùng Promise. Đóng host ngăn phản hồi muộn cập nhật hoặc tải lại trang.

Lệnh đối chiếu là `node crates/healthmate-leptos/tests/account-sync.oracle.cjs target/leptos-web`.

## Đồng bộ thủ công trên Android 17

Hai lần cài mới dùng cùng tài khoản thử và cùng dữ liệu. Bản đối chứng có SHA-256 bắt đầu bằng `f2b727bc`. Bản ứng viên có SHA-256 bắt đầu bằng `5494c707`.

Plugin thật trả trạng thái khi đọc đúng phiên. Bản ứng viên từ chối cả đọc trạng thái và đồng bộ khi yêu cầu mang thế hệ đăng nhập cũ.

Phép kiểm giao diện thay đường truyền để tạo một xung đột. Cả hai bản lần lượt hiển thị “Chưa đồng bộ”, “Đang đồng bộ”, thông báo xung đột và “Đã đồng bộ”.
Một lần nhấn gửi một yêu cầu. Chọn “Giữ bản trên máy này” gửi đúng một quyết định. Các dòng bữa ăn trong SQLite giữ nguyên.

Hai cặp ảnh xung đột và lưu thành công khớp từng pixel ở phần ứng dụng. Chênh lệch duy nhất nằm trên thanh trạng thái Android.
[Dữ liệu so sánh](</Users/khanhhuynh/.codex/visualizations/2026/11/28/01a220fb-eea4-7783-9fa4-e52500fb4c33/capacitor-leptos-mobile-services/settings-sync-api37/comparison.json>).
