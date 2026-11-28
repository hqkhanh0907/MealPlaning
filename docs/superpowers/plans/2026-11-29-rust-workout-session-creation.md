# Mở buổi tập trong WorkoutRepository

Các điểm vào là startGuidedSession, startFreeSession, startComposedSession, replaySession và previewMovements. FitnessStore cung cấp nơi tập hiện tại. Màn Hôm nay mở buổi theo giáo án hoặc tự do. Màn Giáo án mở buổi gợi ý. Màn Lịch sử chọn một buổi cũ rồi gọi replay. Thêm bài khi chưa tập cũng mở một buổi tự do.

| Luồng | Hành vi Angular cần giữ | Điểm đối chiếu Rust |
|---|---|---|
| Có buổi active | Đọc ID theo started_at giảm dần. Không có preview thì trả buổi hiện hành. Có preview thì báo lỗi trước ghi. | Dùng truy vấn chỉ đọc nếu buổi đã tồn tại. Kiểm lại dưới khóa ghi để hai lần mở không tạo hai buổi. |
| Theo giáo án | Ngày phải tồn tại và không phải ngày nghỉ. Ngày hợp lệ có thể chưa có bài. | Giữ tên ngày, ID dạng session:planned_row, thứ tự, sets, min, max, rest và notes. |
| Tự do | Tạo buổi ở chế độ free, tên Tập tự do, không có bài hoặc hiệp ban đầu. | Lưu ngày địa phương và started_at UTC riêng. SQLite tự điền created_at. |
| Gợi ý | Danh sách rỗng báo lỗi ngay cả khi đang có buổi active. Giữ cả ID đơn và từng bản kê đầy đủ. | UUID mới theo từng bài, giữ thứ tự nhập, null và chuỗi notes rỗng. |
| Tập lại | Chỉ nhận buổi free đã hoàn thành. Dùng origin và tên cũ nếu có. | Xếp lại theo sort_order và ID nguồn. Giữ original_exercise_id và kê đơn, không mang hiệp đã ghi sang buổi mới. |
| Nơi tập và preview | Chọn quy tắc thay thế gần nhất trong buổi hoàn thành tại nơi đó. Lọc theo thiết bị và xử lý nhiều bài cùng trỏ tới một đích. | So placeId, thiết bị, từng movement và prescriptionSnapshot khi caller có gửi. Đổi tên nơi tập không tự làm sai preview. |
| Thu hồi quyền, lỗi ghi và đọc sau commit | Các hàng buổi và bài nằm trong một giao dịch. Sau commit, repository mới gọi getSession để đọc chi tiết. | Lỗi giữa các bài hoặc preview cũ hủy toàn bộ. Lỗi đọc chi tiết sau commit vẫn giữ ID và hàng đã ghi. |
| Hủy và hoàn tác | Buổi cancelled không chiếm vị trí active. Một buổi mới vẫn phải tôn trọng quy tắc hoàn tác/hồ sơ của WorkoutRepository. | Không thay đổi cancelSession, undoCancelSession hoặc dữ liệu người tập. |

Các điểm mở cũ trong healthmate_store::fitness cũng lấy chi tiết trước khi commit. Lát Android chia sẻ phần ghi hàng, nhưng giữ riêng thời điểm đọc chi tiết của repository. Khi có giao dịch ngoài, các lệnh tiếp tục dùng chính kết nối của bên gọi.

| Công việc | Điều kiện đạt |
|---|---|
| Khóa hành vi gốc | Gọi hai repository thật tại commit `3a62e07b` trên SQLite mới. So từng trường, thời gian, ID liên kết, guard và pending. |
| Nối cổng MealPlanWorkout | Kiểm đúng chủ/thế hệ, không mở DB khác và không chuyển sang TypeScript sau khi có thể đã ghi. |
| Nghiệm thu | Chứng minh các kiểu mở, tái sử dụng active, preview thay đổi, rollback và đọc lại từ DB. |

## Kết quả trên SQLite và Chrome

Hai repository TypeScript tại `3a62e07b` và cổng Rust cho kết quả khớp trên 33 ca. Trong đó có 5 ca tự do, 9 ca theo giáo án, 14 ca gợi ý và 5 ca tập lại. Bộ đối chiếu dùng migration và trigger của mã nguồn đang kiểm.

| Kết quả | Số ca | Tác động quan sát |
|---|---:|---|
| Ghi thành công và đọc được chi tiết | 17 | Mỗi ca gọi guard một lần và báo đồng bộ một lần. |
| Ghi thành công rồi lỗi khi đọc chi tiết | 1 | SQLite giữ hàng mới. Repository trả lỗi đọc. |
| Dùng lại buổi đang tập | 3 | Không gọi guard, không báo đồng bộ, không tăng phiên bản. |
| Từ chối trước khi ghi | 8 | Số hàng và phiên bản dữ liệu giữ nguyên. |
| Lỗi trong giao dịch | 4 | Guard đã chạy. SQLite hoàn tác toàn bộ và không báo đồng bộ. |

Chuỗi ngày `2026-11-29T02:04:05.123+07:00` tạo ngày tập `2026-11-29` và giờ bắt đầu `2026-11-28T19:04:05.123Z`. Bộ đối chiếu kiểm cả UUID, liên kết giữa các hàng và khoảng thời gian SQLite sinh `created_at`.

Rust khớp JavaScript khi sắp xếp thiết bị theo UTF-16, bỏ dấu BOM quanh tên nơi tập và mã hóa số trong bản kê bài. Đổi tên nơi tập vẫn cho phép bắt đầu. Thay dụng cụ hoặc bản kê sau khi xem trước khiến giao dịch hoàn tác.

Bốn test Rust cho luồng mở buổi và ba test cổng tập luyện đều đạt. Bốn test hiện có của kho dữ liệu cũng đạt. Chrome đạt 39/39, gồm đổi tên hiển thị sau khi tạo buổi và đăng nhập lại cùng tài khoản. Ca đổi tên đã tái hiện lỗi trước khi sửa. Clippy đạt cho cả hai crate.

Lệnh đối chiếu từ thư mục gốc dùng `WORKOUT_START_ORACLE_REVISION=3a62e07b cargo test --locked --manifest-path crates/healthmate-capacitor/Cargo.toml --test workout_start --test workout_data -- --nocapture`. Khi chạy từ bản xuất Git, đặt `WORKOUT_START_ORACLE_REPO` trỏ tới kho có commit gốc. Để kiểm riêng cổng Angular, chạy `npx ng test --watch=false --browsers=ChromeHeadless --include=src/app/core/account/workout-start-data.spec.ts`.

## Kết quả Android 17

Hai APK chạy cùng bộ dữ liệu thử qua giao diện trên `emulator-5728`, API 37, khi máy ở chế độ máy bay. Lượt đối chứng dùng APK `41d42566b520dd160be4b78533374f12b5544612e6bb3b983077e71816e71eae`. Lượt Rust dùng APK `56ea79b533b03ffe470f80917b20345a97a065d325bd49fbf0b0d070539f03a2`. Cây nguồn tương ứng là `cbaaede1690666466c457b2dc63ef7962fa57317` và `99eecb67f4d4fc168bdcf80670dac54f907ecb13`.

| Thao tác trên hai APK | Kết quả SQLite và giao diện |
|---|---|
| Hôm nay → Bắt đầu tập tự do | Tạo một buổi, không có bài hoặc hiệp. |
| Bấm bắt đầu khi buổi khác vừa trở lại trạng thái đang tập | Mở đúng UUID cũ. Phiên bản dữ liệu giữ nguyên trên cả hai APK. |
| Hôm nay → Bắt đầu theo giáo án | Lưu hai bài và giữ kê đơn. Quy tắc tại phòng tập đổi chống đẩy thành đẩy tạ sàn. |
| Lịch sử → Tập lại, rồi thay dụng cụ sau khi xem trước | Hiện cùng thông báo yêu cầu xem lại. Hai APK đều không tạo buổi và giữ nguyên phiên bản dữ liệu. |
| Khôi phục dụng cụ và bấm Bắt đầu tập lại | Lưu liên kết về buổi nguồn và hai bài theo thứ tự cũ. Hiệp đã ghi vẫn thuộc buổi nguồn. |
| Giáo án → Tìm giáo án phù hợp → Bắt đầu buổi này | Ba bài trong bản xem trước khớp với ba bài đã lưu, đúng thứ tự và kê đơn. |

Lượt Rust ghi nhận cả năm lệnh mới trên `MealPlanWorkout.apply`. Sau mỗi lần mở buổi, `getSession` đọc đúng UUID vừa trả. Tài khoản còn lại giữ nguyên số hồ sơ, buổi, bài và hiệp.

Tám cặp ảnh có giá trị RGB giống nhau trên vùng ứng dụng `720 × 1180` pixel. Phép so bỏ 50 pixel ở mép trên và dưới. Hai lượt dùng tài khoản thử riêng và phục hồi tài khoản ban đầu sau khi hoàn tất.

Kho bằng chứng chứa hai bộ ảnh, các hàng SQLite, nhật ký cổng native và mã chạy lại. SHA-256 của báo cáo là `27441ceb025e86d9650a5649954a69d816ea661c4024f4d93162aa3a6bb8de50`. [Báo cáo so sánh hai APK](/Users/khanhhuynh/.codex/visualizations/2026/11/28/01a220fb-eea4-7783-9fa4-e52500fb4c33/capacitor-leptos-mobile-services/calendar-recent-ai-workout-api37/workout-start-comparison.json)
