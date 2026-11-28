# Gợi ý món trong Lịch ăn bằng Rust

`CalendarPage.onLoggingAiSuggestionsRequested` gọi `MenuSuggestionAi.suggest` cho bộ chọn món. Màn Angular và màn Leptos dùng cùng dịch vụ. `MealPlanAi.planDay` cũng dùng trình định dạng danh sách món. Lát này giữ nguyên đường lập kế hoạch cả ngày.

| Luồng | Trước | Sau | Phép kiểm hồi quy |
|---|---|---|---|
| Mở gợi ý | Dùng tối đa 80 món đầu, giữ thứ tự, nhãn bữa và dấu tiếng Việt | Rust chuẩn bị cùng nội dung gửi cho nhà cung cấp | So từng ký tự với TypeScript, gồm số thập phân và món trùng ID |
| Chưa có món | Báo lỗi trước khi gửi yêu cầu | Giữ nguyên lỗi và số yêu cầu bằng 0 | Dùng danh sách rỗng |
| Nhận gợi ý | Bỏ ID lạ, giữ thứ tự, lấy tên từ danh mục, làm tròn phần ăn và bỏ khoảng trắng ở lý do | Rust tạo danh sách cho bộ chọn món | So phản hồi có ID đúng, ID lạ, ID trùng và kí tự Unicode |
| Nhà cung cấp lỗi | Gọi nhà cung cấp một lần và giữ lỗi ban đầu | Chỉ dùng đường dự phòng trước khi bắt đầu yêu cầu | Mô phỏng lỗi mạng và lỗi kiểm schema |
| Đổi ngày hoặc đóng bộ chọn | Màn hình kiểm ngữ cảnh trước khi hiển thị gợi ý | Giữ điều kiện và tác dụng phụ của màn hình | Kiểm không tự lưu món khi nhận gợi ý |

Phép so dùng nhà cung cấp mô phỏng. Nó kiểm nội dung yêu cầu và kết quả nghiệp vụ. Kết nối thật tới nhà cung cấp không cần thiết cho phép so này.

`cargo test --manifest-path crates/healthmate-leptos/Cargo.toml --test menu_suggestion` đối chiếu năm bộ đầu vào. Đường TypeScript hiện tại và mã gốc lấy từ `18ba4bac` cho cùng tập kết quả, cùng lỗi và cùng nội dung gửi. Rust khớp cả năm bộ.

Chrome chạy dịch vụ Angular với mô-đun WebAssembly thật. Phép thử kiểm tham số nhà cung cấp, một lần gọi khi mất mạng, danh sách rỗng và dữ liệu ngoài giới hạn. Danh mục có mục thứ 81 vẫn chỉ đọc 80 mục để chuyển sang WebAssembly.

Rà soát phát hiện JSON của JavaScript có thể chứa đơn vị UTF-16 đứng riêng. Đầu vào đó làm Rust từ chối toàn bộ phản hồi trước khi lọc ID lạ. Lớp chuyển chuỗi giữ nguyên từng đơn vị qua WebAssembly. Chrome đã so cả tên món, ID, lý do và nội dung prompt với bản web.

APK Android 17 có SHA-256 `a732ca441b19d9996126e7e755684acb3565e76ca15eb88ea0e2936da0b3f6b8`. Trên màn Lịch ăn, Rust chuẩn bị một prompt và xử lý một phản hồi mô phỏng. SQLite không ghi bữa cho tới khi người dùng chọn một món với 1,5 khẩu phần. [Kết quả thiết bị](/Users/khanhhuynh/.codex/visualizations/2026/11/28/01a220fb-eea4-7783-9fa4-e52500fb4c33/capacitor-leptos-mobile-services/planned-meals-onboarding-api37/final/menu/result.json)
