# Danh mục Quản lý trên Android

## Phạm vi

Lát này chuyển riêng đường `/tabs/management` của người đã đăng nhập. Hai trình sửa nguyên liệu và món ăn vẫn đi qua Router và guard chống mất dữ liệu. Khi quay lại, danh mục đọc lại SQLite cho tab và câu tìm kiếm hiện tại.

## Nơi gọi và hành vi đối chiếu

| Luồng                                 | Trước                                                                                                   | Sau và điểm cần kiểm                                                                       |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Mở Quản lý hoặc quay lại từ Cài đặt   | Hiện Nguyên liệu ở lần mở đầu tiên.                                                                     | Rust giữ tab, bộ lọc và hai câu tìm kiếm riêng trong phiên của document.                   |
| Chọn tab, tìm kiếm hoặc thử lại       | IngredientStore và DishStore gọi list hoặc search.                                                      | Cùng lệnh native và cùng SQL dự phòng. Kết quả cũ đến muộn không thay danh sách mới.       |
| Lọc nhóm nguyên liệu                  | Bộ lọc hoạt động sau tìm kiếm SQLite; danh sách dùng đúng nhãn nhóm và huy hiệu.                        | Dùng renderer Leptos của danh mục hiện có.                                                 |
| Tạo hoặc sửa                          | Nguyên liệu mở form ngay. Nút thêm món mở lựa chọn thủ công hoặc AI.                                    | Giữ bốn đường editor, tham số mode=ai, và hành vi hủy form chưa lưu.                       |
| Tuỳ chọn và xác nhận xóa              | Đếm liên kết trước khi xóa. Nguyên liệu đang dùng dẫn sang tab Món ăn; món đang được lên lịch chỉ đóng. | Kiểm hai trạng thái chặn, nút hủy, xóa đúng một lần và xử lý khi tài khoản đổi.            |
| Xóa thành công                        | Loại đúng hàng; xóa món cập nhật revision của DishStore.                                                | Báo thay đổi sau commit. Tải lại danh sách và đếm lại liên kết sau khi quay lại từ editor. |
| Calendar và các caller của repository | Dùng cùng query nguyên liệu, món, số phần và thứ tự NOCASE.                                             | Giữ API cùng transaction/writer và độ chính xác macro đã kiểm của Calendar.                |
| Quay lại hệ điều hành                 | Có thể đang mở menu tạo, sheet tùy chọn, hoặc hộp xác nhận.                                             | Đóng lớp đang mở trước khi rời tab. Giữ tên, vai trò và thứ tự nút như bản gốc.            |

## Trình tự kiểm tra

1. Chạy lại kiểm thử ManagementPage hiện tại và các phép đối chiếu giao diện đang có.
2. So sánh nút thật, truy vấn, đường dẫn editor, số liên kết và thay đổi SQLite giữa hai host.
3. Kiểm thay phiên, quyền đã thu hồi, phản hồi tìm kiếm đến muộn và hủy trước khi xác nhận.
4. Đo hai APK có chứng thực SHA trên Android 17 trước khi bật route.

## Kiểm tra trước tích hợp shell

Bộ kiểm thử ManagementPage gốc chạy đạt 13/13 trước khi thêm controller. Phép thử đầu tiên của controller thất bại vì WASM chưa có export. Sau khi nối renderer, so sánh DOM phát hiện khoảng trắng giữa các nút trong hộp xác nhận khác bản gốc. Kiểm thử Router cũng phát hiện một lần detach sau dispose. Bản sửa đã bao phủ cả hai trường hợp.

Chrome Headless chạy đạt 49/49 ca với Rust 1.100.1, WASM thật và SQLite. Bộ so sánh chạy trang Angular gốc bên cạnh panel độc lập. Ca Router mở cả hai form, giữ bản nháp sau khi hủy rời màn, lưu số phần và trở lại danh sách. Dòng công thức đổi từ 50 sang 25 kcal/phần. Xóa tiếp theo cập nhật bộ đếm đúng một lần.

Phép thử vòng đời giữ phản hồi cũ trong khi người dùng tìm từ khóa khác, đổi tài khoản hoặc đóng hộp xác nhận. Bộ xác nhận đợi số liên kết trước khi cho phép xóa. Nếu người dùng bấm hai lần khi lần đầu đang ghi, chỉ một yêu cầu đến kho.

Bundler duyệt 96 module từ `standalone/panel.ts`. Không module nào nhập runtime Angular hay Ionic Angular. Cờ `standaloneManagementEnabled` hiện tắt. APK trực tiếp vào Quản lý và Back vật lý vẫn chờ tích hợp trong shell chung.

Rescue tái hiện việc SQLite đã xóa món nhưng phản hồi mất trên đường về. Sau khi người dùng tải lại, danh sách Rust và cache Angular từng cho kết quả khác nhau. Bản sửa giữ ID và kiểm đúng hàng trong tài khoản hiện tại. Nếu hàng đã mất, store bỏ hàng và tăng revision một lần. Nếu phép kiểm lỗi, lần xác nhận kế tiếp yêu cầu đọc lại. Phép thử xác nhận chỉ một DELETE đi tới SQLite.

WASM release qua Clippy với `-D warnings`. Các tệp TypeScript của lát này qua ESLint với `--max-warnings=0`.

Nếu kho báo thiếu phiên, panel đọc lại danh tính từ vault. Ca thử giữ nút tải lại sau một lỗi đọc tạm thời. Khi vault xác nhận đã đăng xuất, panel đóng danh sách của tài khoản đó.

## Kết quả thiết bị Android 17

Máy thử `emulator-5734` chạy API 37, ARM64, bật chế độ máy bay. Tài khoản thử có hồ sơ và danh mục đã tạo xong.

| Quan sát trên thiết bị | Đối chứng f2b727bc | Ứng viên 5494c707 | Bản sửa ef43f758 |
| --- | --- | --- | --- |
| Back khi mở menu tạo, tùy chọn và xác nhận | Giữ nguyên cả 6 lần | Đóng 6 lần | Giữ nguyên cả 6 lần |
| Bốn ảnh chụp vùng ứng dụng so với đối chứng | Mốc so sánh | 0 pixel RGB khác | 0 pixel RGB khác |
| Sửa công thức từ 2 thành 4 phần | 25 kcal mỗi phần | 25 kcal mỗi phần | 25 kcal mỗi phần |

Sáu lần nhấn Back gồm ba trạng thái trước khi vào form và ba trạng thái sau khi quay lại. Vùng ảnh so sánh là `[0,50,720,1230]`. Hai nét SVG của nút tạo tương ứng với mở và đóng. Nút đóng riêng và phím Escape vẫn hoạt động.

Quản lý mở trực tiếp và từ hai tab Tổng quan, Lịch ăn. Trên bản sửa, bộ theo dõi ghi một lần mở controller Rust. Trong 103 tài nguyên tải khi mở trực tiếp, không có gói chứa Angular core của APK. DOM không có thuộc tính `ng-version`.

SQLite giữ đúng số phần sau khi lưu và giữ nguyên các bữa ban đầu. Màn danh mục chặn xóa món đang dùng, cho hủy xóa và xóa đúng nguyên liệu khi xác nhận. Cổng dữ liệu từ chối yêu cầu đọc danh mục của chủ khác. Hai form trong lần đo này vẫn dùng host Angular.

SHA-256 của báo cáo so sánh cuối là `f7cb74e8d801ff89e163497aac0402f6eed370d8b69404604d3a097ab1bff7bf`. [Bộ bằng chứng, ảnh và nguồn tái hiện](/Users/khanhhuynh/.codex/visualizations/2026/11/28/01a220fb-eea4-7783-9fa4-e52500fb4c33/capacitor-leptos-mobile-services/standalone-management-settings-sync-api37/)

## Ghép danh mục vào shell Android

| Luồng | Trước khi ghép shell | Hành vi cần giữ |
| --- | --- | --- |
| Mở `/tabs/management` | Ionic khởi động Angular rồi nạp danh mục. | Chờ đúng hồ sơ và cơ sở dữ liệu. Giữ query và fragment. |
| Chọn danh mục từ Tổng quan hoặc Lịch ăn | Tab Quản lý có ô tìm kiếm, bộ lọc và dữ liệu theo tài khoản. | Giữ bộ lọc khi đổi tab, cập nhật đúng nút đang chọn. |
| Mở URL trình sửa | Router chọn form theo loại, UUID và tham số AI. | Chỉ đường danh mục dùng panel. Form tiếp tục dùng guard hiện hành. |
| Quay lại từ form chưa lưu | Hủy rời màn giữ tên đang nhập. Xác nhận bỏ mở lại danh mục. | Gắn lại cùng panel trong Ionic, giữ chuỗi tìm và đọc lại SQLite. |
| Hủy tài khoản hoặc chuyển người | Danh mục, phiếu xóa và form phải thuộc đúng phiên. | Hủy panel cũ, vô hiệu kết quả đến muộn và đối chiếu thế hệ trước khi gắn. |
| Xóa nguyên liệu hoặc món | Màn quản lý báo đúng UUID vừa xóa cho store liên quan. | Một lần cập nhật sau ghi thành công. Không tăng revision lần hai sau khi bàn giao Angular. |
| Settings và Tập luyện | Mỗi đích có lịch sử và nút Back riêng. | Chỉ bật cờ thử của danh mục. Giữ Cài đặt là màn đẩy, giữ bốn tab. |

Tệp `document.ts` điều phối chuyển tab và bàn giao sang Ionic. Rust chọn trang đang hiển thị và trạng thái của bốn nút tab.
`createManagementPanel` chỉ nạp khi cần mở danh mục. Một document giữ tối đa một panel trên cùng cặp chủ và thế hệ.
Các trình sửa nguyên liệu và món có đợt nghiệm thu riêng.

Trên gói Calendar đã phát hành, phép kiểm trực tiếp `/tabs/management` không tìm thấy panel độc lập.
Trên bản thử bật cờ, phần danh mục mở bằng Rust và không nạp hai gói Angular nhận diện từ thống kê build.
Sau khi tìm nguyên liệu, chuyển qua Lịch ăn và Tổng quan rồi quay lại vẫn giữ nguyên chuỗi tìm.
Trình sửa mới chạy trong Ionic. Hủy thoát giữ tên vừa nhập. Sau khi bỏ bản nháp, danh mục giữ bộ lọc cũ.
Đường dẫn có `mode=ai` mở đúng trình sửa món. Lượt tìm kiếm chậm không kéo màn hình trở lại sau khi đã đổi tab.
Khi vault thu hồi quyền lúc tìm kiếm, shell đóng danh mục và mở màn Đăng nhập.

Một lỗi chỉ xuất hiện khi chạy gói production. Đổi tên trên cùng phần tử `ion-icon` gây lỗi watcher và giữ hình dấu cộng.
Bản sửa tạo hai phần tử có tên biểu tượng cố định. Phép kiểm đọc đường SVG của hình dấu cộng và hình đóng.
Kịch bản sau sửa kết thúc với 0 lỗi console. Bản thử bật cờ trong thư mục xuất riêng để so sánh APK.

Trên Android 17, bản đối chứng `f2b727bc` giữ menu tạo, menu tùy chọn và hộp xác nhận sau khi nhấn Back.
Điều này đúng cả trước và sau khi quay từ trình sửa món, tổng cộng sáu trường hợp.
Ứng viên `5494c707` đóng cả sáu hộp. Bốn ảnh của ứng viên vẫn khớp từng pixel trong vùng ứng dụng.
Phép kiểm trình duyệt cũng tái hiện lỗi trên bản cũ. Kịch bản kiểm riêng nút Hủy để giữ đường đóng hộp bằng thao tác trực tiếp.

Trên ứng viên cuối, cả sáu lần Back có cùng kết quả với bản đối chứng.
Kịch bản mở đúng nút trên mỗi APK rồi so cả dữ liệu đường SVG trong shadow root.
Nút mở mang hình dấu cộng. Sau một lần bấm, nhãn chuyển thành “Đóng menu tạo món” và hình chuyển thành dấu đóng.
[So sánh trực tiếp hai biểu tượng](</Users/khanhhuynh/.codex/visualizations/2026/11/28/01a220fb-eea4-7783-9fa4-e52500fb4c33/capacitor-leptos-mobile-services/standalone-management-settings-sync-api37/glyph-parity.json>).

Khi mở thẳng danh mục, máy ảo ghi nhận 103 tài nguyên và một lần gọi `openStandaloneManagement`.
Cả gói khởi động Angular và gói lõi Angular đều vắng mặt trong danh sách tải.
[Tài nguyên trên máy ảo và SHA của APK](</Users/khanhhuynh/.codex/visualizations/2026/11/28/01a220fb-eea4-7783-9fa4-e52500fb4c33/capacitor-leptos-mobile-services/standalone-management-settings-sync-api37/catalog-resource-proof.json>).
