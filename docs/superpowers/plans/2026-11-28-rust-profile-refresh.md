# Làm mới mục tiêu hồ sơ theo ngày địa phương

## Điểm gọi và hợp đồng

| Đường vào | Hành vi cần giữ |
| --- | --- |
| DatabaseProvider khởi động | Đọc hồ sơ trước đồng bộ. Nếu ban đầu thiếu hồ sơ, đọc lại sau đồng bộ. |
| App.watchLocalDay | Khi ngày địa phương đổi, làm mới hồ sơ đã nạp. Lịch kiểm lại khi ứng dụng trở về foreground. |
| Onboarding Angular và Leptos | Lưu hồ sơ trước khi xuất kết quả. Nếu bản ghi đã tồn tại, dùng bản ghi đã lưu. |
| DashboardStore.refresh | Đọc snapshot cho Tổng quan. Store lắng nghe thay đổi ngày và profile signal. |
| Settings Angular và Leptos | Lưu số đo, hoạt động, mục tiêu hoặc nhắc lịch qua cùng hàng đợi ProfileStore. |
| Web | Tính bằng updateMeasurementTargets để đối chiếu hành vi SQLite cũ. |

## Biên dữ liệu

Lệnh refreshTargets nhận ngày từ các trường địa phương của Date. Vault xác định chủ sở hữu và cơ sở dữ liệu. Rust đọc hồ sơ trước khi xin khóa ghi. Khi cần ghi, Rust đọc lại trong giao dịch IMMEDIATE rồi tính từ bản mới nhất. Rust dùng cùng hàm domain và phép cập nhật hồ sơ hiện hành.

Giữ từng chế độ nhập tay, cả số thập phân và số 0. Giữ nguyên lịch ăn đã chụp và lịch sử cân nặng. Một thay đổi sẽ đặt guard trước SQL và đánh thức đồng bộ sau commit. Ngày thường, hồ sơ trống và hồ sơ thiếu ngày sinh không tạo lần ghi.

## Phép đối chiếu

So sánh ngày trước sinh nhật, sinh nhật, ngày thường và mục tiêu nhập tay. Giữ một transaction của SQLite khác để kiểm lần đọc không đổi trong WAL. Cho hai lần refresh cùng chạy rồi kiểm số lần ghi. Xen lần đổi chủ hoặc thế hệ đăng nhập giữa những công việc chờ để kiểm quyền ghi và xuất kết quả.

## Kết quả kiểm tra

Hai kiểm thử Rust và hai kiểm thử Angular thất bại trước khi nối lệnh mới. Sau khi nối, tám kiểm thử tích hợp Rust và một kiểm thử riêng cho ngày sinh trống đều đạt. Phép đối chiếu chạy 27 lệnh trên hai SQLite độc lập, dùng ProfileStore từ commit `1256c720`. Các kết quả khớp về dữ liệu, thông báo lỗi, lịch sử cân nặng và phiên bản chờ đồng bộ.

Khi một kết nối giữ khóa ghi WAL, lần làm mới không đổi vẫn đọc xong. Bốn lần gọi đồng thời trong sinh nhật tạo một thay đổi và gọi guard một lần. Trường hợp guard từ chối giữ nguyên hồ sơ.

Chrome Headless chạy đạt 58 kiểm thử ở store, repository, bridge và các nơi gọi liên quan. Sau lần đổi thế hệ đăng nhập, store xóa hồ sơ trong bộ nhớ và từ chối công việc đang chờ của phiên cũ.

Chạy lại phép đối chiếu bằng `PROFILE_TARGET_ORACLE_REVISION=1256c720 cargo +1.100.1 test --locked --manifest-path crates/healthmate-capacitor/Cargo.toml --test profile_data -- --include-ignored`.


## Nghiệm thu trên Android 17

Hai APK cài sạch lần lượt trên cùng máy ảo ARM64, API 37, trang nhớ 16 KiB. Máy ở chế độ máy bay, múi giờ Asia/Ho_Chi_Minh. Mỗi APK dùng hai tài khoản giả với hai tệp SQLite riêng.

Bản đối chứng từ commit `1256c720` có SHA-256 `6c08bcefc47a55f024b317b76a3eccf15cbd5492a5c50fec12b2c2792a12c2bd`. Bản Rust từ tree `23792bb348defc32fd4564edc2a736e49eb04e53` có SHA-256 `f3f0ccb50cabb06f9756957538030360e511a32687aadaab2a1588dc32458eba`.

Cả hai APK mở Cài đặt, ra màn hình chính Android rồi trở lại. Phép thử đổi đồng hồ thật của máy ảo để đi qua sinh nhật 29/11. Màn hình và SQLite cùng chuyển mục tiêu năng lượng từ 2446 xuống 2438 kcal. Mục tiêu protein nhập tay giữ 121.375 g.

Trigger quan sát trên WorkName của bản cài thử đếm đúng một guard trong sinh nhật. Cùng ngày và ngày kế tiếp đều có 0 guard. Phiên bản đồng bộ tăng đúng một lần. Dữ liệu lịch ăn cũ, lịch sử cân nặng và hồ sơ tài khoản thứ hai giữ nguyên.

Bản đối chứng gọi update rồi get trong sinh nhật. Bản ứng viên gọi refreshTargets cho cả ba ngày. Sau khi đổi sang tài khoản thứ hai, vault từ chối đọc hồ sơ của tài khoản đầu. Màn Tổng quan hiển thị đúng Chủ Nhật 29/11 và 0 kcal cho ngày chưa ghi bữa.

Bằng chứng nằm trong thư mục visualization `capacitor-leptos-mobile-services/profile-dashboard-meals-api37`. Tệp `profile-summary.json` đối chiếu hai bản. Tệp `release.json` xác nhận runner đã thu hồi đĩa máy ảo. Phép thử dùng dữ liệu giả và lịch hệ thống đã chỉnh.
