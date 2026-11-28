# Bản nháp khẩu phần ảnh trên Dashboard

Chuyển các thao tác chỉnh sửa bản nháp Android sang Rust. Giữ nguyên việc chọn ảnh, gửi yêu cầu AI và lưu qua MealPlanPhoto.
Bộ điều khiển chỉ giữ món AI trả về và phần người dùng chỉnh. Dữ liệu ảnh gốc không cần đi vào bộ điều khiển.

| Nơi gọi                                           | Trước                                                                                                 | Sau                                                                                                                                       | Nguy cơ và phép so                                                                                   |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| DashboardStore.reviewImage từ capture hoặc resume | Sau phản hồi AI, tạo một dòng mỗi món theo thứ tự và số gram ước tính.                                | Rust tạo bản nháp sau khi xác nhận đúng phiên và trước khi hiện form.                                                                     | Đổi phiên khi AI hoặc WASM còn tải. Không hiển thị kết quả cho người vừa đăng nhập.                  |
| Trang Angular và bộ dispatch Leptos               | Tên, gram và checkbox thay đổi đồng bộ. Chỉ số ngoài phạm vi giữ nguyên bản nháp.                     | Mỗi thao tác vào cùng một bộ điều khiển. Dùng ngay kết quả khi vẽ lần tiếp theo.                                                          | Giữ thứ tự, dấu tiếng Việt, dấu âm của 0 và NaN trong lúc người dùng nhập.                           |
| DashboardPage.selectPhotoMeal                     | Chọn một bữa hợp lệ đổi mealType. Ngày và captureId giữ nguyên.                                       | Rust giữ loại bữa. Host vẫn giữ ngày, mã capture và kết quả phân tích ban đầu.                                                            | Chuyển bữa sáng sang bữa phụ mà không thay số gram hoặc thông tin dinh dưỡng.                        |
| DashboardStore.canSavePhoto                       | Cần ít nhất một dòng đã chọn. Mọi tên và số gram của dòng đã chọn đều hợp lệ.                         | Rust kiểm tên sau trim, độ dài UTF-16 và khoảng gram (0, 2000].                                                                           | Kiểm emoji, khoảng trắng đặc biệt, các ngưỡng, Infinity, NaN và dòng đã bỏ chọn.                     |
| DashboardStore.savePhoto                          | Chặn sửa và gửi lại khi đang lưu. Payload giữ macro gốc, cắt khoảng trắng tên và chỉ có dòng đã chọn. | Rust tạo payload và khóa bản nháp cho tới khi có kết quả. CameraCapture.save vẫn gửi cùng owner, id, mealType, portions và confirm=false. | Giữ nguyên các trường phân tích, không sửa món gốc. Lỗi giữ nguyên bản nháp và thử lại cùng id.      |
| Hủy, ghi tay, bỏ ảnh hoặc lưu thành công          | Hủy dọn bản nháp. Danh sách pending và receipt có vòng đời riêng.                                     | Giải phóng bộ điều khiển khi bản nháp đóng. Giữ nguyên các lệnh ledger và thao tác Calendar.                                              | Hủy khi đang lưu, ghi tay thất bại, chủ khác tiếp quản. Không thêm lệnh discard, save hoặc generate. |
| Cùng chủ đổi tên, đổi generation hoặc đổi chủ     | Bản nháp theo binding: giữ khi đổi tên, xóa khi đổi phiên.                                            | Kiểm binding khi đọc, sửa, tạo payload và xử lý kết quả. Web tiếp tục dùng bản TypeScript.                                                | Thử dùng lại handle cũ và trả về sau khi tài khoản khác đã mở bản nháp.                              |

## Phép đối chiếu

1. Chạy cùng chuỗi sửa trên DashboardStore TypeScript gốc và bộ điều khiển Rust.
2. So dữ liệu giữ trên form, điều kiện bật Lưu, trường payload, thứ tự món và snapshot phân tích gốc.
3. Kiểm các trường hợp bấm hai lần, lưu thất bại, đổi chủ và đăng nhập lại cùng chủ.
4. Chạy bộ kiểm hiện có về ảnh thường, ảnh khôi phục, bỏ ảnh, lưu ngoại tuyến và receipt.

## Kết quả trên Chrome

WASM cũ thiếu hàm mở bản nháp. Ca đối chiếu ban đầu thất bại tại đúng điểm gọi này.
Một ca đỏ khác xác nhận dữ liệu gửi lưu phải chứa cả loại bữa người dùng chọn và các khẩu phần đã duyệt.
Bản cuối chạy 30 phép kiểm trên Chrome với WASM thật. Spy tại prototype ghi nhận thao tác sửa và hai lần tạo payload từ Rust.
Luồng web đối chiếu không gọi các phương thức WASM này. Camera, AI và thiết bị lưu dùng dữ liệu thử tổng hợp.

Bộ đối chiếu riêng lấy nguyên DashboardStore TypeScript ở commit `fe699b2b`, rồi chạy cùng chuỗi thao tác trên bản Rust qua điểm vào của store.
Cả hai giữ tên đang nhập và 82,25 gram qua lần ghi thất bại, đồng thời giữ nguyên kết quả phân tích gốc.
Cả hai gửi bữa phụ, đúng một món, tên “Bún 🍜” đã cắt khoảng trắng và cùng số liệu dinh dưỡng.
Món đã bỏ chọn vẫn giữ NaN trên form và không xuất hiện trong payload. Hai lượt thử lại giữ mã capture của chính bản nháp.
Bản Android hiện hành vẫn gọi MealPlanPhoto.save với confirm=false. Bộ kiểm Android bên dưới đã thực hiện chính đường ghi này.

## Kiểm trên Android 17

Ngày 28/11/2026, emulator-5722 chạy APK `5328684a86750efa8136775fdcef2918392a073cad2d961ecb06582ea428f49e`, ứng với cây Git `7e3f90e14eca2e9f612416dbc5494100276058cd`.
Trình chọn ảnh hệ thống, sổ ảnh native và SQLite đều chạy thật. Thiết bị trong chế độ máy bay; Groq dùng phản hồi thử cố định.
Qua ba lượt, V8 quan sát bộ điều khiển bản nháp nhận binding, loại bữa và hai món AI, không nhận ảnh hoặc base64.
Sổ ảnh native vẫn xử lý byte ảnh thật. Ca kiểm trên chỉ áp dụng cho đối số đi vào WASM chỉnh bản nháp.
Trên giao diện, người thử chỉnh tên, nhập 82,25 gram, bỏ chọn món thứ hai và chuyển sang bữa phụ.
Một trigger SQLite chỉ chặn mã món thử. Khi ghi thất bại, bản nháp giữ nguyên toàn bộ thay đổi và chưa tạo bữa hoặc receipt.
Sau khi tháo trigger và bấm Lưu hai lần, SQLite có một receipt, một bữa phụ và một món “Bún thử gừng” với 123,375 kcal.
Đăng xuất từ một bản nháp khác, sau đó chuyển sang tài khoản B. B không thấy tên cũ, không có bữa từ hai ảnh và không gửi yêu cầu AI.
Lệnh đọc ảnh của A từ B trả về `photo_owner_changed` mà không trả byte ảnh.
Năm cặp ảnh đối chứng với APK `6c08bcefc47a55f024b317b76a3eccf15cbd5492a5c50fec12b2c2792a12c2bd` khớp từng pixel trong vùng ứng dụng.
Chúng gồm Tổng quan, Cài đặt, Back vật lý, footer xem ảnh, và Tổng quan sau hủy. Ngoài vùng ứng dụng chỉ khác đồng hồ Android.
