# Cổng yêu cầu Groq cho Dashboard và các màn Android

GroqClient hiện ghép request, gọi MealPlanGroq, kiểm tài khoản, xử lý HTTP, đọc JSON và áp schema Zod. Dashboard độc lập cần cùng hợp đồng mà không khởi động Angular. Khóa vẫn ở kho phiên native. Java giữ TLS, giới hạn byte, timeout và việc xác nhận phiên cùng phiên bản khóa trước/sau giao tiếp.

| Điểm gọi | Hợp đồng cần giữ | Phép kiểm |
|---|---|---|
| AiGeneration.generateText | Văn bản cho tra nguyên liệu, điền món, lập lịch, gợi ý món, nhận xét ngày và kế hoạch tập. | So model, messages, thứ tự trường, schema draft-7, strict và max_completion_tokens với commit `fe699b2b`. |
| AiGeneration.generatePhoto | Một user message chứa text và image_url. Thời hạn 60 giây, không thêm giới hạn token. | Theo dõi đúng một lần gọi. Giữ tham chiếu tới messages và schema khi qua WASM. |
| GroqClient và Dashboard độc lập | Trước và sau khi gửi phải đúng chủ và thế hệ phiên. Lỗi mất khóa làm mới trạng thái đã cấu hình trong Angular. | Không có phiên, đổi người, đăng nhập lại cùng người, thu hồi khóa và mất phản hồi. |
| MealPlanGroqPlugin.generate | Với client mới, so generation trước khi lấy quyền dùng khóa. Các client cũ chỉ gửi ownerId vẫn hoạt động. | Khác thế hệ dừng trước khi tạo yêu cầu mạng, kể cả khi cùng owner. |
| Giải mã | Mã HTTP ngoài khoảng 200–299 phải đi trước parse. Giữ SyntaxError, ZodError và nhãn lỗi giao diện. | 401/402/403/429/500, nội dung rỗng, sai JSON, schema lỗi và phản hồi chứa Unicode. |
| Cài đặt Groq | Dùng cùng plugin cho status/configure/clear. Giao diện cấu hình và lệnh hủy tiếp tục chạy trên Java. | Không đưa khóa hoặc phiên bản khóa vào WebView. |

Web và Gemini tiếp tục dùng cổng HTTP hiện tại. Khi thiếu module WASM, đường Android tương thích dùng cùng lệnh vận chuyển và cùng kiểm phiên. Sau khi đã gọi plugin, lỗi không dẫn đến gửi lại qua một cổng khác.

## Kết quả đối chiếu trên máy phát triển

Chạy `GROQ_REQUEST_ORACLE_REVISION=fe699b2b node src/app/core/services/ai/groq-request.oracle.cjs target/leptos-web` sau khi dựng WASM. Khi dùng bản xuất nguồn, đặt `GROQ_REQUEST_ORACLE_REPO` tới kho Git chứa commit đối chứng. Oracle chạy GroqClient cũ, GroqClient hiện tại và cổng WASM với cùng transport giả lập.

Cả 24 tình huống khớp về JSON gửi đi, timeout, số lần gửi và kết quả hoặc nhãn lỗi. Dữ liệu gồm tin văn bản, ảnh tổng hợp 128 KiB, giới hạn token bỏ trống, 0 hoặc số dương. Có cả JSON hỏng, phản hồi thiếu nội dung, mã HTTP 429 và UTF-16 chứa mã đơn.

Bộ Chrome chạy 10 ca trên WASM thật. Nó kiểm đối tượng messages và phần tử ảnh còn cùng tham chiếu, nhãn lỗi HTTP, phiên thay đổi, lỗi xoay khóa và làm mới cấu hình. Hai façade Dashboard trả đúng kết quả nhận xét và ảnh. Bộ đối chứng Angular chạy thêm 37 ca định tuyến provider, ảnh và nhận xét. Kiểm phụ thuộc bằng esbuild cho thấy façade không nhập runtime Angular.

GroqGenerateSessionTest và GroqVaultPolicyTest chạy đạt 4 ca trên JVM. Khi generation có mặt nhưng khác phiên hiện hành, native từ chối trước cả việc kiểm tra khóa trống. Khi trường vắng mặt, client cũ giữ hành vi ban đầu. Lần kiểm thứ hai trước HTTP và lần kiểm khi trả lời vẫn đối chiếu cả phiên bản khóa trong SessionVault.

Codex Rescue chạy lại 24 ca ở commit `fe699b2b` và không phát hiện lỗi trọng yếu. Người kiểm xác nhận giới hạn của client cũ. Native chỉ kiểm được thế hệ mà caller chuyển vào trước khi gửi. Ca đọc khóa mới trong lúc yêu cầu còn chạy hiện có bằng chứng riêng ở chính sách vault và nhánh lỗi WebView.

## Nghiệm thu Android 17

Máy ảo ARM64 API 37 cài APK `9da86f285bc35e0aa3e74107846153d4380868e1e9af3de5a72dd3892d216256`. Hai lần nhấn nút trên Dashboard, mỗi lần gửi một yêu cầu tới provider cục bộ. HTTP 200 hiển thị nhận xét. Với HTTP 429 có nội dung sai JSON, WASM trả mã 429 trước khi parse. Dashboard hiển thị thông báo giới hạn yêu cầu và không lộ nội dung giả lập.

Một yêu cầu ảnh chạy trực tiếp qua hợp đồng WASM trong WebView. Đến biên vận chuyển, messages, phần tử ảnh và JSON schema vẫn giữ đúng tham chiếu ban đầu. Máy ảo ở chế độ máy bay. Bộ kiểm ghi nhận 0 lần gọi mạng tới provider.

Phép kiểm gọi riêng plugin Java thật với payload không thể gửi. Generation cũ trả `groq_session_changed`. Cùng owner và generation hiện tại trả `groq_not_configured`. Tài khoản thử không có khóa. Dashboard và phiên hiện hành vẫn giữ nguyên sau phép kiểm. [Biên nhận Android và ảnh cùng lượt chạy](</Users/khanhhuynh/.codex/visualizations/2026/11/28/01a220fb-eea4-7783-9fa4-e52500fb4c33/capacitor-leptos-mobile-services/calendar-copy-runtime-groq-api37/candidate/groq-contract/candidate/result.json>).
