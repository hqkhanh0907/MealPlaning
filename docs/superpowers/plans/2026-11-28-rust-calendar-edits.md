# Sửa, hoàn tác và sao chép bữa trong Lịch ăn

| Luồng và điểm gọi | Hành vi của repository Angular | Điểm tái sử dụng và rủi ro |
|---|---|---|
| CalendarPage xóa qua CalendarStore.deleteDish | Đọc hàng gốc, sửa thứ tự trùng, xóa và trả bản chụp trong cùng giao dịch. Thiếu hàng trả null. | calendar::delete đã có thuật toán thứ tự. Chuyển phần thân vào giao dịch của bên gọi, đặt guard trước lần ghi đầu tiên. |
| Nút Hoàn tác gọi CalendarStore.restoreDish | Chỉ dời các hàng sau khi vị trí cũ có người dùng. Chèn lại ID, dấu thời gian và toàn bộ dinh dưỡng cũ. | calendar::restore_deleted kiểm toàn bộ trường của bản ghi. TypeScript ghi 13 cột xác định và trả lại bản chụp đầu vào. |
| Chuyển qua CalendarStore.moveDish | Đặt vị trí cuối ô đích, kể cả khi chuyển trong cùng ô. Thiếu ID vẫn chạy UPDATE. | Dùng calendar::move_to_slot trong giao dịch IMMEDIATE, giữ guard và lịch sau commit của UPDATE không khớp hàng nào. |
| CalendarPage sao chép một món sang ngày khác | Đọc món nguồn, tạo ngày đích khi cần, sau đó mở giao dịch riêng để thêm hàng mới. | calendar::copy_to_date gộp hai lần ghi thành một giao dịch. Cần dùng getOrCreateDay rồi addToDayMeal để giữ ngày khi bước thêm lỗi. |
| Nút Sao chép từ hôm qua | Không tạo ngày đích khi nguồn rỗng. Có bất kỳ món nào ở đích thì bỏ qua. | calendar::copy_to_empty_day dùng bộ tạo ô khác. Angular bỏ qua ô đích thiếu, giữ giờ và trạng thái của món nguồn. |
| Sao chép tuần | Cả tuần dùng một giao dịch. Mỗi ngày đọc nguồn tại lúc xử lý, giữ món đã ăn, tạo bản dự kiến mới cho cả món đã ăn và món dự kiến. | calendar::copy_week đọc trước cả bảy ngày. Hai khoảng trùng nhau có thể cho kết quả khác nhau. Kiểm số món và số ngày có món thêm. |
| Áp dụng kế hoạch AI qua replaceCurrentDatePlan | Danh sách rỗng trả 0. Với danh sách có món, xóa riêng món dự kiến rồi thêm vào đúng ô trong một giao dịch. | calendar::replace_plan_in có thể tạo ô thiếu. Angular báo lỗi nếu thiếu ô và hoàn tác cả việc xóa món cũ. |

Màn Lịch ăn giữ thời hạn của nút Hoàn tác và cập nhật giao diện sau khi repository trả kết quả. Ghi ảnh dùng addToDateMealType rồi markCompleted. Luồng ảnh không gọi ba thao tác xóa, khôi phục và chuyển ô.

| Nhóm | Phép kiểm |
|---|---|
| Xóa, hoàn tác và chuyển ô | Đối chiếu cùng cơ sở dữ liệu với PlannedDishRepository tại `367cef88`. So bản chụp trả về, toàn bộ hàng, số thứ tự, guard, pending và change_version. |
| Sao chép đơn lẻ | Kiểm ID mới, nguồn thiếu, đích thiếu ô, lỗi sau khi tạo ngày và dinh dưỡng của món đã ăn. |
| Sao chép ngày và tuần | Kiểm nguồn rỗng, đích có món, tuần trùng ngày, thứ tự nguồn hòa, bỏ qua ô thiếu và rollback muộn. |
| Kế hoạch AI | Kiểm giữ món đã ăn, danh sách rỗng, lỗi món ở cuối, ô thiếu và toàn bộ thứ tự sau khi thay thế. |

Nhóm đầu dùng ba lệnh trên MealPlanMeals là `deletePlannedDish`, `restorePlannedDish` và `movePlannedDish`. Các nhóm sao chép và kế hoạch AI tiếp tục đi qua repository hiện tại trong lát này.

## Kết quả trên SQLite

Chạy `MEAL_EDIT_ORACLE_REVISION=367cef88 cargo test --locked --manifest-path crates/healthmate-capacitor/Cargo.toml --test meal_edit`. Bốn ca Rust đạt. Bộ so sánh chạy 19 thao tác xóa, chuyển và hoàn tác. Cả 13 cột, số lần đặt guard, lịch sau commit và change_version khớp với Angular.

Hai lần xóa đồng thời trả một bản chụp và một kết quả null. Chỉ một lần đặt guard. Xóa ID thiếu vẫn trả null khi kết nối khác đang ghi ở chế độ WAL.

Một bản chụp cục bộ có thể chứa vị trí 1,5 vì SQLite cho phép ghi số thực vào cột INTEGER. Oracle đã tái hiện trường hợp Angular khôi phục rồi xóa được hàng này. Đường repository Rust giữ phép tính Number của Angular. Điểm vào calendar::delete cũ vẫn dùng vị trí nguyên như trước. Giao thức đồng bộ vẫn yêu cầu vị trí nguyên.

Phép kiểm riêng khóa 13 hành vi Angular cho lượt sao chép và thay kế hoạch tiếp theo. Khi hai khoảng tuần trùng nhau, ngày đích đầu tiên trở thành nguồn cho ngày kế tiếp. Fixture hai món cho kết quả 14 lượt sao chép trên 7 ngày. Một lỗi ở ngày cuối hủy cả tuần. Cùng lỗi khi sao chép một món giữ ngày và bốn ô của giao dịch đầu.

Lệnh `cargo test --locked --manifest-path crates/healthmate-capacitor/Cargo.toml --test meal_edit --test calendar` đạt với nhánh TypeScript đang dùng. Clippy đạt với `-D warnings`. Ba ca `healthmate-store --test nutrition_journey` cũng đạt.

## Giữ bản chụp khi mất xác nhận sau commit

Trước khi sửa, giao dịch xóa có thể thành công nhưng lượt đọc phiên sau đó thất bại. Màn Lịch ăn không nhận được bản chụp để hiện nút Hoàn tác.

Native trả chủ, thế hệ phiên và bản chụp dưới khóa của kho phiên. Nếu lần đọc xác nhận sau commit mất phản hồi, kho bữa dùng biên nhận này khi phiên cục bộ vẫn khớp. Nếu kho phiên báo đã thu hồi hoặc trả chủ hay thế hệ khác, kho bữa từ chối kết quả.

Kho bữa gắn bản chụp với phiên đã xóa. Nếu các lần đọc tiếp tục mất phản hồi, Hoàn tác gửi biên nhận cùng yêu cầu khôi phục. Native kiểm lại chủ, thế hệ và quyền ngay trước khi ghi. Lỗi kiểm tra phiên không làm chạy lại lệnh xóa. Bản chụp dùng cùng thời hạn với nút Hoàn tác hiện tại.

Hai ca hồi quy của `meal-edit-data.spec.ts` tái hiện lỗi trên mã trước sửa. Sau sửa, ca mất kết nối xác nhận vẫn khôi phục đúng một lần. Ca đổi chủ hoặc đổi thế hệ từ chối bản chụp và thao tác khôi phục. Bộ Chrome gồm bữa ăn, kế hoạch ngày, hồ sơ, danh mục và repository đạt 56/56.

Khi xóa bên trong giao dịch SQLite đang mở, repository đọc phiên native trước lần ghi cục bộ và giữ thông tin đó với bản chụp. Khi hoàn tác trong giao dịch ngoài, repository đọc lại kho phiên trước khi ghi trên cùng kết nối. Nếu người dùng đăng nhập lại hoặc đăng xuất trong lúc WebView còn giữ thế hệ cũ, thao tác dừng trước lần ghi. Phép thử mới tái hiện lỗi trước sửa. Sau sửa, 57/57 ca Chrome đạt.

APK `f3f0ccb50cabb06f9756957538030360e511a32687aadaab2a1588dc32458eba` chứng minh đường native thông thường trên Android 17. Nút Hoàn tác khôi phục đúng UUID, giờ đã ăn, khẩu phần và dinh dưỡng sau ba lượt đọc phiên mất phản hồi. Native ghi đúng một lần cho mỗi thao tác chuyển, xóa và hoàn tác. [Bằng chứng của đường native thông thường](</Users/khanhhuynh/.codex/visualizations/2026/11/28/01a220fb-eea4-7783-9fa4-e52500fb4c33/capacitor-leptos-mobile-services/profile-dashboard-meals-api37/candidate/meal-edit-undo/result.json>).

Trên APK `5328684a86750efa8136775fdcef2918392a073cad2d961ecb06582ea428f49e`, đường ghi thông thường đạt lại cùng phép kiểm. Bộ kiểm giữ giao dịch ứng dụng mở qua nút sao chép tuần, rồi nhấn xóa trên Lịch ăn. Hai ca dùng kho phiên thật để đăng nhập lại cùng tài khoản hoặc đăng xuất. Trong cả hai, WebView còn giữ phiên cũ. Nút Hoàn tác đọc kho phiên, dừng trước SQL và không gọi native apply. Khi giao dịch ngoài rollback, hàng ban đầu còn nguyên.
