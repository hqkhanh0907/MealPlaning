# Sao chép và thay kế hoạch trong Lịch ăn

Angular tại `367cef88` là bản đối chứng. Hai cơ sở dữ liệu mới nhận cùng fixture và cùng chuỗi thao tác. Bảng dưới ghi hành vi cần giữ trên Android.

| Luồng | Trước | Sau | Có regression không |
|---|---|---|---|
| CalendarPage sao chép một món qua CalendarStore.copyToDate | Đọc nguồn, tạo ngày, thêm món trong giao dịch riêng. | Rust đọc nguồn. Repository giữ hai giao dịch và kiểm phiên giữa các bước. | Gộp giao dịch sẽ xóa cả ngày khi thêm món lỗi. |
| CalendarStore.copyFromYesterday | Nguồn rỗng hoặc đích có món trả 0. Bỏ qua ô đích thiếu. | Rust đọc và sao chép theo ô tương ứng. | Món mới phải bỏ giờ đã ăn và cả năm giá trị dinh dưỡng. |
| CalendarStore.copyPreviousWeek | Một giao dịch cho cả tuần. Mỗi ngày thấy các thay đổi trước đó trong giao dịch. | Rust xử lý ngày theo cùng thứ tự. | Đọc trước cả tuần làm sai số lượng khi hai khoảng trùng nhau. |
| CalendarPage áp dụng gợi ý qua CalendarStore.replaceCurrentDatePlan | Xóa món dự kiến, giữ món đã ăn, thêm món theo thứ tự đầu vào. | Rust dùng đúng các ô đang có. | Tạo lại ô thiếu làm mất lỗi cũ. Lỗi món cuối phải hủy toàn bộ thay đổi. |
| Giao dịch đang mở qua Database | Ghi bằng kết nối hiện tại, đặt lịch một lần cho giao dịch ngoài. | Repository dùng cùng kết nối cho thao tác lồng. | Mở thêm writer có thể khóa SQLite hoặc phá rollback. |
| Đồng bộ, báo số lượng và đổi tài khoản | Chỉ hẹn đồng bộ sau khi commit. Lệnh đọc hoặc thao tác rỗng không đặt guard. | Native trả số lượng và thông tin phiên cùng kết quả. | Chạy lại thao tác đã commit có thể sao chép hai lần. |

| Việc | Phép kiểm |
|---|---|
| Khóa hành vi trước khi chuyển | Chạy lại từng hành vi Angular, gồm lỗi muộn, ô thiếu, thứ tự trùng và tuần chồng lấn. |
| Chuyển đường ghi Android | So kết quả, hàng SQLite, khóa ngoại, thời gian, số lần đặt lịch và thay đổi phiên bản đồng bộ. |
| Kiểm các điểm gọi | Chạy kiểm Rust, Angular, Codex Rescue và các thao tác Lịch ăn trên Android 17. |

## Kết quả đối chiếu SQLite

Trước khi nối Android, phép kiểm thất bại vì repository chưa gửi lệnh đọc món nguồn tới Rust. Sau khi nối, 13 tình huống cho cùng kết quả với Angular tại `367cef88`.

Phép kiểm dùng cơ sở dữ liệu riêng cho từng bản. Sau mỗi thao tác, nó so toàn bộ hàng của ba bảng, lỗi, số lượng, lịch đồng bộ và phiên bản dữ liệu. Nó đối chiếu liên kết giữa các UUID mới và định dạng thời gian SQLite.

Khi hai tuần chồng lấn, cả hai bản sao chép 14 món qua bảy ngày. Lỗi ở ngày cuối hủy cả tuần. Khi chỉ sao chép một món, cùng lỗi vẫn giữ ngày đích và bốn ô đã tạo.

Hai yêu cầu đồng thời sao chép vào cùng ngày rỗng chỉ tạo năm món một lần. Một yêu cầu khác đọc được kết quả 0 khi đích đã có món và kết nối khác đang ghi.

Lệnh đối chiếu là `MEAL_EDIT_ORACLE_REVISION=367cef88 cargo test --locked --manifest-path crates/healthmate-capacitor/Cargo.toml --test meal_edit`. Codex Rescue đã kiểm riêng đường ghi, giao dịch lồng, tuần trùng và biên nhận số lượng.

## Kết quả Android 17

APK `9da86f285bc35e0aa3e74107846153d4380868e1e9af3de5a72dd3892d216256` chạy trên trình giả lập API 37. Hai bản nhận cùng dữ liệu mới và dùng nhà cung cấp AI giả lập tại máy.

Nút sao chép từ hôm qua tạo hai món dự kiến, kể cả khi món nguồn đã ăn. Áp dụng thực đơn thay các món dự kiến và giữ hàng đã ăn. Một lỗi ở ngày thứ hai hủy toàn bộ tuần. Khi thử lại, cả hai bản sao chép bốn món qua hai ngày.

Các hàng SQLite và năm giá trị dinh dưỡng khớp sau mỗi bước. WebView gọi đúng lệnh Rust cho thao tác sao chép và thay thế.

Hai ảnh đầu khác do thanh cuộn và độ mờ của thông báo ngắn. Ngoài các vùng đó, từng pixel trong ứng dụng trùng nhau. Hai ảnh còn lại không có pixel nào lệch quá tám mức màu trên một kênh.

Phép so sánh nằm trong [dữ liệu SQLite](</Users/khanhhuynh/.codex/visualizations/2026/11/28/01a220fb-eea4-7783-9fa4-e52500fb4c33/capacitor-leptos-mobile-services/calendar-copy-runtime-groq-api37/calendar-comparison.json>) và [vùng ảnh chụp](</Users/khanhhuynh/.codex/visualizations/2026/11/28/01a220fb-eea4-7783-9fa4-e52500fb4c33/capacitor-leptos-mobile-services/calendar-copy-runtime-groq-api37/image-regions.json>).
