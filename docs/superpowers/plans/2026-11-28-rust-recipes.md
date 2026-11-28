# Công thức món ăn trên Android

Mốc đối chứng là `023cbad4`. Màn Quản lý, Lịch ăn, trình sửa món, danh sách món dùng nguyên liệu và đường lưu bữa từ ảnh đều gọi cùng repository.

| Luồng | Trước | Sau | Có regression không |
|---|---|---|---|
| DishStore.load và search, bộ chọn món trong Lịch ăn | SQLite sắp tên bằng NOCASE. LIKE giữ ký tự mẫu % và _. Năm giá trị dinh dưỡng tính trên một khẩu phần. | Rust chạy cùng phép chiếu từ dish_with_totals. | Không được dùng phép tìm gần đúng hoặc bỏ dấu của nguyên liệu. |
| DishEditPage kiểm tên trước khi gọi AI | JavaScript bỏ khoảng trắng hai đầu. SQLite so LOWER(TRIM(name)) và trả món đầu tiên. | Giữ trim ở điểm vào và dùng phép so SQLite. | Phở và Pho phải tiếp tục khác nhau. |
| DishStore.fetchById, DishesUsingSheet và countReferences | Trả đủ trường, cả giá trị null. Thành phần sắp theo sort_order rồi rowid. Đếm cả món đã ăn trong Lịch ăn. | Rust đọc từ cùng cơ sở dữ liệu đã xác thực. | Danh sách món dùng nguyên liệu cần toàn bộ dinh dưỡng của món. |
| DishStore.addFromIngredients và edit | Ghi món và các liên kết trong một giao dịch. Sau commit mới đọc lại món. | Rust ghi nguyên tử và repository đọc lại sau commit. | Lỗi thành phần cuối hủy mọi thay đổi. Lỗi đọc sau commit vẫn giữ món đã ghi. |
| DishStore.remove và trang xóa món | SQLite áp quy tắc khóa ngoại, xóa liên kết khi xóa món thành công. | Dùng cùng khóa ngoại và biên nhận số lần ghi. | Lỗi do món còn trong lịch phải giữ món và liên kết. |
| Sửa món từ danh mục, AI hoặc tự tạo | Khi sửa, nguồn db thành custom. Các nguồn khác giữ nguyên. ID món giữ nguyên, mỗi liên kết mới có UUID mới. | Rust giữ quy tắc chuyển nguồn và thứ tự tùy chọn. | Hai liên kết cùng thứ tự vẫn giữ thứ tự nhập. |
| PhotoMealRepository.saveReview | Dùng ID ảnh có sẵn để lưu món. Cùng giao dịch còn tạo nguyên liệu và ghi bữa. | Khi có giao dịch ngoài, tiếp tục dùng đúng kết nối đang ghi. | Ghi riêng bằng kết nối thứ hai sẽ phá rollback và khả năng lưu lại cùng ảnh. |
| Áp dụng gợi ý nguyên liệu từ AI | DishStore.applyAutofillAtomic tạo nguyên liệu trước. Người dùng sửa biểu mẫu rồi mới lưu món. | Hai lần commit tiếp tục độc lập. | Nhấn áp dụng gợi ý chưa tạo món ăn. |
| Seed và đồng bộ | Seed đọc nguồn riêng. Đồng bộ ghi trực tiếp các bảng, giữ ID và quy tắc giao thức. | Lệnh repository chỉ xử lý lưu tay và đường ảnh đã nêu. | Giữ nguyên quy tắc và khóa ngoại của seed, import và sync. |

| Việc | Bằng chứng cần có |
|---|---|
| So bản cũ | Chạy repository Angular thật và Rust với hai cơ sở dữ liệu mới có cùng fixture. |
| Kiểm cạnh và lỗi | So từng trường, thứ tự, UUID, thời gian, số lần hẹn đồng bộ, phiên bản và rollback. |
| Nối Android | Kiểm đổi chủ, đổi thế hệ, writer đang mở và mất phản hồi sau commit. |
| Nghiệm thu | Chạy bộ kiểm Rust, Angular và luồng tạo, sửa, xóa trên Android 17. |

## Kết quả SQLite và WebView

Phép đối chiếu chạy 31 tình huống trên repository Angular tại `023cbad4` và đường gọi Android mới. Mỗi bước so kết quả, lỗi, hai bảng công thức, số lần hẹn đồng bộ và phiên bản dữ liệu.

Hai ca bắt được sai lệch trước khi sửa. Một thứ tự nguyên liệu bằng NaN phải làm SQLite từ chối và hủy giao dịch. Đổi tên hiển thị trong lúc tải danh sách phải giữ kết quả của cùng tài khoản và thế hệ.

Món nguồn db thành custom sau khi sửa. Món nguồn AI giữ nguồn AI. Cả hai bản giữ ID liên kết mới, thứ tự hòa, số gram lẻ và dinh dưỡng cho mỗi khẩu phần.

Nếu lần đọc sau commit lỗi, món và thành phần vẫn tồn tại. Khi lưu ảnh trong giao dịch ngoài, rollback hủy cả món và thành phần. Codex Rescue đã đối chiếu riêng đường ghi, ranh giới giao dịch và phản hồi đến muộn.

Lệnh đối chiếu là `RECIPE_ORACLE_REVISION=023cbad4 cargo test --locked --manifest-path crates/healthmate-capacitor/Cargo.toml --test recipes -- --include-ignored`.

## Kết quả Android 17

Hai APK dùng cùng tài khoản mới trên máy giả lập API 37. Bộ kiểm đi qua biểu mẫu Quản lý để tạo món với 80 g nguyên liệu và hai khẩu phần. SQLite trả 40 kcal mỗi phần.

Đổi tên và tăng lên bốn khẩu phần cho 20 kcal mỗi phần. Xóa món qua hộp xác nhận cũng xóa liên kết nguyên liệu. Các món đang có trong Lịch ăn giữ nguyên.

WebView của bản Rust gọi `insertRecipe`, `updateRecipe`, `countPlannedDishReferences` và `deleteRecipe`. Trên cả ba ảnh tạo, sửa và xác nhận xóa, toàn bộ vùng ứng dụng trùng từng pixel. [Dữ liệu và phép so ảnh](</Users/khanhhuynh/.codex/visualizations/2026/11/28/01a220fb-eea4-7783-9fa4-e52500fb4c33/capacitor-leptos-recipes/android-api37/comparison.json>).
