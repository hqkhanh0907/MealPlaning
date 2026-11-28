# Đề xuất thực đơn ngày và bữa trên Android

Mốc đối chứng là `eec67655`. CalendarPage dùng hai dịch vụ khác nhau. Bộ chọn món gọi MenuSuggestionAi. Nút lập lịch cả ngày gọi MealPlanAi rồi đọc lại dữ liệu trước khi thay lịch.

| Luồng | Trước | Sau | Có regression không |
|---|---|---|---|
| CalendarPage.onAiCta và trang Calendar Leptos | Từ chối danh mục rỗng, chỉ dùng 80 món đầu. Hết ngân sách thì trả danh sách rỗng trước khi gửi. | Rust chuẩn bị yêu cầu và xác nhận đề xuất. Chỉ gửi khi cần. | Không được gửi token khi chưa có dữ liệu hoặc đã đạt mục tiêu. |
| loggedMealContext trước và sau yêu cầu | Chỉ tính món đã ăn. Một giá trị null làm tổng của riêng chất đó thành null. Giữ thứ tự bữa và chuỗi JSON làm khóa so sánh. | WASM nhận trực tiếp các đối tượng JavaScript để bảo toàn UTF-16, null và thứ tự. | Cùng tổng nhưng khác ID, thời điểm hoặc loại bữa vẫn là ngữ cảnh khác. |
| Lập thực đơn một ngày | Prompt tiếng Việt ghi năm ngân sách còn lại theo Number(toFixed(2)). Tối đa 2.048 token, thời hạn 45 giây. | Dùng cùng schema, system instruction, chuỗi prompt và tùy chọn vận chuyển. | Giữ đúng khoảng trắng, làm tròn, mức 0 và các mục tiêu chưa đặt. |
| Nhận kết quả ngày | Bỏ ID ngoài danh sách. Làm tròn phần ăn theo bước 0,5 trong khoảng 0,5–3. Đối chiếu năng lượng sau làm tròn. | Rust lọc, tính tổng và so với phần năng lượng còn lại cộng sai số 1e-8. | Vượt giới hạn trả đúng MealPlanBudgetError. Lịch hiện tại giữ nguyên khi lỗi. |
| Bộ chọn món cho một bữa | MenuSuggestionAi tạo một đến năm gợi ý; thời hạn 30 giây. Người dùng xác nhận món trước khi thêm. | Dùng cùng prepareMenuSuggestion và cổng Groq theo tài khoản khi chạy độc lập. | Gợi ý bữa không thay lịch ngày hoặc dùng ngưỡng năng lượng của luồng cả ngày. |
| Phản hồi chậm, chuyển ngày hoặc đổi tài khoản | CalendarPage đọc lại ngày, mục tiêu và khóa món đã ghi trước khi thay. | Bộ điều khiển Calendar kiểm cùng điều kiện cùng chủ và thế hệ. | Không được ghi vào lịch sau khi ngày hoặc phiên đã đổi. |
| Angular đối chứng, lỗi và bỏ qua | Giữ luồng Gemini trên web, mã lỗi Groq, thông báo thiếu/vượt ngân sách và tên lỗi phía giao diện. | Host Android hiện tại và host độc lập dùng chung khâu chuẩn bị và giải mã. | Tái gửi sau lỗi không rõ kết quả có thể phát sinh yêu cầu trùng. |

| Việc | Phép kiểm |
|---|---|
| Khóa hành vi cũ | Gọi MealPlanAi và loggedMealContext từ Git. So số lần gửi, chuỗi prompt, tùy chọn, kết quả, loại lỗi và khóa dữ liệu. |
| Nối hai host | Chạy unit, parity WASM, lỗi HTTP và lease hết hạn trên một nhà cung cấp giả tại máy. |
| Kiểm trên Android | Qua Lịch ăn, tạo gợi ý cho bữa, áp thực đơn ngày rồi đối chiếu SQLite. Kiểm phản hồi đến sau khi chuyển ngày. |

## Kết quả đối chiếu tại máy

Trước khi chuyển, bộ kiểm báo thiếu hàm chuẩn bị thực đơn trong WASM. Bản Rust sau đó cho cùng kết quả ở 18 ca đề xuất và ba bộ dữ liệu bữa đã ăn.

Phép so chạy dịch vụ thật từ Git ở `eec67655`. Nó kiểm prompt theo từng ký tự, ID trùng, giới hạn 80 món, ngưỡng năng lượng, null và đơn vị UTF-16 riêng lẻ. Khóa bữa đã ăn giữ nguyên thứ tự thuộc tính và thời gian.

Sáu ca MealPlanAi trên web đạt. Trên Chrome, 11 ca của hai host, bộ chọn thực đơn và cổng Groq đạt. Nhà cung cấp giả ghi lại đúng một yêu cầu cho mỗi lần cần gửi. Ca đã hết ngân sách không gửi yêu cầu.

Lệnh đối chiếu là `node crates/healthmate-leptos/tests/calendar-proposal.oracle.cjs target/leptos-web`. Esbuild ghi 114 mô-đun trong cổng độc lập và không có mô-đun Angular.

Codex Rescue đã chạy lại oracle với đúng WASM của lát này và kiểm đường từ chối phản hồi của phiên cũ. Ca Chrome cho phản hồi JSON hợp lệ và yêu cầu đúng lỗi đổi tài khoản sau khi phiên đã đổi.

## Kết quả Android 17

Hai APK dùng cùng tài khoản thử, cùng dữ liệu và nhà cung cấp Groq giả lập trên máy. Ba lượt gửi tạo các prompt giống hệt nhau cùng thời hạn 30 hoặc 45 giây. Mỗi lượt giữ giới hạn 2.048 token.

Gợi ý một bữa chỉ mở danh sách chọn món. Áp dụng thực đơn ngày giữ món đã ăn và thêm đúng 1,5 khẩu phần. Đổi sang ngày khác trước khi nhận phản hồi dừng lần thay lịch tiếp theo.

WebView trên bản thử gọi hàm chuẩn bị Rust hai lần và hàm tính khóa bữa đã ăn bốn lần. Bản đối chứng dùng dịch vụ Angular. Ảnh sau khi thay lịch khớp từng pixel trong vùng ứng dụng.

Ảnh bộ chọn hiện cùng món, giải thích và khẩu phần. Hai ảnh khác pixel, gồm viền focus ở tay nắm và độ mờ của thông báo. [Đối chiếu prompt, hàng SQLite và vùng ảnh](</Users/khanhhuynh/.codex/visualizations/2026/11/28/01a220fb-eea4-7783-9fa4-e52500fb4c33/capacitor-leptos-mobile-services/calendar-proposal-api37/comparison.json>).
