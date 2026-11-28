# Khôi phục ảnh bữa ăn trên Tổng quan

## Khi máy thiếu bộ nhớ

Lượt kiểm Android trên APK `094e9233` đã gây lỗi SQLite. Nó chưa gây thiếu RAM. Một lượt rà mã độc lập sau đó phát hiện đường giải mã thiếu RAM có thể xóa ảnh gốc đã nhận.

Bản sửa giữ ảnh riêng theo tài khoản và trả `photo_low_memory` khi thiếu bộ nhớ. Khi người dùng thử lại, bộ giải mã giảm số pixel ngay lúc đọc ảnh. Đường xử lý thành công thông thường giữ nguyên chất lượng JPEG 85. Ảnh không hợp lệ trả `photo_invalid`.

Chỉ thao tác bỏ ảnh có quyền mới giải phóng vị trí đã nhận kết quả. Nếu camera hệ thống còn chờ trả kết quả, ứng dụng giữ vị trí để tránh gán ảnh cho yêu cầu tiếp theo. [Kết quả rà mã](/Users/khanhhuynh/.codex/visualizations/2026/11/28/01a220fb-eea4-7783-9fa4-e52500fb4c33/capacitor-leptos-photo-hardening/codex-rescue.log) · [Kiểm thử bộ nhớ và hủy yêu cầu](/Users/khanhhuynh/.codex/visualizations/2026/11/28/01a220fb-eea4-7783-9fa4-e52500fb4c33/capacitor-leptos-photo-hardening/memory-and-discard-final.log)

## Nghiệm thu ảnh trên bản cài mới

Trên Android 17, An mở thư viện ảnh từ Tổng quan. Android thu hồi tiến trình trước khi trình chọn trả kết quả. Bình đăng nhập trước khi An chọn xong. Bình không thấy bản xem trước và không đọc được ảnh, kể cả khi truyền mã chủ của An. An đăng nhập lại và xác nhận mới mở được bản xem trước.

Với camera hệ thống, ảnh vẫn còn sau lỗi SQLite và lần thu hồi tiến trình tiếp theo. Khi lỗi xảy ra sau khi bữa đã ghi xong, giao diện đóng bản xem trước và báo lưu thành công. Gửi lại nội dung cũ giữ nguyên một bữa. Đổi số gram hoặc loại bữa trả `photo_conflict`. Hủy camera bằng nút Back chỉ xóa tệp của yêu cầu đó.

Trong Chrome, phép kiểm sửa khẩu phần thành 75 g rồi đổi tên cùng tài khoản vẫn giữ 75 g. Đăng nhập lại tạo thế hệ mới và xóa bản nháp đang chỉnh. Chín ca về store và cổng camera đạt trên cây mã cuối. Lượt Android 5712 dùng tài khoản thử, ảnh mẫu và phản hồi AI mô phỏng. Ca đổi tên thuộc bộ kiểm thử Chrome.

APK có SHA-256 `094e923367aa4baf3d759ae0fcd9fbf5e7a90b59d2645445b969e16232502ab1`. [Báo cáo thiết bị](/Users/khanhhuynh/.codex/visualizations/2026/11/28/01a220fb-eea4-7783-9fa4-e52500fb4c33/capacitor-leptos-photo-hardening/Ket-qua.md) · [Kết quả Chrome](/Users/khanhhuynh/.codex/visualizations/2026/11/28/01a220fb-eea4-7783-9fa4-e52500fb4c33/capacitor-leptos-photo-hardening/browser-regressions.log) · [Bằng chứng](/Users/khanhhuynh/.codex/visualizations/2026/11/28/01a220fb-eea4-7783-9fa4-e52500fb4c33/capacitor-leptos-photo-hardening/Bang-chung.zip)
| Nơi gọi | Hành vi cần giữ | Phép đối chiếu |
|---|---|---|
| Khởi tạo database và AccountSession | Gắn listener kết quả Android trước khi khôi phục tài khoản. Listener chỉ báo dữ liệu đã đổi. | Khi chưa có chủ tài khoản, không đọc ảnh hoặc danh sách. |
| Hai trang Tổng quan và DashboardStore.analyzeMealPhoto | Chụp ngày, bữa và owner trước khi mở hệ thống. Web tiếp tục dùng Camera và repository cũ. | Luồng bình thường hiển thị cùng nhãn, khẩu phần, lỗi và nút lưu. |
| CameraCapture.pending, restoreVersion và đổi tài khoản | Chỉ truy vấn metadata của chủ hiện tại. Cập nhật muộn của tài khoản trước không được công bố. | An sang Bình rồi trở về An. Không hiển thị cả tên bữa, ngày hoặc ID của An trên Bình. |
| Khôi phục ảnh sẵn sàng | Chính người dùng chọn tiếp tục trước khi đọc bytes và gửi Groq. Ảnh chờ hệ thống chỉ có thể bỏ. | Khi đổi thế hệ, chỉ nút xác nhận cho phép đọc lại cùng chủ. |
| Bản nháp AI, lỗi và lưu | So lại tài khoản trước và sau mỗi lần chờ. Thử lại dùng cùng captureId. Android ghi bằng native ledger. | Phản hồi AI hoặc lưu đến muộn không cập nhật UI tài khoản mới. |
| Hủy và bỏ ảnh | Hủy xem trước trở về danh sách của chủ tài khoản. Chỉ thao tác bỏ ảnh mới xóa ảnh đã chụp. | Lỗi AI, thất bại khi lưu, từ chối và thao tác lặp không tạo thêm bữa. |

Màn Angular và Leptos dùng cùng store. Khi không còn yêu cầu phục hồi, giao diện hiện tại không có nhãn, nút hoặc khoảng trống mới. Các phép kiểm dùng ảnh và phản hồi AI tổng hợp.

Nút tiếp tục dùng `data-photo-resume`, nút bỏ ảnh dùng `data-photo-discard`. Mỗi thuộc tính mang captureId. Vùng phục hồi dùng `data-testid="photo-recovery"`. Khi Android yêu cầu xác nhận cùng chủ, lần đọc đã lưu thế hệ vừa duyệt. Lần ghi yêu cầu đúng thế hệ đó.

Chạy `node scripts/build-leptos.mjs` trước phép kiểm DOM trong Chrome. Bộ đối chiếu dùng `npx ng test --configuration leptos-parity --include=src/app/core/stores/dashboard-photo-recovery.spec.ts --include=src/app/core/stores/dashboard.store.spec.ts --include=src/app/features/dashboard/dashboard.page.spec.ts --include=src/app/features/dashboard/dashboard-view.parity.ts --watch=false --browsers=ChromeHeadless`.

Lượt rà mã độc lập sau bản sửa không phát hiện lỗi còn tồn tại ở hai nhánh thiếu RAM và bỏ yêu cầu đã trả. [Kết quả rà lại](/Users/khanhhuynh/.codex/visualizations/2026/11/28/01a220fb-eea4-7783-9fa4-e52500fb4c33/capacitor-leptos-photo-hardening/codex-rescue-after-memory-fix.log) · [Tổng hợp bằng chứng](/Users/khanhhuynh/.codex/visualizations/2026/11/28/01a220fb-eea4-7783-9fa4-e52500fb4c33/capacitor-leptos-photo-hardening/Doi-chieu-cuoi.md)

Máy 5714 chạy sáu ca instrumentation trên Android 17. Tất cả đạt. Sau khi bộ thử mô phỏng lỗi thiếu RAM của vendor, Android đọc lại ảnh JPEG 3200 × 1600 và xoay thành 400 × 800 pixel. Một ca riêng khôi phục trạng thái Activity bằng Bundle, rồi bỏ yêu cầu đã nhận ảnh. Lượt này không làm cạn heap của thiết bị. [Biên bản 5714](/Users/khanhhuynh/.codex/visualizations/2026/11/28/01a220fb-eea4-7783-9fa4-e52500fb4c33/capacitor-leptos-photo-hardening/android-memory-result.json) · [Log từng ca](/Users/khanhhuynh/.codex/visualizations/2026/11/28/01a220fb-eea4-7783-9fa4-e52500fb4c33/capacitor-leptos-photo-hardening/android-memory-instrumentation.log)
