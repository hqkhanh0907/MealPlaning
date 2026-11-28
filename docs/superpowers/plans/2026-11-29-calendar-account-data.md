# Dữ liệu Lịch ăn theo tài khoản trên Android

## Phạm vi

Cổng `openCalendarData` cho Leptos đọc ngày, tuần, dinh dưỡng, thư viện và món gần đây. Cổng gọi các lệnh ghi đã có trong Rust. Lát này giữ route Calendar hiện hành để đối chiếu. Người điều phối ngày và tuần tiếp tục dùng `hydrateAndroidCalendar`.

## Nơi gọi và nguy cơ thay đổi

| Luồng                                                    | Trước                                                                      | Sau                                                                                         | Nguy cơ và phép đối chiếu                                                                                 |
| -------------------------------------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| CalendarStore đọc ngày                                   | Đọc ngày đã chọn. Nếu thiếu, store tạo ngày rồi đọc lại.                   | Cổng tách `day` và `getOrCreateDay`.                                                        | Kiểm lần đọc trống không tạo hàng. Hai lần tạo đồng thời dùng khóa ngày và phiên.                         |
| CalendarStore đọc tuần                                   | Đọc khoảng ngày bao gồm hai đầu. Repository chỉ trả ngày có dữ liệu.       | Rust vẫn đọc snapshot tuần. Bộ điều phối điền bảy hàng.                                     | So sánh ngày khuyết, thứ tự ngày và chuyển ngày trong lúc đọc.                                            |
| DashboardStore và CalendarPage đọc kế hoạch              | Giữ món chờ, thứ tự các món, snapshot bữa đã ghi và ngày của lịch.         | Hai wrapper Angular dùng chung lớp truy vấn với Calendar độc lập.                           | Các bộ kiểm thử ngày và món hiện có tiếp tục chạy.                                                        |
| CalendarPage mở bộ chọn                                  | Trang gọi `listRecentLoggedDishes(20)`. CalendarStore mặc định lấy 20 món. | Cổng Calendar mặc định 20. Android gọi `listRecentLogged`.                                  | So sánh thứ tự và giới hạn ngay trong tab Gần đây.                                                        |
| PlannedDishRepository đọc món gần đây trực tiếp          | Mặc định 30. Nhóm theo dish_id. Sắp giảm dần theo MAX(completed_at).       | Câu SQL Rust giữ cùng bộ lọc, thứ tự và dinh dưỡng mỗi phần.                                | Kiểm món lặp, hai món trùng thời gian, món chỉ lên lịch và giới hạn 0 hoặc âm.                            |
| DishStore và bộ chọn đọc thư viện                        | RecipeData trả thông tin mỗi khẩu phần. Danh sách sắp theo tên với NOCASE. | Cổng dùng `listDishes` đã có và dùng cùng phép chia theo số phần khi đọc cục bộ.            | Kiểm món hai phần và các giá trị dinh dưỡng có phần thập phân.                                            |
| NutritionStore và DashboardStore đọc tổng ngày           | Cộng cả món theo lịch và món đã ghi. Món đã ghi dùng snapshot.             | Đọc tổng ngày qua Rust hoặc cùng câu SQL dự phòng.                                          | Kiểm khẩu phần 1,5, xóa và hoàn tác trong giao dịch đang mở.                                              |
| Calendar ghi món, di chuyển, xóa, hoàn tác hoặc sao chép | Native xác nhận danh tính, thế hệ và loại receipt theo thao tác.           | Cổng dùng cùng MealDataPort. Rust UI giữ nguyên object để hoàn tác.                         | Lỗi không xác định sau ghi không kích hoạt ghi lần hai. Receipt sao chép hoặc khác phiên phải bị từ chối. |
| PhotoMealRepository lưu trong giao dịch cha              | Các thao tác món thấy dữ liệu tạm và hoàn tác cùng giao dịch cha.          | Angular và cổng Calendar dùng chung writer trong cùng document, database và phiên.          | Lỗi cuối giao dịch hoàn tác toàn bộ thay đổi bữa; không gọi JNI cho bản ghi chưa commit.                  |
| Seed cục bộ và Angular bootstrap                         | Xác nhận schema và quyền sở hữu trước khi dùng SQLite.                     | Dùng lại instance cùng binding, kiểm lại kết nối đã đóng và tạo instance mới khi đổi phiên. | Các ca reopen, retry và đổi chủ giữ nguyên. Kiểm riêng savepoint khi Calendar mượn một writer vật lý.     |

## Khác biệt cần giữ khi chuyển truy vấn

Repository gốc lọc `is_completed = 1` và chỉ sắp theo thời gian hoàn tất. Khi hai món trùng thời gian, SQL cũ không quy định thứ tự phụ. Truy vấn Rust chuyên cho Android giữ nguyên điều đó. Hàm `recent_dishes` cũ của store Rust còn sắp theo tên và bỏ timestamp null. Caller hiện có của hàm đó giữ nguyên hành vi.

Snapshot lưu số, null và timestamp từ SQLite. Khi kiểm, so số theo giá trị JavaScript; giữ nguyên thứ tự mảng và so mọi tên cột. Các thao tác đọc không lập lịch đồng bộ.

## Bằng chứng

- Oracle lấy đúng mã `PlannedDishRepository` tại commit `eec67655` rồi thực thi với SQLite. So sáu ca với dispatcher Rust, gồm giới hạn 30, 20, 2, 0, âm và số lẻ.
- Trước khi thêm lệnh native, oracle thất bại với lỗi `Expected planned dish id`. Sau thay đổi, phần so sánh từng hàng và từng cột đạt.
- Chrome Headless chạy đạt 112 kiểm thử cho cổng Calendar và các caller liên quan. Bộ đọc Rust và năm bộ kiểm thử liên quan chạy đạt 20 kiểm thử.
- Bundler duyệt 53 module từ cổng Calendar độc lập. Không có import runtime Angular hoặc Ionic Angular trong đồ thị.
- Phép kiểm trên Android bên dưới dùng đường vào Lịch ăn đang phát hành trong bản thử nội bộ. Route standalone sẽ có lượt nghiệm thu riêng.

## Android 17

Hai APK cài sạch trên cùng máy ảo ARM64 API 37, trang nhớ 16 KiB. Cả hai dùng tài khoản giả, cùng danh mục và cùng ngày địa phương. Thiết bị ở chế độ máy bay.

Bản đối chứng có SHA-256 `41d42566b520dd160be4b78533374f12b5544612e6bb3b983077e71816e71eae`. Bản ứng viên từ tree `99eecb67f4d4fc168bdcf80670dac54f907ecb13` có SHA-256 `56ea79b533b03ffe470f80917b20345a97a065d325bd49fbf0b0d070539f03a2`.

Trên cả hai bản, tab Gần đây hiển thị đúng 20 tên và cùng thứ tự với SQLite. Món có hai lần ghi chỉ xuất hiện một lần. Bản ứng viên gọi Rust đúng một lần. Bản đối chứng không gọi endpoint mới. Ảnh của bộ chọn giống từng pixel trong vùng ứng dụng 720 × 1180.

Driver mở giao dịch thật và ghi một món có thời gian hoàn thành mới hơn. Trước commit, tab Gần đây hiển thị món này đầu tiên và một kết nối đọc độc lập vẫn thấy món chưa ghi. Cả hai bản đọc từ writer trong trường hợp đó. Sau rollback, thứ tự và phiên bản chờ đồng bộ trở về giá trị ban đầu.

Các báo cáo `recent-comparison.json` và `baseline-profile/recent.json`, `candidate-profile/recent.json` nằm trong thư mục visualization `capacitor-leptos-mobile-services/calendar-recent-ai-workout-api37`.
