# Khởi động onboarding của tài khoản Android mới

| Luồng                                | Trước                                                                                            | Sau                                                                                                                  | Nguy cơ và phép kiểm                                                                                        |
| ------------------------------------ | ------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| AccountSession.restore và đăng nhập  | Xác nhận tài khoản, lưu danh tính công khai và loại phiên cũ.                                    | Rust xác nhận chủ và generation trước khi mở wizard. Bộ nhớ web chỉ nhận id, tên và username.                        | Đổi phiên giữa hai phản hồi. Chrome thử đăng nhập và đổi generation trong lúc ghi.                          |
| NativeDatabase.initialize            | Nhận lại giao dịch bỏ dở của Bridge, tạo SQLite và các trigger đồng bộ.                          | Hai shell dùng chung một lần nhận kết nối theo tên trong cùng document. Rust vẫn tạo v13.                            | Nếu lần nhận thứ hai rollback thì service khác mất dữ liệu. Hai bộ kiểm SQLite mô phỏng cả hai chủ dịch vụ. |
| ProfileStore.loadProfile và guard    | Hồ sơ quyết định route. Store cập nhật lại mục tiêu nếu cần.                                     | Mọi singleton hiện có đi qua shell cũ, kể cả hồ sơ chưa hoàn tất. Lỗi đọc sau khởi tạo cũng đi qua shell cũ.         | Chrome thử hồ sơ có sẵn và DB lỗi. Lỗi đọc không chứng minh tài khoản mới.                                  |
| AccountSync.initialize               | Nếu thiếu hồ sơ, đọc trạng thái, thử đồng bộ khi có mạng và đọc lại.                             | Rust đọc lại sau khi thử đồng bộ. Hồ sơ khôi phục giữ deep link vào ứng dụng.                                        | Máy chủ có hồ sơ, mạng lỗi, máy ngoại tuyến. Ba đầu vào dẫn đến đúng màn.                                   |
| SeedLoader.run                       | Trì hoãn danh mục ba giây; thử lại thao tác thiếu xác nhận theo phiên.                           | Wizard dùng MealPlanSeed, lịch ba giây và khóa chủ/generation. Khi chuyển document, shell mới tiếp tục nạp danh mục. | Chrome ghi nhận lệnh seed sau lần vẽ đầu. SQLite và tính lặp đã có bộ kiểm riêng.                           |
| CameraCapture và ReminderCoordinator | Dashboard đọc sổ ảnh bền vững theo tài khoản. Khi thiếu hồ sơ, ứng dụng hủy các mã nhắc quản lý. | Wizard giữ ảnh trong sổ. Rust tính cùng 11 mã. Trước khi bàn giao, chờ thao tác hủy lịch đang chạy.                  | Chrome ghi nhận wizard không đọc hoặc bỏ ảnh. Danh tính được kiểm lại trước mỗi lần gọi.                    |
| App, LocalDay và Back                | Đổi ngày cập nhật tuổi. Back lùi bước; tại bước đầu Android có thể thoát ứng dụng.               | Dùng cùng wizard Rust. Kiểm tra ngày khi mở lại hoặc qua nửa đêm, giữ biểu mẫu khi ngày không đổi.                   | Bộ đối chiếu hai wizard kiểm tuổi, phím và bản nháp. Driver Android dùng Back thật.                         |
| ProfileStore.saveOnboardingProfile   | Repository tạo singleton, tính mục tiêu và trả hàng đã lưu. Lần gửi tiếp trả singleton cũ.       | MealPlanProfile xử lý cùng lệnh insert trong Rust. Đổi phiên sẽ đóng bản nháp và kiểm lại route.                     | Chrome bấm hai lần. Trong thử nghiệm khác, generation đổi giữa ghi và xác nhận.                             |
| Hoàn tất và mở lại                   | Hồ sơ hoàn tất chuyển đến Dashboard. Tab và Settings giữ đường dẫn riêng.                        | Chuyển document về `/`. Shell có hồ sơ nạp dữ liệu từ SQLite và xử lý đường dẫn như trước.                           | Chrome kiểm đường dẫn. Driver đối chiếu SHA APK, năm ảnh, UUID, số hàng và khóa ngoại.                      |

## Phạm vi

Màn đăng nhập chuyển sang điểm vào này khi đăng nhập thành công. Web và bản Angular đối chiếu tiếp tục dùng điểm vào cũ.
Mọi tài khoản có hồ sơ vẫn dùng ProfileStore và các công việc của shell đã đăng nhập.
Khi wizard đang mở, thao tác chụp ảnh vẫn thuộc Dashboard. Việc dọn nhật ký AI 30 ngày chạy khi vào shell đã có hồ sơ.
Màn onboarding chỉ cần trạng thái mạng hiện tại để quyết định khôi phục. Các màn sau dùng dịch vụ mạng của shell.

## Các bước

1. Đối chiếu các nơi gọi phía trên với giao dịch bỏ dở và quy tắc định tuyến của bản cũ.
2. Chạy ca tài khoản chưa có hồ sơ trên bundle cũ; xác nhận nó còn tải Angular.
3. Chuyển điều phối sang Rust, tái dùng biểu mẫu và các plugin dữ liệu hiện có.
4. Chạy cùng ca trên bundle mới và kiểm các phản hồi lỗi, khôi phục, đổi phiên.
5. So ảnh Android và dữ liệu SQLite trên hai tài khoản thử mới, trước khi công bố kết quả thiết bị.

## Bằng chứng

Lệnh `node crates/healthmate-leptos/tests/account-startup.mjs <browser> <stats.json>` chạy trên Chrome thật với plugin giả lập.
Bundle cũ dừng tại ca tài khoản mới vì có Angular thay cho wizard độc lập.
Đầu vào kiểm Android gồm APK có SHA xác thực, grant giả lập, máy ở chế độ máy bay, Wi-Fi tắt.

Chrome chạy tám ca trên bundle Android production với WASM thật và phản hồi native giả lập.
Tài khoản mới, lần đăng nhập đầu, máy ngoại tuyến và lỗi mạng đều mở wizard. Không ca nào tải Angular khi wizard hiển thị.
Các ca khác thử thay đổi generation khi đang ghi, hồ sơ khôi phục, hồ sơ đã có và lỗi SQLite.
Bấm nhanh hai lần chỉ gọi insert một lần. Khi generation đổi trong lúc ghi, ứng dụng đóng bản nháp của chủ cũ.
Cả 14 phép kiểm Chrome về wizard và kết nối SQLite đều đạt. Clippy WASM, TypeScript và ESLint cũng thành công trên các tệp vừa sửa.

Ngày 28/11/2026, Android 17 API 37 chạy hai APK trên emulator-5716, màn hình 720×1280.
APK đối chứng có SHA-256 `a5fe5a724e43bef683e834e5ac14fd9421fd85856796a76bee7021ed4b19bcfd`.
APK có onboarding độc lập có SHA-256 `df6d7b1ef874bd3f05fcd4b2a9cf1ecb75a812c20adfb8838a23f0a7eddeae28`.
Năm màn chụp gồm mục tiêu trống, mục tiêu đã chọn, số đo trống, số đo đã nhập và mức hoạt động.
Cả năm ảnh khớp từng pixel trong vùng ứng dụng đem so. Trên toàn khung, 397 pixel ở đồng hồ Android khác nhau trong mỗi cặp.
Cả năm lần đều có host onboarding độc lập, WASM thật và không có Angular trong cây giao diện.
Nút Back vật lý giữ mục tiêu. Sau khi bấm Lưu hai lần, SQLite chỉ có một hồ sơ 65 kg, cao 170 cm.
Nhật ký cân nặng trống và `PRAGMA foreign_key_check` trả về không dòng. Tài khoản này mở lại được đúng đường dẫn cài đặt.
Thiết bị dùng hai grant tổng hợp qua vault khi đang ngoại tuyến. Ca đăng nhập thành công qua biểu mẫu chạy trên Chrome với plugin xác thực giả lập.
