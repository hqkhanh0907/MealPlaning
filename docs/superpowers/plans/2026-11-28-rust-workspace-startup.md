# Khởi tạo bảng đồng bộ một lần trên Android

Khi tài khoản mở SQLite, `NativeDatabase.initialize` gọi Rust trước khi ứng dụng đọc hồ sơ. Rust tạo bảng `sync_workspace`, cài trigger và xử lý dấu chuyển đổi. Sau đó `AccountSync.initialize` vẫn yêu cầu TypeScript tạo lại các đối tượng này.

| Luồng | Trước | Sau | Ca kiểm hồi quy |
|---|---|---|---|
| Android khởi động với plugin Rust | Hai bộ mã chuẩn bị cùng bảng và trigger | Dùng kết quả Rust sau khi đã mở kết nối Capacitor và bật khóa ngoại | Không gửi thêm lô DDL từ WebView. Ghi dữ liệu vẫn tăng phiên bản đồng bộ |
| Thiếu plugin hoặc cơ sở dữ liệu chưa khởi tạo | TypeScript cài bảng và trigger | Giữ nguyên đường TypeScript khi chưa có xác nhận từ Rust | Kiểm đúng một lô DDL và việc tải trạng thái sau đó |
| Đổi tài khoản trong lúc chuẩn bị | Kiểm lại chủ trước khi đồng bộ | Giữ kiểm tra chủ và thứ tự lấy trạng thái | Đăng xuất trong lúc cài trigger không kích hoạt đồng bộ |
| Gọi trực tiếp `prepareWorkspace` từ các bộ kiểm repository | Tạo đối tượng hoặc áp dụng dấu chuyển đổi đang chờ | Giữ hành vi cho các nơi gọi trực tiếp | Chạy lại bộ kiểm migration, thiết bị tập và repository |

Điểm vào sản phẩm là `provideDatabaseService`. Bản web không yêu cầu đăng nhập thiết bị. Các bộ kiểm `migration-runner`, `exercise-place.repository` và `fitness.repositories` còn dùng trực tiếp `prepareWorkspace`.

| Công việc | Cách kiểm |
|---|---|
| Phân biệt khởi tạo Rust và đường dự phòng | Chạy cả hai trạng thái qua `AccountSync.initialize` |
| Đối chiếu kết quả dữ liệu | So schema và thao tác thêm, sửa, xóa trên cơ sở dữ liệu mới với Angular ở mốc `367cef88` |
| Kiểm điểm vào Android | Quan sát lời gọi Rust, số lệnh DDL qua WebView và việc tăng phiên bản đồng bộ trên cùng APK |

## Kết quả trên Android 17

Sau khi Rust mở SQLite, APK đối chứng gửi thêm 58 câu SQL từ WebView. Lô này gồm 55 lệnh DDL và ba lệnh DML. APK có bản sửa bỏ lô đó. Cả hai APK đều trả schema 13.

Một lần ghi trên bản đối chứng tăng change_version từ 235 lên 236. Bản sửa tăng từ 237 lên 238. Sau thử nghiệm tải lại giữa giao dịch, một lần ghi tiếp theo tăng từ 238 lên 239. [Bằng chứng Android](/Users/khanhhuynh/.codex/visualizations/2026/11/28/01a220fb-eea4-7783-9fa4-e52500fb4c33/capacitor-leptos-account-startup/comparison.json)
