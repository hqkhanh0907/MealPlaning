# Ghi nguyên liệu qua Rust

| Nơi gọi                                                      | Trước                                                                               | Sau và phép kiểm                                                                            |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| IngredientEditPage và IngredientStore.add                    | Tạo UUID v4, ghi tám trường, đọc lại hàng mới.                                      | Rust dùng UUID mà repository cấp. So giá trị trả về, nguồn và timestamp trên cùng fixture.  |
| IngredientEditPage, gợi ý AI và IngredientStore.edit         | Kiểm ID tồn tại trước khi kiểm khóa. Bỏ qua source đầu vào.                         | Rust giữ thứ tự lỗi, luôn đặt source thành manual và cập nhật timestamp. Thử cả patch rỗng. |
| ManagementPage, IngredientEditPage và IngredientStore.remove | SQLite bảo vệ nguyên liệu đang dùng. Xóa ID thiếu vẫn đi qua bước lên lịch đồng bộ. | So lỗi khóa ngoại, kiểm trước ghi và trạng thái hàng sau lệnh.                              |
| DishAutofillApplier và PhotoMealRepository                   | Chèn nguyên liệu trong giao dịch đang ghi món.                                      | Giữ kết nối của giao dịch. Thử rollback khi lệnh sau thất bại.                              |
| SeedLoader                                                   | Nạp hoặc cập nhật seed bằng câu SQL riêng.                                          | Kiểm việc sửa nguyên liệu nguồn db chuyển thành manual.                                     |

Oracle nạp nguyên văn IngredientRepository từ commit `367cef88`, Git blob `b64ba94ea17a13c5346ad330234e1d6ea31a8e06`. SQLite bắt đầu từ schema ứng dụng và một bộ dữ liệu thử mới.

## Kết quả

Lệnh `CATALOG_WRITE_ORACLE_REVISION=367cef88 cargo test --locked --manifest-path crates/healthmate-capacitor/Cargo.toml --test catalog_write` đạt ba ca.

Oracle so 19 tình huống, gồm 9 kết quả thành công và 10 lỗi. Rust khớp hàng trả về, hàng đã lưu, UUID và thời gian UTC do SQLite tạo.

Bản sửa rỗng ghi nguồn manual và tăng change_version một lần. Xóa ID không tồn tại vẫn kiểm trước ghi và báo cần lên lịch đồng bộ. SQLite tăng change_version bằng 0 trong trường hợp này.

Mã ID không tồn tại được kiểm trước khóa sai trong bản sửa. Khi SQLite chặn xóa vì khóa ngoại, nguyên liệu đang dùng vẫn còn nguyên.

Ca ép lỗi khi cập nhật xác nhận rollback cả dữ liệu lẫn change_version. Hai bản sửa cạnh tranh trên hai trường khác nhau đều giữ kết quả.

Ba ca đối chứng `healthmate-store --test nutrition_journey` đạt. Clippy đạt với `-D warnings`. Bộ kiểm Angular của repository và luồng ảnh đạt 22 ca.

Trên Android 17, màn Quản lý gọi ba lệnh Rust để thêm nguyên liệu, sửa từ 91 lên 99,5 kcal và xóa. SQLite giữ UUID và ngày tạo sau khi sửa. Đăng nhập tài khoản khác không thấy nguyên liệu này. Sau khi xóa, truy vấn trên tài khoản gốc trả về không hàng.

WebView đang mở với phiên cũ cũng thử lưu sau khi cùng chủ đăng nhập lại. Ứng dụng kiểm phiên rồi dừng trước khi gửi lệnh ghi. Một lượt riêng thử gửi mã phiên cũ sau khi đổi chủ. Cả hai lượt đều giữ nguyên 99,5 kcal.

APK ARM64 có SHA-256 `70da3ea149f12aa190177864909930547b1923b2fdb5663f8b278a83579a7bc9`. Màn hình chạy ngoại tuyến với tài khoản thử. Số liệu dựa trên lời gọi native và hàng SQLite. [Kết quả thiết bị](/Users/khanhhuynh/.codex/visualizations/2026/11/28/01a220fb-eea4-7783-9fa4-e52500fb4c33/capacitor-leptos-ingredient-writes/result.json)
