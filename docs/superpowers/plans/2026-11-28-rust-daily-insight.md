# Nhận xét dinh dưỡng và tập luyện trong ngày

Điểm vào là nút tạo nhận xét trên Dashboard. DashboardStore lấy ngày, trình độ, số đã ăn, số theo lịch, mục tiêu và dữ liệu tập luyện. InsightAi gửi prompt cho AiGeneration và trả bốn trường văn bản. Module Leptos đã tải trước khi Dashboard hiện nút. Dùng module đồng bộ giữ thời điểm chọn provider như bản Angular.

| Đường gọi | Hành vi cần giữ | Phép kiểm |
|---|---|---|
| DashboardStore.generateDailyAiInsight | Kiểm mạng trước khi yêu cầu. Khóa bộ nhớ gồm phiên và toàn bộ đầu vào. Chỉ lưu câu trả lời của yêu cầu hiện tại. | Đổi tài khoản hoặc dữ liệu trong lúc chờ. Kết quả cũ không xuất hiện. |
| InsightAi.generateDailyInsight | Đi qua đúng một provider với hệ thống, schema, 1.024 token và thời hạn 30 giây như trước. | So từng byte prompt và đối số gọi provider. Lỗi provider giữ nguyên. |
| buildDailyInsightPrompt | Theo thứ tự calories, protein, carbs, fat, fiber. Mục tiêu dương mới hiện. Dùng Math.round cho dinh dưỡng, định dạng vi-VN cho khối lượng tạ. | Số 0, nửa đơn vị, số âm, phần thập phân, số lớn và số không hữu hạn. |
| Chiếu phản hồi | Giữ tone và trim title, body, action theo JavaScript. Schema hiện hành kiểm trường bắt buộc, độ dài và tone trước khi trả về. | Dấu tiếng Việt, khoảng trắng, emoji, ký tự UTF-16 đơn, chuỗi toàn khoảng trắng và lỗi schema. |

Lát này chuyển việc dựng prompt và chiếu phản hồi sang Rust ở điểm vào Android. Bộ nhớ của Dashboard, xác thực Groq, HTTP và chọn provider tiếp tục do các điểm gọi hiện tại quản lý.

## Kết quả đối chiếu

Chạy `DAILY_INSIGHT_ORACLE_REVISION=1256c720 cargo test --locked -p healthmate-domain --test daily_insight`. Oracle nạp InsightAi và daily-insight.prompt của commit đối chứng. Cả 19 đầu vào cho cùng chuỗi prompt, gồm số âm nhỏ, số cực lớn, NaN, vô cực và âm không.

Chạy `ng test --configuration leptos-parity --include=src/app/core/services/ai/daily-insight.parity.ts --include=src/app/core/stores/dashboard-refresh.host.parity.ts --watch=false --browsers=ChromeHeadless` sau khi dựng WASM. Cả sáu ca đạt. Chrome kiểm chuỗi UTF-16 nguyên vẹn, lỗi provider, thời điểm gọi và kết quả cũ khi đổi phiên. Trong ca tích hợp, WebAssembly thực sự chiếu phản hồi.

Chạy `ng test --include=src/app/core/services/ai/insight-ai.spec.ts --include=src/app/core/stores/dashboard.store.spec.ts --watch=false --browsers=ChromeHeadless`. Cả 30 ca đạt với phản hồi thử. Bộ kiểm giữ các hành vi HTTP 401, 402, 403, 429, thiếu khóa, dữ liệu đổi trong lúc chờ và cách hiển thị nhận xét.

Đường Android lấy module Leptos đã tải, truyền các số dưới dạng Float64Array và giữ các trường chữ dưới dạng chuỗi JavaScript trong cầu nối WASM. Nếu module chưa sẵn sàng hoặc thiếu điểm vào, hàm cũ vẫn xử lý yêu cầu.

## Nghiệm thu trên Android 17

Trên APK `5328684a86750efa8136775fdcef2918392a073cad2d961ecb06582ea428f49e`, dữ liệu thử có 200 kcal đã ăn và 500 kcal theo lịch. Nhấn nút Nhận xét của AI gọi provider giả lập đúng một lần, trong chế độ máy bay. Prompt WASM dài 1.067 byte, khớp từng byte với Angular ở commit `1256c720`. Một lần chiếu phản hồi tạo đúng tiêu đề, nội dung, hành động và tone đang hiển thị.

Sau khi đăng nhập lại cùng tài khoản bằng thế hệ mới, mở Dashboard không thấy nhận xét cũ. Đổi sang tài khoản khác cũng cho kết quả này. Máy ảo dùng tài liệu WebView mới cho hai lần mở. Bộ Chrome kiểm riêng phản hồi cũ khi tài liệu đang mở.
