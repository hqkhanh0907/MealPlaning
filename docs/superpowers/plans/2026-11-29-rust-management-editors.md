# Hai form nguyên liệu và món ăn trên Android

## Phạm vi

Crate Leptos đóng gói hai hướng dẫn hệ thống và hai mẫu yêu cầu cho tra cứu nguyên liệu và điền công thức.
Nội dung của bốn chuỗi khớp với kết quả từ hai mô-đun prompt Angular ở `05b3137c`.
Các phép đối chiếu gọi trực tiếp hàm Angular với tên món và nguyên liệu để kiểm văn bản hoàn chỉnh gửi cho nhà cung cấp.

Đối chứng là IngredientEditPage và DishEditPage cùng hai route kế thừa trong cấu hình Leptos. Cờ của danh mục không bật các form này.

| Điểm vào gốc | Hành vi phải giữ | Phép đối chiếu |
| --- | --- | --- |
| ingredient/new và ingredient/edit/:id | Tên, nhóm và năm số trên 100 g. Giá trị bỏ trống khác số 0 trong bản nháp. | Nhập, sửa, xóa nội dung, lưu và mở lại đúng tài khoản. |
| ingredientFormSchema và nút Lưu | Tên đã trim tối đa 100 đơn vị UTF-16. Nhóm bắt buộc. Calories tối đa 1000. Mỗi macro tối đa 100. | Dùng tên tiếng Việt, dấu cách, emoji và biên tổng Protein + Carbs + Fat. |
| IngredientStore.add/edit và form guard | Lưu tay dùng source manual. Xác nhận lưu rồi mới rời màn. Back giữ bản nháp khi chọn Ở lại. | Đếm lần ghi, trường payload, revision và đích điều hướng. |
| DishesUsingSheet và countDishReferences | Hiển thị món đang dùng. Chọn món mở form tương ứng. Chặn xóa khi còn liên kết hoặc đang đếm. | Kiểm nút Xóa, Giữ lại, số liên kết và định danh món. |
| NutritionAi.lookupIngredient và AiLookupSheet | Kiểm tên trùng theo tên chuẩn hóa có dấu. Đề xuất cho phép tạo mới hoặc cập nhật cũ. | Tạo mới lưu source ai. Sửa bản ghi hiện có lưu source manual, kể cả khi người dùng xác nhận đề xuất AI. |
| dish/new, dish/new?mode=ai và dish/edit/:id | Tên một dòng, mô tả tùy chọn, số phần, loại bữa, danh sách nguyên liệu có thứ tự. | Kiểm tên dán có xuống dòng, dấu tiếng Việt, số phần và điền sẵn khi sửa. |
| Bộ chọn nguyên liệu và bảng gram | Hiện tối đa năm mục gần đây. Khối lượng mặc định 100 g. Đóng bảng giữ bản nháp trước đó. | Chọn, đổi số gram, hủy, xóa dòng và đối chiếu dinh dưỡng mỗi phần. |
| DishStore.addFromIngredients/edit | Ghi công thức và các liên kết theo thứ tự trong cùng transaction. | So bản ghi chính, liên kết, phần ăn và rollback. |
| DishStore.countPlannedReferences và unsavedChangesGuard | Món có trong lịch chặn xóa. Hai form chỉ có hủy trước xác nhận. | Đối chiếu hộp thoại và Back. Mã gốc không cung cấp Hoàn tác sau khi xóa. |
| NutritionAi.autofillDish và DishAutofillSheet | Trùng tên món khác chặn yêu cầu. Ứng viên dùng để so tên cục bộ. | Phân loại khớp chính xác, gần đúng và mới. So điều khiển lựa chọn và prompt thật. |
| DishStore.applyAutofillAtomic | Lần xác nhận AI tạo nguyên liệu cần thiết và nối dòng vào form. Nút Lưu món ghi công thức sau đó. | Kiểm số rows trước đề xuất, sau hủy, sau áp dụng và sau khi lưu món. |
| Back, đổi tài khoản và kết quả đến muộn | Hộp bỏ thay đổi phải trả lời đúng hành động đang chờ. Dữ liệu ghi vào tài khoản đã mở form. | Đổi generation trong lúc đọc, tạo đề xuất hoặc ghi. Kiểm số lần ghi và điều hướng. |

## Nghiệm thu

Chạy trang Angular trước, sau đó chạy cùng fixture trên WASM và SQLite. Mở trực tiếp route và đi từ danh mục. Android cần hai APK cùng nguồn cấu hình và ảnh chụp mới. Các form vẫn theo route hiện hành đến khi đạt phép đối chiếu.

## Kết quả trước khi nối route

Chrome Headless chạy đạt 144/144 ca gốc, rồi đạt 190/190 ca trong bộ mở rộng. Bộ này dùng Rust 1.100.1 và SQLite thật. Angular và Rust cùng lưu tên, macro, số phần và thứ tự liên kết từ các trường nhập thật.

Hai luồng AI dùng phản hồi tổng hợp và prompt tiếng Việt gốc. Bộ so sánh kiểm từng dòng kết quả giữa NutritionAi và Rust, gồm tên trùng, gần đúng và mới. Việc áp dụng tạo nguyên liệu mới trong tài khoản. Công thức vẫn chờ nút Lưu.

Hai ca SQLite native đạt trên máy phát triển. Phép thử giữ cùng ID khi thử lại, không tạo món trong bước áp dụng nguyên liệu và kiểm rollback ở lần chèn thứ hai. Một cơ sở dữ liệu khác không nhận ghi.

Rescue phát hiện lỗi khi đọc lại món sau commit, đóng đề xuất trong lúc ghi và mất bản nháp gram sau khi chọn Ở lại. Kiểm thử tái hiện cả ba. Nếu lần cập nhật sau đó cũng thất bại, lần thử kế tiếp vẫn dùng ID và nội dung gần nhất đã xác nhận.

Module entry của hai form có 337 module phụ thuộc khi bundle. Không module nào nhập Angular hoặc Ionic Angular lúc chạy. Cờ `standaloneManagementEditorsEnabled` còn tắt trong lần kiểm module riêng.

## Điều hướng và xác nhận giao dịch

| Luồng | Hành vi cần giữ | Kết quả trước khi thử APK |
| --- | --- | --- |
| Nhấn Back ngoài form đang sửa | Chờ chọn Ở lại hoặc bỏ bản nháp. Giữ nguyên URL trong lúc chờ. | Chrome giữ giá trị và URL sau khi hủy. Lần Back thứ hai đưa người dùng về đúng danh sách. |
| Trở về dòng đã mở | Giữ chuỗi tìm kiếm và đưa focus về dòng nguồn. | Kịch bản mở danh mục từ URL có query và fragment kiểm cả focus lẫn bộ lọc. |
| Mở form khi Ionic đang chạy | Guard của Router dùng cùng quyết định với màn Rust. | Vào qua Giáo án, giữ bản nháp khi hủy và xác nhận rời màn ở lần sau. |
| Thay trang lúc form còn tải | Chỉ trang còn hoạt động mới được xác nhận URL và nhận thao tác. | Phép kiểm giữ một lần mở đang chờ. Trang thay thế mở thành công. Trang cũ không ghi lịch sử. |
| Lưu nguyên liệu qua phản hồi bị mất | Kiểm UUID, nội dung đã ghi và thế hệ đăng nhập trước khi thử lại. | SQLite cho một dòng sau lần thử thứ hai. Trùng UUID khác nội dung hoặc đổi phiên đều chặn ghi. |
| Tạo mới và cập nhật từ màn AI | Chỉ cập nhật dòng có sẵn mới tăng bộ đếm thay đổi dinh dưỡng. | Kiểm cả trường hợp cập nhật nguyên liệu cũ từ form mới. Dữ liệu đọc muộn của A không ghi vào cache của B. |
| Áp dụng nhiều nguyên liệu AI | Đưa đúng các dòng vừa tạo vào cache theo thứ tự giao dịch. | Phép kiểm đã tái hiện thứ tự đảo ngược rồi xác nhận bản sửa giữ thứ tự các UUID vừa tạo. |

Hai kịch bản trình duyệt chạy trên cây `f26a7e725e601d73a089399b36f38b9cb166dd39`.
Danh mục và hai trình sửa đều kết thúc với 0 lỗi console.
Phép kiểm mở thẳng cả hai form và đường `dish/new?mode=ai` không tải gói Angular.
Kịch bản đi qua giao diện thật với tài khoản mẫu và phản hồi native/Groq mô phỏng.

Sau bản xuất đó, phép kiểm SQLite tái hiện thêm một trường hợp mất phản hồi khi áp dụng nguyên liệu AI trước lúc lưu món.
Lần thử lại giữ các UUID của lần trước. Chỉ dòng khớp cả UUID, dữ liệu và nguồn AI mới được báo về cache.
Nguyên liệu cũ cùng tên vẫn nằm trong công thức. Cache chỉ nhận các UUID mới do lần áp dụng đó tạo.
Hai trường hợp mới từng thất bại rồi chạy thành công. Cả bốn tập kiểm nhẹ có 13 ca đạt.

Ứng dụng giữ thuật toán form trong Rust. Cầu nối trình duyệt điều phối lịch sử, vòng đời Ionic và phản hồi đã ghi vào SQLite.
Thư mục kiểm thử cục bộ là `/private/tmp/healthmate-management-editor-shell-qa`. Bản kê mã là `freeze-inputs.sha256`.
Driver Android ban đầu nằm ở `/private/tmp/healthmate-management-editors-qa/device.mjs`. Bộ nghiệm thu bên dưới lưu cả bản driver đã chạy.

## Hai trình sửa trên Android 17

Máy ảo ARM64 dùng API 37, trang nhớ 16 KiB và chế độ máy bay. Hai tài khoản thử có hồ sơ và SQLite riêng.
APK đối chứng dùng cây `f876a802`, SHA-256 bắt đầu bằng `61b1c300`. Cây cuối `0fc516de` tạo APK có SHA-256 bắt đầu bằng `b87ae394`.
Khi mở trực tiếp, mỗi trình sửa gọi hàm khởi tạo WASM một lần. Danh sách 128 và 124 tài nguyên tải về không chứa gói khởi động hoặc lõi Angular.

APK đầu `d808ac32` giữ đúng dữ liệu nhưng làm lệch bốn vùng giao diện. Các vùng nhập dinh dưỡng có phần bao cao 436 px thay vì hiển thị con trực tiếp.
Trường tên món cao tối thiểu 40 px thay vì 24 px. Bảng duyệt món AI dùng chiều cao mặc định của Ionic thay vì 95%.
Bảng gram nhận nhầm kiểu của trang sửa món. Hộp xác nhận còn vẽ viền focus quanh nút Ở lại sau khi nhấn Back.

Trên APK cuối, sáu cặp ảnh cho kết quả giống từng pixel sau khi giao diện ổn định.
Sáu trạng thái gồm lỗi nhập khi bàn phím mở, lỗi nhập khi bàn phím đóng, hai bảng duyệt AI, sửa gram và xác nhận bỏ bản nháp.
Phép so dùng cả vùng ứng dụng trong ảnh Android lẫn ảnh WebView. Máy ảo mở bàn phím thật và đặt focus vào ô tên nguyên liệu trống.
Hộp xác nhận nhận focus theo tên truy cập. Phím Tab đưa focus đến nút Ở lại với viền bàn phím.

Lần Back đầu giữ URL và tên món sau khi chọn Ở lại. Lần sau bỏ bản nháp và trả lại bộ lọc `QA Canh`.
Cả hai APK lưu món hai phần với đúng 70 g nguyên liệu. Thử nghiệm dùng phản hồi Groq tổng hợp ở cầu nối và SQLite thật.

Khi driver giữ lại phản hồi ngay sau lần chèn nguyên liệu, bản đối chứng tạo hai UUID sau khi người dùng thử lại. APK cuối đọc lại đúng một UUID.
Khi mất phản hồi áp dụng đề xuất, lần thử lại giữ UUID đã ghi. Chỉ nút Lưu mới tạo món, với liên kết 80 g đến nguyên liệu đó.
Tài khoản B mở UUID của A và chỉ thấy form trống. Sau khi đăng nhập lại, A đọc được nguyên liệu đã lưu.

Thư mục bằng chứng là `capacitor-leptos-mobile-services/management-editors-history-api37` trong kho ảnh cục bộ của phiên.
`settled-comparison.json` lưu kết quả ảnh. `candidate-editor-receipts/report.json` lưu kết quả SQLite và các lần thử lại. Thư mục `initial-d808` giữ bằng chứng trước sửa.

Bộ thử Cài đặt dùng biểu mẫu Quản lý đối chứng để so hai cách mở Cài đặt. Bộ thử production mở thêm Cài đặt trên trình sửa Leptos đang nằm trong Ionic. Sau khi quay lại, tên nguyên liệu vẫn đúng. Khi người dùng sửa tên rồi quay lại lần nữa, biểu mẫu yêu cầu xác nhận. Phép thử chờ sự kiện `ionViewDidEnter` của Ionic trước khi nhập.

Phép kiểm phản hồi khác chủ chặn thao tác ghi từ lần đọc đầu tiên. Phép kiểm mất phản hồi dùng kết quả đọc đúng chủ. SQLite vẫn trống khi cổng từ chối lần ghi duy nhất.
