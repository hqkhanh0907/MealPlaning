# Khởi tạo danh mục thực phẩm bằng Rust trên Android

| Điểm gọi | Hợp đồng | Phép kiểm |
|---|---|---|
| `database.provider.ts` | Sau restore, khởi tạo SQLite, đọc hồ sơ và đồng bộ ban đầu. Hẹn SeedLoader.run sau 3 giây. | Giữ nguyên thời điểm và không chặn màn hình đầu. |
| `SeedLoader.run` | Đọc ba bộ dữ liệu có cùng nội dung với tài sản Angular. Trả số nguyên liệu và món vừa thêm hoặc sửa. | Cài mới, chạy lại, hai lần chạy đồng thời, lỗi giữa giao dịch. |
| `DishEditPage` | dataRevision đổi khi số nguyên liệu hoặc món thay đổi. | Chạy lại không thêm mới giữ nguyên revision. |
| ingredient, dish, dish_ingredient | Ghi đúng ID mẫu, thứ tự, gram, cờ yêu thích và nguồn. Không ghi đè nội dung đã sửa. | So toàn bộ hàng giữa SQLite Angular và Rust, chuẩn hóa duy nhất UUID liên kết và timestamp tự sinh. |
| seed_artifact | Giữ phiên bản và SHA-256 theo JSON.stringify của TypeScript. Bản chỉnh sửa có thể chỉ cập nhật dấu phiên bản. | So đủ 67 fingerprint. Phân biệt số đếm nội dung với thay đổi bảng theo dõi. |
| Workspace và WorkManager | Đặt guard trước câu ghi đầu tiên, đặt pending sau commit, chỉ một lần cho cả đợt. | Đối chiếu change_version, rollback và hành vi không ghi khi dữ liệu đã đủ. |
| DataPort và vault | Chỉ truyền thao tác, owner và generation. Native lấy đường dẫn SQLite từ thông tin đã xác thực. | Sai owner, thiếu DB, sai schema hoặc đổi generation phải dừng. |

Bài tập và dữ liệu tài khoản cũ nằm ngoài lát này. Phép thử nâng phiên bản dùng trạng thái tổng hợp trong cùng schema hiện hành.

## Lệnh kiểm

Dùng `cargo test --locked --manifest-path crates/healthmate-capacitor/Cargo.toml --test seed_data -- --include-ignored` trên máy có Node và dependency Angular của ứng dụng. Oracle gọi SeedLoader gốc, chạy SQL thật và dùng NativeDatabase để kiểm việc đặt lịch.

Dùng `npx ng test --include=src/app/core/services/seed/seed-native-loader.spec.ts --include=src/app/core/services/seed/seed-loader.spec.ts --include=src/app/core/services/database/database.provider.spec.ts --watch=false --browsers=ChromeHeadless` cho điểm vào Angular và hẹn giờ startup.

Năm trạng thái so sánh gồm cài mới, mở lại, món đã sửa, hai bản ghi dinh dưỡng cần sửa và mở lại sau áp dụng. Oracle kiểm toàn bộ nguyên liệu, món, gram từng liên kết, thứ tự, dấu phiên bản và change_version.

## Mất xác nhận sau khi SQLite đã ghi

Trước khi sửa, Rust thêm 47 nguyên liệu và 20 món. Nếu lời gọi xác nhận phiên cuối thất bại, lần chạy kế tiếp trả 0/0. Màn sửa món tiếp tục hiện danh sách trống.

SeedData ghi nhớ phiên có kết quả chưa rõ. Khi xác nhận lại đúng phiên, SeedLoader báo thay đổi một lần và trả số lượng thực. Bộ hẹn giờ khởi động thử lại tối đa một lần. Mở lại bình thường với 0/0 giữ nguyên dataRevision. Khi đổi tài khoản hoặc mất quyền, lần ghi trước không phát tín hiệu sang phiên mới.

Chrome Headless chạy đạt 29/29 ca trong nhóm khởi tạo dữ liệu, khởi động và camera. Oracle Rust so với Angular trên cả năm trạng thái SQLite. Các ca hồi quy gồm mất phản hồi ghi, mất xác nhận và đổi phiên.

## Nghiệm thu Android 17

Chạy trên máy ảo ARM64 API 37 ngày 28/11/2026, ngắt mạng và dùng danh tính thử. APK trước sửa có SHA-256 `6e49794fb07600597d5a8db91176b9d6b31c45782e148df8a9b081220bb01c70`. APK sau sửa có SHA-256 `70da3ea149f12aa190177864909930547b1923b2fdb5663f8b278a83579a7bc9`. Cả hai bản chạy qua bốn lượt khởi động sau:

| Lượt khởi động | Kết quả qua MealPlanSeed.apply |
|---|---|
| A mở lần đầu | Thêm 47 nguyên liệu, 20 món, 95 liên kết và 67 dấu theo dõi. |
| A mở lại sau khi tắt tiến trình | Trả 0/0. Phiên bản workspace và hai mã công việc guard, pending giữ nguyên. |
| B mở lần đầu | Thêm 47/20 vào cơ sở dữ liệu riêng. B không thấy nội dung A đã sửa. |
| A đăng nhập lại | Trả 0/0, giữ nội dung A đã sửa. Native từ chối lệnh mang phiên cũ. |

Mỗi lượt khớp đủ 67 dấu SHA-256 với dữ liệu Angular. Bộ kiểm ghi nhận 4 lần gọi qua native và 0 lượt ghi danh mục từ JavaScript trên từng APK.

APK sau sửa có thêm ca trên màn sửa món. Bộ kiểm mở bảng chọn khi dữ liệu còn trống, cho Rust ghi thật 47/20, rồi làm hỏng một phản hồi xác nhận. Bộ hẹn giờ tự gọi lại, nhận 0/0 và kích hoạt một lần đọc danh sách có 47 nguyên liệu. Bảng chọn đang mở tự hiển thị nguyên liệu. Người thử không chạm lại.

Lệnh dựng là `npm run android -- --abi arm64-v8a`. Hai tác vụ `:app:testDebugUnitTest` và `:app:assembleDebugAndroidTest` chạy đạt với `-PhealthmateAbis=arm64-v8a`. Manifest nguồn, kết quả SQLite, SHA của APK và ảnh đối chứng nằm trong [hồ sơ Android 17](</Users/khanhhuynh/.codex/visualizations/2026/11/28/01a220fb-eea4-7783-9fa4-e52500fb4c33/capacitor-leptos-mobile-services/food-seed-workspace-api37>).
