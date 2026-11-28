# Khởi tạo SQLite bằng Rust trên Android

Android mở tệp của tài khoản sau khi khôi phục phiên. Rust tạo schema, bật WAL và chuẩn bị theo dõi thay đổi. Kết nối Capacitor vẫn phục vụ các repository đang chuyển dần.

| Luồng | Trước | Sau | Điểm đối chiếu |
|---|---|---|---|
| Cài mới và đăng nhập | NativeDatabase dựng bảng qua migration TypeScript | Dùng cùng schema Rust trên database mới của đúng tài khoản | Phiên bản, cột, mặc định, khóa ngoại, trigger và số hàng ban đầu |
| Mở lại ứng dụng | Đọc SQLite đã có rồi tải hồ sơ | Lặp lại khởi tạo an toàn, giữ dữ liệu vừa ghi | Một hồ sơ, đúng tài khoản, giữ phiên bản đồng bộ |
| Đổi tài khoản khi đang mở | Đường dẫn gắn với tài khoản | Vault kiểm chủ và tên DB trước khi Rust mở tệp | Không tạo tệp cho chủ khác hoặc khi mất quyền |
| Dữ liệu mẫu và hiển thị | App tải hồ sơ trước rồi mới lên lịch nạp dữ liệu mẫu | Giữ thứ tự này và quyền ghi của repository đang dùng | Khởi tạo không tự tạo hồ sơ, buổi tập hay bữa ăn |

Điểm vào là `provideDatabaseService`, `NativeDatabase.initialize`, `ProfileStore.loadProfile` và `AccountSync.initialize`. Mỗi kết nối Capacitor phải bật khóa ngoại trên chính kết nối đó sau khi Rust chuẩn bị tệp. Lượt này chỉ xét cài mới và dữ liệu do bản hiện tại tạo.

| Công việc | Phép kiểm |
|---|---|
| Gọi điểm vào Rust với tệp chưa tồn tại | Kiểm schema và dữ liệu trống. Từ chối cặp owner và database không khớp |
| Mở lại tệp bằng cả hai đầu đọc | Kiểm dữ liệu hồ sơ, hàng chờ đồng bộ và khóa ngoại |
| Gắn vào khởi tạo ứng dụng | Chứng minh qua bridge của APK trên Android 17 và kiểm luồng đăng nhập → thiết lập → Tổng quan |

## Kết quả trên Android 17

APK ARM64 có SHA-256 `094e923367aa4baf3d759ae0fcd9fbf5e7a90b59d2645445b969e16232502ab1`. Màn hồ sơ của tài khoản thử hiển thị lại chiều cao 172 cm và cân nặng 64 kg.

Khi ứng dụng mở, WebView gọi `MealPlanSync.initializeDatabase` trước cả lệnh thăm dò. SQLite báo `user_version=13` và `integrity_check=ok`. Khi thử tên cơ sở dữ liệu của chủ khác, plugin trả `database_session_changed` và không tạo tệp.

Ca `new_databases_match_the_original_android_schema_and_sync_triggers` chạy trên hai cơ sở dữ liệu mới. Nó so bảng, cột, chỉ mục, khóa ngoại, tên trigger và hàng ban đầu. Ba thao tác thêm, sửa và xóa nguyên liệu tăng phiên bản đồng bộ đúng ba lần.

Cùng ca kiểm cũng đạt khi dùng mã Angular lấy trực tiếp từ commit `367cef88`. Bộ kiểm Chrome trên đúng các tệp chuẩn bị push đạt 1.121 ca.

## Tải lại WebView trong lúc đang ghi

Trên Android 17, APK `70da3ea149f12aa190177864909930547b1923b2fdb5663f8b278a83579a7bc9` gặp lỗi sau khi hoàn tất onboarding và tải lại trang. Trang mới không thể mở SQLite. Kết nối Capacitor của trang trước còn giữ một giao dịch ở chế độ journal DELETE. Một tiến trình SQLite khác cũng báo SQLITE_BUSY. Rust hết thời gian chờ sau 5.124 mili giây.

Trên cùng máy và tài khoản thử, lệnh ROLLBACK trên kết nối cũ giải phóng khóa. Rust mở lại schema 13 sau 10 mili giây. Hồ sơ đã lưu vẫn còn. Phép thử can thiệp này xác định nguyên nhân trước khi sửa.

| Điểm gọi | Hành vi khi khởi động lại |
|---|---|
| NativeDatabase.initialize | Trang mới kiểm tra giao dịch trên đúng kết nối của WebView trước khi gọi Rust. |
| NativeDatabase.withTransaction | Một service mở sau trong cùng trang giữ nguyên giao dịch do service đang chạy sở hữu. |
| WorkManager hoặc WebView thứ hai | Plugin giữ danh sách kết nối riêng cho từng Bridge. Lệnh ROLLBACK chỉ dùng kết nối do Bridge hiện tại cung cấp. |
| Lỗi khi hủy giao dịch | Khởi tạo dừng. Lần thử lại kiểm tra lại kết nối trước khi gọi Rust. |

Chạy `ng test --include=src/app/core/services/database/native-database.reopen.spec.ts --include=src/app/core/services/database/native-database.transaction.spec.ts --include=src/app/core/services/database/native-database.migration.spec.ts --watch=false --browsers=ChromeHeadless`. Trước khi sửa, hai trong bốn ca tái hiện lỗi. Sau khi sửa, cả bảy ca đạt.

Chạy `cargo test --locked --manifest-path crates/healthmate-capacitor/Cargo.toml --test bootstrap`. Cả ba ca đạt. Một ca dùng hai kết nối SQLite trên cùng tệp, xác nhận Rust giữ nguyên giao dịch của kết nối khác. Khi chủ giao dịch hủy thay đổi chưa xong, Rust mở lại và đọc đúng giá trị đã lưu.

Trên Android 17, bản sửa tự hoàn tác giao dịch của tài liệu WebView cũ. Dòng chưa commit biến mất. Hồ sơ đã lưu vẫn còn và Rust mở được schema 13. Một lần ghi sau đó tăng change_version từ 238 lên 239. SHA-256 của APK là `ff46a10eeb4b25a665f5f3a62aba91e9a1abc6bbdc2ad54b2e2bbb4ec8792c05`.
