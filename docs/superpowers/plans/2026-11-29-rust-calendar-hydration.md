# Đọc ngày và tuần cho Lịch ăn bằng Rust

Mốc đối chứng là `6eadc7fb`. Hai hiệu ứng trong CalendarStore nạp dữ liệu ngày và tuần. DayPlanRepository đã đọc SQLite bằng Rust trên Android.

| Luồng | Trước | Sau | Có regression không |
|---|---|---|---|
| Lịch ăn mở một ngày có dữ liệu | findByDate đọc một lần và đưa nguyên đối tượng ngày cho giao diện. | Rust điều phối lần đọc và chuyển nguyên kết quả cho host. | Không được tạo lại ngày hoặc mất các trường của món. |
| Lịch ăn mở ngày thiếu | Đọc, tạo ngày, rồi đọc lại. Lần đọc thứ hai vẫn thiếu thì báo lỗi chứa đúng ngày. | Dùng cùng ba thao tác và thông báo. | Đổi ngày trong khi chờ phải dừng trước bước tiếp theo. |
| CalendarPage và bản Leptos hiển thị tuần | findByDateRange đọc bảy ngày. Mỗi món tăng số chấm. Món đã ăn và món dự kiến cộng vào hai tổng riêng. | Rust tính cả bảy phần tử theo thứ tự ngày trên màn hình. | Phải giữ số lẻ, giá trị null, ngày thiếu, dinh dưỡng bằng 0 và mục tiêu dương riêng của ngày. |
| Về Tổng quan rồi ghi ảnh, sửa công thức hoặc nguyên liệu | Thay đổi kho làm tăng invalidationTick. Lịch ăn phải nạp lại dữ liệu. | Giữ điểm cập nhật sau commit và loại phản hồi có tick cũ. | Không được xóa lần cập nhật khi người dùng quay lại màn Lịch ăn đang nằm trong bộ nhớ. |
| Chuyển chế độ trong khi đọc | Kết quả tuần chỉ áp dụng nếu vẫn xem tuần đó và mục tiêu cá nhân vẫn đúng. | Kiểm lại chế độ, tuần, tick và mục tiêu lúc trả về. | Kết quả cũ vẫn phải bị loại dù ngày đầu tuần giống nhau. |
| Đổi tài khoản trong lúc đọc | Dữ liệu thuộc từng chủ và thế hệ. Hai tài khoản có thể xem đúng cùng một ngày. | So luôn ràng buộc tài khoản trước khi tạo ngày và hiển thị. | Không được hiện dữ liệu còn trong bộ nhớ của chủ trước cho chủ mới. |
| Giao dịch ngoài, đồng bộ và seed | DayPlanRepository có thể cần dùng chính kết nối SQLite đang ghi để thấy dữ liệu chưa commit. | Rust gọi repository qua cổng đọc. | Mở kết nối mới làm thiếu dữ liệu trong giao dịch. |

| Việc | Phép kiểm |
|---|---|
| Khóa hành vi cũ của CalendarStore | So thứ tự lượt đọc, tạo ngày, công bố, thông báo lỗi và tổng của bảy ngày với bản Angular khi nhập cùng fixture. |
| Nối bộ điều phối Rust | Chạy riêng ca ngày thiếu, đọc tuần trùng, thay mục tiêu giữa hai lượt đọc, đổi chủ và trả kết quả muộn. |
| Kiểm Android | Chuyển ngày, sang tuần, sửa khẩu phần, xem số món và mục tiêu. So SQLite và ảnh màn hình của hai APK. |

Phép đối chiếu gọi các phương thức CalendarStore từ Git ở `6eadc7fb`. Nó so thứ tự và số lần gọi repository, kết quả công bố và lỗi với WASM mới.

Một ca tái hiện sai biệt giữa hai dấu của số 0. Quy tắc mục tiêu của Angular dùng Math.max và chuẩn hóa -0 thành +0. Rust giữ cùng kết quả trước khi chuyển về WebView.

Hai ca Chrome dùng CalendarStore thật và bản WASM. Chúng kiểm đổi tài khoản, đăng nhập lại cùng tài khoản và ngăn tạo ngày sau khi chủ cũ đã rời phiên.

## Kết quả Android 17

Bản đối chứng `32c1cb00` và bản thử `3d6c039c` đọc cùng hai món. SQLite ghi 200 kcal đã ăn, 300 kcal dự kiến và mục tiêu 2.446 kcal. Giao diện hiển thị đúng cả bảy ngày.

Bộ đo WebView ghi hai lần gọi bộ điều phối Rust khi mở tuần rồi quay lại ngày. Bản đối chứng không gọi hàm này. Hai cặp ảnh màn ngày và tuần trùng từng pixel trong vùng ứng dụng. [Dữ liệu và ảnh đối chiếu](</Users/khanhhuynh/.codex/visualizations/2026/11/28/01a220fb-eea4-7783-9fa4-e52500fb4c33/capacitor-leptos-calendar-hydration/android-api37/comparison.json>).
