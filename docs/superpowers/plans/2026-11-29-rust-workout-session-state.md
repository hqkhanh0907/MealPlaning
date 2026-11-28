# Bản nháp hiệp, lựa chọn bài tập và đồng hồ nghỉ

Điểm vào là FitnessStore. Màn Tập luyện cũ và trang session Leptos đều gọi store này. SQLite lưu buổi active và những hiệp đã ghi. localStorage lưu nội dung đang nhập, ID lần ghi và bài đang chọn theo tài khoản. Đồng hồ nghỉ chỉ tồn tại trong component đang mở.

| Đường gọi | Hành vi trước và sau | Phép kiểm |
|---|---|---|
| initialize, refresh, start, substitute, add, remove | Giữ bài đang chọn nếu còn tồn tại, sau đó tìm con trỏ đã lưu, cuối cùng chọn bài đầu tiên. | Buổi trống, ID thay thế, con trỏ cũ và mở lại bằng store mới. |
| selectWorkoutExercise và các trường nhập | Khóa bản nháp gồm owner và workout_exercise.id. Khóa con trỏ dùng session.id. Ghi nhớ cả chuỗi người dùng đã xóa. | Hai owner dùng cùng ID giả lập. Theo dõi thứ tự ghi, UUID slot, âm tiết tiếng Việt và khoảng trắng. |
| Khôi phục bản nháp | Lấy mức tạ từ hiệp đã ghi có đơn vị rõ, rồi tới đề nghị và lịch sử tại nơi tập. Chia đôi mức tạ cho loại tạ cặp. | Hiệp bỏ qua, hiệp chưa rõ đơn vị, bài bodyweight, cardio, số 0, JSON hỏng, bản nháp sai bài hoặc slot đã dùng. |
| logSet, repeatLastSet, skipSet | Khi ghi dùng phép chuyển Number và đúng ưu tiên báo lỗi. Khi bỏ qua dùng parseFloat và parseInt. Chỉ bước ghi thành công mới khởi động nghỉ. | Tạ trống, lỗi reps và rest, bài đếm giây, giá trị có hậu tố, retry cùng slot và mở lại sau commit. |
| RestTimer | Đếm theo thời điểm kết thúc. Khi trình duyệt trì hoãn tick, chỉ hiện số giây còn thực. Đồng hồ đi lùi không làm tăng thời gian nghỉ. | Tăng, lùi và nhảy đồng hồ, reset, hai hiệp nghỉ cùng thời lượng và hủy component. |

Luồng xác nhận hoặc hủy buổi, lịch sử và khuyến nghị giáo án tiếp tục dùng các repository hiện tại. Lát này không thêm lưu hạn nghỉ qua lần tắt tiến trình. Sau khi mở lại, FitnessStore bắt đầu ở 0 giây nghỉ, đồng thời khôi phục bài đang chọn và hiệp chưa gửi.

| Công việc | Điều kiện đạt |
|---|---|
| Đối chiếu store | Chạy FitnessStore của commit `0bb366b5` với localStorage và WorkoutRepository thử, rồi chạy cùng chuỗi sự kiện qua điểm vào WASM. |
| Đối chiếu đồng hồ | Chạy các phương thức RestTimer của commit cũ và state Rust ở cùng các mốc thời gian. |
| Giữ giao dịch và quyền | Ghi và bỏ qua dùng cùng UUID trước khi commit. Bản nháp của tài khoản khác không tham gia khôi phục. |

## Kết quả trên máy phát triển

Chạy `FITNESS_SESSION_ORACLE_REVISION=0bb366b5 node src/app/core/stores/fitness-session.oracle.cjs target/leptos-web`. Oracle chạy 35 chuyển trạng thái của FitnessStore và 11 bước của RestTimer. Mã Angular cũ và điểm vào Rust cho cùng bản nháp, khóa lưu trữ, UUID, thông báo và kết quả. Cả 415 mã bài đã đối chiếu dùng cùng quy tắc đơn vị và tải.

Phép kiểm SQLite chạy WorkoutRepository thật với cùng các migration. Sau lần ghi thứ nhất, bộ kiểm làm mất phản hồi rồi gửi lại cùng ID. SQLite chỉ có một hiệp. Sau lần ghi thứ hai, bộ kiểm đóng tệp và dựng lại repository cùng FitnessStore. SQLite giữ hai hiệp, lần lượt 24 kg × 8 và 30 kg × 9. Store khôi phục bài và cấp slot mới, để trống số lần và bắt đầu với 0 giây nghỉ.

Hai ca Rust domain đạt. Hai ca Chrome qua WASM thật kiểm việc dựng lại store, visibilitychange và dựng lại component đồng hồ. Cả 27 ca FitnessStore và RestTimer có sẵn đều đạt. Codex Rescue chạy lại oracle và không phát hiện hồi quy trọng yếu. Phép kiểm trên thiết bị phân biệt dữ liệu form còn trong WebView và hiệp đã commit vào SQLite.

## Đối chứng Android 17

APK Angular đối chứng có SHA-256 `32c1cb007a754f37f651ec6b84dac7c50accd9be391a0ac51a1750756a953c46`. Sau HOME và force-stop, buổi đang tập, con trỏ và bản nháp đã ghi ra bộ nhớ WebView xuất hiện ở tiến trình mới. Hai lần gọi lưu cùng slot Tạ mỗi tay 12,5 kg tạo đúng một hiệp 25 kg × 8. Đồng hồ nghỉ bắt đầu ở 0:04 và kết thúc ở 0:00 sau khi ứng dụng ra nền rồi trở lại.

Một ca riêng gửi force-stop ngay khi máy chủ nhận xác nhận sự kiện nhập, không HOME và không cố ý chờ. Trên bản đối chứng, 0/3 thay đổi cuối ở ô ghi chú xuất hiện khi mở lại. Hai lần thử trước khi chốt quy trình nằm ngoài mẫu này. Lần đầu khôi phục được bản nháp nhưng lần chạm thử lại quá sớm. Lần sau mất thay đổi cuối. Các số đo thời gian trong hồ sơ chỉ tính từ lúc máy chủ nhận tín hiệu đến lúc máy chủ gửi lệnh dừng. Chúng không đo thời gian Android kết thúc tiến trình.

Ở phép kiểm đã ghi hiệp, bộ kiểm nhận tín hiệu sau COMMIT SQLite và không trả kết quả cho store. Sau khi dừng ngay rồi mở lại, hiệp 32 kg × 7 còn nguyên. Gửi lại cùng UUID giữ nguyên ba hàng trong buổi. Các phép trên dùng tài khoản thử riêng và không có yêu cầu ra mạng.

APK Rust cuối có SHA-256 `3d6c039cfa985265da0e7f7e7cfa5e86f6a32d8c15f2a7fa6ca955c1cbf66f0f`. Sau HOME và khi tìm thấy slot trong bộ nhớ WebView, mỗi APK khôi phục đúng nội dung đang nhập sau khi đổi tiến trình. Ngược lại, khi gửi force-stop ngay sau xác nhận nhập, hai APK đều khôi phục **0/3 thay đổi cuối** trong ba lần thử riêng cho mỗi bản.

Với dữ liệu đã commit, hai APK đều giữ hiệp 32 kg × 7 sau khi dừng ngay. Gửi lại lệnh native cùng UUID không tạo thêm hàng. Năm cặp ảnh có 0 pixel khác nhau trong vùng ứng dụng. Trên APK cuối, ngăn xếp WebAssembly xuất hiện một lần khi mã hóa bản nháp và hai lần khi đọc lại trong màn Tập luyện thật. [Kết quả đối chiếu và biên nhận của hai APK](</Users/khanhhuynh/.codex/visualizations/2026/11/28/01a220fb-eea4-7783-9fa4-e52500fb4c33/capacitor-leptos-mobile-services/fitness-session-state-api37/fitness-comparison.json>).
