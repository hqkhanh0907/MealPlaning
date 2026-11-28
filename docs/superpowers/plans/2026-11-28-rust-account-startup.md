# Mở màn Đăng nhập Android bằng Rust

| Điểm vào                      | Hành vi đang dùng                                                                                  | Phép kiểm                                                                      |
| ----------------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Mở Android khi chưa có phiên  | Guard đưa người dùng tới Đăng nhập. Không mở SQLite hoặc chạy seed.                                | Kiểm URL, form, các plugin đã gọi và dấu bootstrap Angular.                    |
| Mở một đường dẫn khi có phiên | Router hiện tại quyết định tab, onboarding hoặc Cài đặt.                                           | Giữ nguyên đường dẫn và query khi chuyển quyền sang Angular.                   |
| Lỗi module hoặc plugin cũ     | Build tham chiếu vẫn có trang Angular và đường khôi phục phiên.                                    | Làm lỗi tải WASM hoặc tắt khả năng xác thực native.                            |
| Gửi form, mất mạng và thử lại | Giữ kiểm tra Rust sẵn có, báo lỗi, đọc lại owner và generation sau xác thực.                       | So thông báo lỗi, tránh ghi hai lần và kiểm chuyển trang sau thành công.       |
| Giao diện, bàn phím và Back   | IonContent quản lý cuộn. Màn đăng nhập không đăng ký nút Back riêng.                               | So cấu trúc form, tên trợ năng, CSS và lịch sử trước và sau khi chuyển chế độ. |
| Splash và nhắc lịch           | Ẩn Splash sau khi form xuất hiện. Người đã đăng xuất cần hủy các ID nhắc của ứng dụng.             | Kiểm thứ tự, không yêu cầu quyền, không hủy nhắc của phiên mới.                |
| Kết quả camera trả muộn       | Sổ ảnh trên Android giữ ảnh cho đúng tài khoản. Dashboard đọc danh sách khi chủ tài khoản trở lại. | Màn đăng nhập không đọc, gửi, xóa hay nhận quyền sở hữu ảnh.                   |

Điểm vào production chọn Android trước khi nạp shell Angular. Các bản trình duyệt và bản đối chiếu giữ đường khởi động cũ. CSS dùng lại trang Đăng nhập đã nghiệm thu.

## Kết quả trên Android 17

APK đối chứng có SHA-256 `70da3ea149f12aa190177864909930547b1923b2fdb5663f8b278a83579a7bc9`. APK startup có SHA-256 `ff46a10eeb4b25a665f5f3a62aba91e9a1abc6bbdc2ad54b2e2bbb4ec8792c05`. Hai bản chạy lần lượt trên cùng emulator ARM64, API 37, trang bộ nhớ 16 KiB.

Khi chưa có phiên, APK startup mở form Rust, không bootstrap Angular và không gọi SQLite. WebView không tải hai tệp chứa Angular core và shell. Khi có phiên, WebView tải cả hai tệp.

Đường dẫn riêng của người chưa đăng nhập trở về `/account`. Nút Back thực giữ người dùng ở màn đăng nhập trên cả hai bản. Phiên hợp lệ giữ đường dẫn `/settings/body?keep=1` khi hồ sơ đã tồn tại.

Khi chưa đăng nhập, Rust lấy đúng 11 ID từ quy tắc nhắc lịch. Cầu nối không đọc, gửi hoặc xóa ảnh của bất kỳ tài khoản nào. Ảnh vẫn thuộc sổ lưu riêng trên Android.

Cả năm cặp ảnh trùng từng pixel trong vùng ứng dụng. Phép so dùng RGB ở tọa độ `[0,48,720,1232]`. SHA-256 bên dưới áp dụng cho cùng vùng trên cả hai bản.

| Trạng thái               | SHA-256 vùng ảnh                                                      |
| ------------------------ | --------------------------------------------------------------------- |
| Đăng nhập                | `c438cc6d398d733beddd82bb80ef7ea370e8628b96cf1dc6972252378633af82`    |
| Thiếu tên và mật khẩu    | `9a155a17bb3f738fca34ed9cd5a2b18effd313bcfe321c183a6c9eff545cbad776b` |
| Đăng ký                  | `2b843de627601c4e42f4bfe293127f282ca5a35e0b9646f4c9eff545cbad776b`    |
| Thiếu trường khi đăng ký | `dc562a81800e89a5ca8a06d5fc0b2e37aa827df22522ac09d40aa6e53bf45e6b`    |
| Mất mạng                 | `0b73337189a3545e0fddc8b90b8893b01b039e7ecf6ca29e3f5d346eb5c79649`    |

### Back khi yêu cầu đăng nhập chưa trả lời

Chrome tái hiện lỗi trên WASM của APK `ff46a10e`. Khi Back tới `/settings` rồi nhận HTTP 401, form báo đúng lỗi nhưng URL vẫn là `/settings`.

Bản sửa khôi phục URL ngay cả khi đang chờ phản hồi. Rust vẫn bỏ qua lệnh hủy lịch trong thời gian xác thực. Cùng phép thử trên Chrome cho URL `/account`, form còn dùng được và số lệnh hủy lịch giữ nguyên.

APK `a5fe5a724e43bef683e834e5ac14fd9421fd85856796a76bee7021ed4b19bcfd` đạt bước kiểm lại trên API 37. WebView Back tới `/settings`, còn Rust trả URL về `/account` khi form đang chờ. Phản hồi 401 cục bộ hiển thị lỗi. Bộ đếm hủy lịch không tăng.

### Phạm vi

Chrome kiểm đăng nhập thành công, thay đổi thế hệ phiên và phản hồi 401 bằng plugin mô phỏng. Android kiểm mất mạng thật và dùng phiên thử để mở đường đã xác thực.

Shell sau đăng nhập, trình duyệt và đường dự phòng vẫn dùng Angular. Bản Android chưa đăng nhập còn tải polyfill Zone.js. Bằng chứng đầy đủ nằm trong `capacitor-leptos-account-startup/comparison.json`.
