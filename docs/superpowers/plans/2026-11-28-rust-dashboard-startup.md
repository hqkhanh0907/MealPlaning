# Khởi động Tổng quan bằng Leptos cho tài khoản đã có hồ sơ

**Bước đầu tiên là chuyển bộ điều khiển đọc Tổng quan sang Rust ngay trong trang đang chạy.**
Giữ route hiện tại trong bước này. Phần đọc SQLite và phần vẽ giao diện đã dùng Rust.
Khoảng trống nằm giữa hai phần đó, ở việc chọn trạng thái, làm mới đúng lúc và xử lý thao tác.

Kế hoạch áp dụng cho Android khi mở `/`, `/tabs` hoặc `/tabs/dashboard`. Đường trực tiếp đến màn khác giữ nguyên.
Bản web và cấu hình đối chiếu Angular tiếp tục dùng điểm vào hiện có.

## Đường chạy thực tế

```text
Mở ứng dụng → xác nhận phiên → mở SQLite → đọc hồ sơ → xác định route
                                                        ↓
                                 TabsPage → LeptosDashboardPage
                                                   ↓
                                DashboardStore → snapshot SQLite Rust
                                                   ↓
                           body + footer Leptos → thao tác người dùng
                                                   ↓
                             trang Angular → store hoặc màn đích
```

`app.routes.ts` chuyển đường gốc đến Tabs. `tabs.routes.ts` chọn Dashboard khi chưa có tab cụ thể.
`LeptosDashboardPage` kế thừa `DashboardPage`. Đây là nơi gọi `mountDashboard`, cũng là nơi duy nhất dùng `DashboardStore` qua trang cha.
Header, liên kết Cài đặt, phần bao quanh footer và thanh bốn tab hiện vẫn do Angular/Ionic tạo.
Nếu nạp WASM hoặc cập nhật phản hồi lỗi, host có thể hiển thị `app-dashboard` dự phòng.

## Nơi gọi, hành vi và phép so

| Luồng                     | Hiện tại                                                                                                                                                  | Khi đổi                                                                                                                                   | Nguy cơ và phép so                                                                                                                  |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Khởi động, hồ sơ          | Initializer nhận lại kết nối SQLite, đọc hồ sơ, khôi phục workspace nếu cần và nạp lại hồ sơ.                                                             | Dùng cùng luồng đã kiểm khi chuyển onboarding. Chỉ vào Dashboard khi hồ sơ đã hoàn tất.                                                   | Mất mạng, DB khóa, tài khoản đổi, hồ sơ vừa khôi phục. Giữ nguyên deep link có sẵn.                                                 |
| Mục tiêu theo ngày        | ProfileStore.publish có thể ghi lại mục tiêu tự động. NutritionStore cung cấp bốn mục tiêu và giá trị Fiber mặc định.                                     | Dùng hàm cập nhật mục tiêu trong healthmate-domain và cổng hồ sơ theo phiên. Đọc lại khi có ghi.                                          | Ngày sinh nhật, mục tiêu chỉnh tay, mục tiêu thiếu. So cả hàng SQLite và nhãn hiển thị.                                             |
| Tổng quan và thử lại      | Constructor theo dõi người dùng, ngày, hồ sơ và invalidationTick. ionViewWillEnter cũng refresh. Nút thử lại gọi cùng hàm.                                | Một bộ điều khiển Rust quản lý ngày, lượt đọc, loading, refreshFailed và dữ liệu lần trước.                                               | Cho hai lượt đọc trả về ngược thứ tự. Đổi tài khoản giữa hai kết quả. Không hiện số liệu của chủ cũ.                                |
| Truy vấn gốc              | MealPlanSync.dashboardSummary đọc một snapshot nhất quán. Host kiểm ngày và chủ trước khi nhận.                                                           | Dùng lại truy vấn, hàm trình bày Rust và mountDashboard. Giữ chọn mới nhất theo generation.                                               | So dự kiến và đã ăn, streak, cân nặng âm sát 0, buổi tập không tạ và số lẻ.                                                         |
| Thiếu dữ liệu hoặc plugin | Chỉ UNIMPLEMENTED và dashboard_native_unavailable kích hoạt truy vấn cũ. Các lỗi khác hiện nút thử lại.                                                   | Giữ phân biệt lỗi đọc, thiếu khả năng và dữ liệu trống. Kiểm riêng đường tương thích khi cần.                                             | Lỗi DB không được hiện ảnh chụp màn chứa toàn số 0 như thể đọc thành công.                                                          |
| Thêm bữa                  | DashboardPage đặt CalendarStore.addMealForDate, mở Calendar rồi xóa yêu cầu nếu điều hướng thất bại.                                                      | Dùng yêu cầu một lần gồm chủ, generation, ngày và loại thao tác; Calendar tiêu thụ khi vào màn.                                           | Nhấn hai lần, không thể điều hướng, đổi chủ, quay lại. Hộp chọn bữa phải mở đúng ngày một lần.                                      |
| Bữa đang chờ              | pendingMealNavigation giữ ngày, bữa và mã món. CalendarPage ưu tiên yêu cầu này, chuyển về ngày và đợi DOM để lấy focus.                                  | Chuyển đúng ba trường. Giữ hành vi mở liên kết có phím bổ trợ và thao tác cuộn đến từng món.                                              | Hai món cùng bữa, đổi ngày, món đã xóa. Kiểm focus, lựa chọn ngày, Back và việc xóa yêu cầu.                                        |
| Chuyển màn khác           | Header mở Cài đặt. Các liên kết nội dung mở Lịch ăn. Thanh tab mở Lịch ăn, Quản lý và Tập luyện. Ionic giữ lịch sử.                                       | Chuyển giao khi người dùng chọn màn còn dùng Angular. Giữ tab đang chọn, URL, Back, hành vi liên kết và bản nháp.                         | So bốn tab, Cài đặt, quay lại khi có bản nháp và kết quả AI đang hiện.                                                              |
| Nhận xét AI               | NetworkStore và GroqCredentials quyết định trạng thái nút. InsightAi tạo prompt và kiểm schema. Store chỉ nhận kết quả cùng đầu vào, cùng lượt.           | Rust giữ đầu vào, trạng thái đang chạy, kết quả và thứ tự trả lời. Dùng cổng Groq hiện tại của Android.                                   | Sửa bữa trong khi chờ; đổi ngày, chủ hoặc generation. So lỗi, focus, nội dung và số lệnh gửi.                                       |
| Chụp và chọn ảnh          | CameraCapture nghe appRestoredResult. MealPlanPhoto lưu chủ, ngày, bữa và mã trước khi giao quyền điều khiển cho Android.                                 | Dùng lại sổ ảnh native. Chỉ đọc siêu dữ liệu khi Dashboard mở; gửi ảnh khi người dùng bắt đầu hoặc xác nhận cho phép.                     | Có ảnh chờ, hủy picker, chết tiến trình, đổi tài khoản. Không gửi ảnh khi chỉ mở màn hoặc đổi chủ.                                  |
| Chọn ảnh đã giữ           | pending, read, discard và save có điều kiện chủ. Yêu cầu mới xác nhận khi cùng chủ đăng nhập lại.                                                         | Rust đối chiếu captureId, chủ, ngày, bữa và generation trước/sau lệnh bất đồng bộ.                                                        | Không cho người khác đọc, bỏ, gửi hoặc lưu ảnh. Giữ nguyên ngày khi tiếp tục vào hôm sau.                                           |
| Sửa khẩu phần             | Store giữ tên, số gram, lựa chọn từng món và loại bữa. Phần hiển thị còn nhận nhãn do leptosPhotoPortion định dạng.                                       | Một bản nháp Rust dùng cho cả hai host. Giữ quy tắc tên tối đa 80 đơn vị UTF-16 và số gram trong khoảng (0, 2000].                        | Tên có khoảng trắng hoặc emoji, số không hữu hạn, khẩu phần không chọn. So nhãn theo locale và nút lưu.                             |
| Lưu, hủy, ghi tay         | Lưu qua MealPlanPhoto, xác nhận theo receipt, báo toast rồi tăng invalidationTick. Ghi tay chỉ hủy bản nháp khi Calendar đã mở.                           | Giữ lỗi trên bản nháp để thử lại và cho phép lưu khi ngoại tuyến. Hủy bản nháp khác với bỏ ảnh đã lưu trong sổ.                           | Bấm lưu lặp, lỗi sau commit, ghi tay thất bại. Kiểm một bữa, một receipt, ngày đúng và không mất chỉnh sửa.                         |
| Nhắc lịch                 | App.refresh khi hiển thị; ReminderCoordinator đọc quyền, cờ hồ sơ, tùy chọn theo tài khoản và kế hoạch tập đang áp dụng.                                  | Tái dùng healthmate-domain::reminders. Qua Capacitor, hủy rồi lên lịch tuần tự và kiểm chủ giữa các thao tác.                             | Không xin quyền khi chỉ mở Dashboard. So mã, ngày trong tuần và lịch ăn/tập sau đổi người dùng.                                     |
| Nền và vòng đời           | App ẩn splash, đặt thanh trạng thái, nghe Network, kiểm ngày, dọn nhật ký AI sau 30 ngày và hỏi trạng thái sync mỗi 5 giây khi hiển thị. Seed trễ 3 giây. | Tách điều phối chung cho shell đã đăng nhập. Khi chuyển sang Angular, giao quyền sở hữu listener và timer, giữ các worker native hiện có. | Qua nửa đêm, đổi múi giờ, revision mới trong lúc mở, mất/kết nối mạng, chuyển shell. So số lần seed, cleanup, schedule và listener. |

Trên Android, GroqCredentials kiểm khóa theo tài khoản. Không dùng biến môi trường web để quyết định trạng thái khóa Android.
InsightAi đặt giới hạn 1.024 token và 30 giây cho nhận xét. Luồng ảnh có thời hạn 60 giây.
Ngày và giờ native của ứng dụng chọn bữa sáng trước 10 giờ, bữa trưa trước 15 giờ, sau đó là bữa tối.
Luồng lưu ảnh vẫn cho phép chỉnh loại bữa trước khi lưu. Báo lỗi, tiêu đề nhận focus và toast dưới thanh tab là một phần của hành vi.

## Những phần dùng lại và phần còn thiếu

| Phần dùng lại                                                                                              | Phần còn thiếu tại điểm vào công bố                                                                            |
| ---------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| healthmate-store::dashboard::summary, healthmate-capacitor::read_dashboard, nativeAccount.dashboardSummary | Tính đầu vào theo hồ sơ, định dạng ngày/buổi tập cuối, bảo vệ phản hồi cũ, cập nhật trạng thái lỗi và tải lại. |
| healthmate-domain::dashboard_presentation, Leptos browser/view/photo, biểu mẫu và thiết kế hiện tại        | Bộ điều khiển ngoài Angular, shell bốn tab, header, footer, toast, ánh xạ hành động và focus.                  |
| MealPlanPhoto và sổ ảnh Rust, photo.save có receipt, bộ lập lịch Rust và plugin hệ thống                   | Bộ điều khiển bản nháp, danh sách ảnh chờ, xác nhận cùng chủ, thao tác Calendar và đầu vào lịch tập đã chọn.   |
| MealPlanGroq, Keystore và phần giải mã native, cổng trạng thái mạng                                        | Prompt, đối chiếu schema, lỗi, timeout và kết quả theo đúng tính năng Dashboard.                               |
| Phiên native, bootstrap SQLite Rust, cập nhật hồ sơ và worker đồng bộ                                      | Cùng chủ/generation khi đọc xong, vòng đời cập nhật số liệu, dọn nhật ký và tránh hai shell cùng lên lịch.     |

Có mã Rust thử nghiệm cho AI ở ngoài đường chạy hiện hành của APK. Sự tồn tại của crate chưa chứng minh hợp đồng prompt, lỗi hoặc kết quả tương đương.
`TrainingPlanRepository.getActivePlan` vẫn là nơi ReminderCoordinator lấy lịch. Kho Rust có `fitness::plans::active_plan`; cần khớp ngày nghỉ và số bài ở cổng gọi thực.

## Ranh giới triển khai

1. **Chuyển luồng đọc dưới host hiện có.** Dùng một bộ điều khiển Rust cho snapshot, mục tiêu, nhãn ngày và trạng thái tải lại. Cho cả host hiện tại và host tiếp theo gọi cùng bộ điều khiển.
2. **Nối hai hướng giữa Dashboard và Calendar.** Truyền yêu cầu một lần, kiểm chủ và generation khi màn đích nhận. Calendar nhận yêu cầu sau khi khởi động Angular trong cùng document. Dùng mã yêu cầu để chỉ tiêu thụ một lần.
3. **Đưa toàn bộ thao tác Dashboard còn lại vào cùng bộ điều khiển.** Chuyển nhận xét AI, phân tích ảnh, chỉnh sửa, hủy, ghi tay, lưu và focus theo từng thao tác. Dùng lại plugin hiện tại.
4. **Giao quyền quản lý tác dụng phụ của shell đã đăng nhập.** Dùng một chủ cho mạng, ngày, seed, ảnh hồi phục, đồng bộ, dọn nhật ký và nhắc lịch. Gỡ listener trước khi chuyển chủ.
5. **Chuyển điểm vào Android.** Xác minh phiên và hồ sơ trước khi mount. Với route trực tiếp đến màn Angular còn lại, giữ bộ định tuyến cũ. Giữ nguyên bản web đối chiếu.

Một lần tải lại toàn bộ document khi chuyển tab sẽ làm mất tín hiệu Calendar và bản nháp trong bộ nhớ.
Không đưa ảnh, khóa AI hoặc bản nháp sức khỏe vào URL. Nếu người dùng chỉ chuyển tab, trạng thái đang mở phải còn trong cùng phiên.
Nếu chỉ dựng được màn đầu rồi giao mọi nút của chính Dashboard về Angular, chưa thể công bố Dashboard hoạt động độc lập.

## Phép đo lúc đổi điểm vào

- So bản cũ và bản mới trên cùng hồ sơ, ngày, dữ liệu bữa/tập, locale, trạng thái mạng và quyền thông báo. So ảnh đang chờ, bản nháp đang chỉnh và số liệu SQLite.
- Xác định các chunk Angular từ stats của đúng bản dựng. Khi mở lạnh, xác nhận không tải chunk Angular và không có ng-version hoặc ion-router-outlet trên Dashboard.
- Xác nhận host độc lập, WASM và nội dung thực cùng xuất hiện. Quan sát lời gọi native đã trả về đúng chủ, ngày và dữ liệu hiển thị. Chỉ xét ảnh chụp mới của APK đã ghi SHA.
- Thử nạp WASM lỗi, phản hồi không hợp lệ và DB lỗi riêng. Ghi nhận chính xác màn dự phòng hoặc trạng thái lỗi. Ca dự phòng không tính là ca Dashboard độc lập đạt.
- Đi trọn Dashboard → Calendar → Back và Dashboard → Settings → Back. Ghi rõ thời điểm Angular nạp cho màn đích, trạng thái khi quay lại và dữ liệu còn nguyên.
- Dùng phản hồi AI tổng hợp trên fixture. Kiểm số lần gửi, xử lý ảnh đã xác nhận, lưu ngoại tuyến và receipt. Mở màn hoặc đổi tài khoản phải có số lần gửi bằng 0.

## Nơi kiểm lại

`src/app/features/dashboard/{dashboard.page,leptos-dashboard.page}.{ts,html}`, `src/app/core/stores/dashboard.store.ts`, `nutrition.store.ts` và `calendar.store.ts` chứa các nơi gọi trực tiếp.
`src/app/features/calendar/calendar.page.ts` tiêu thụ yêu cầu điều hướng. `src/app/tabs`, `src/app/app.ts` và `database.provider.ts` sở hữu các phần của shell.
`src/app/core/services/{camera,ai,notifications}`, `core/account/{account-sync,dashboard-read}.ts` và `core/stores/profile.store.ts` cung cấp tác dụng phụ liên màn.
Bộ đối chứng có `dashboard.store.spec.ts`, `dashboard-photo-recovery.spec.ts`, `dashboard.page.spec.ts`, `dashboard-view.parity.ts` và các phép so snapshot/presentation Rust.
Bảng trên ghi hợp đồng trước triển khai. Các mục sau ghi kết quả theo từng bản dựng.

## Lát bộ điều khiển đọc dưới host Angular

`DashboardStore.refresh(now)` vẫn mở trạng thái đang tải ngay khi được gọi. Trên Android, tín hiệu ngày và dữ liệu phiên xác định lượt đọc.
Module WASM `refreshAndroidDashboard` so mã lượt, chủ, ràng buộc phiên và ngày trước khi đọc, trước khi truy vấn dự phòng và trước khi công bố.
Kết quả native còn phải khớp chủ và ngày trong chính phản hồi. Chỉ hai mã thiếu khả năng mới cho phép sáu truy vấn cũ chạy.
Lỗi lần đầu hiện trạng thái thử lại. Lỗi sau một lần thành công giữ số liệu gần nhất và hiện trạng thái thử lại.
Module chỉ đọc. Nó không mở, chốt hay rollback giao dịch. Cơ chế SQLite snapshot của plugin và các repository hiện có vẫn quyết định nguồn dữ liệu.
Nếu bundle không chứa export WASM, host dùng cách đọc Android cũ. Trang web giữ cách đọc cũ.
Các bộ điều khiển AI, ảnh, điều hướng, nhắc lịch, khung bốn tab và bootstrap Angular trên Dashboard còn nguyên.

### Lỗi bắt được khi đổi phiên

Các tín hiệu số liệu phải trở về rỗng ngay khi binding đổi, kể cả trước khi bắt đầu lượt đọc mới.
Phép kiểm đỏ đọc trực tiếp được 207 kcal, cân nặng 70 kg và dữ liệu tập của binding trước.
Sau khi tách tín hiệu theo binding, cả đổi sang người khác và đăng nhập lại cùng người đều trả dữ liệu ban đầu ngay.
Nhận xét AI cũng gắn với binding. Nếu hai tài khoản có cùng số liệu, kết quả của tài khoản đầu vẫn phải biến mất.
Đổi generation khi AI đang chạy sẽ xóa trạng thái chờ và bỏ phản hồi của phiên cũ. Prompt, provider và dữ liệu gửi không đổi.

### Kết quả của lát đọc

Bộ đối chiếu chạy nguyên tệp DashboardStore của commit `1256c720` và store mới trong cùng Chrome, cùng dữ liệu và cùng cổng native giả lập.
Hai phiên bản cùng giữ ngày 29/11 và 212 kcal khi phản hồi ngày trước tới sau.
Ở chuỗi thành công, lỗi đọc rồi thiếu plugin, hai phiên bản đều giữ giá trị khi lỗi và gọi truy vấn dự phòng đúng một lần.
Bốn ca đối chiếu đều đạt. Cả 36 phép kiểm kết hợp qua WASM thật đều đạt, gồm cả các ca hồi quy về ảnh và tài khoản.
Test công khai xác nhận chính coordinator Rust đã xử lý. Clippy WASM release, TypeScript và kiểm định dạng đều đạt.
Ngày 28/11/2026, hai APK chạy trên cùng Android 17 API 37 arm64, emulator-5720, với cùng hồ sơ và bữa thử nghiệm.
Bản đối chứng là commit `1256c720`, APK SHA-256 `6c08bcefc47a55f024b317b76a3eccf15cbd5492a5c50fec12b2c2792a12c2bd`.
Ứng viên dùng cây Git `23792bb348defc32fd4564edc2a736e49eb04e53`, APK SHA-256 `f3f0ccb50cabb06f9756957538030360e511a32687aadaab2a1588dc32458eba`.
Sau tải lại, V8 đo hai lần gọi `refreshAndroidDashboard` trên ứng viên và không lần nào trên đối chứng. Cả hai gọi `mountDashboard` một lần.
Năm giá trị dinh dưỡng trả về từ plugin khớp với truy vấn SQLite độc lập. Cả hai hiển thị bữa ăn 200 kcal ngày 28/11.
Ảnh đầu và cuối màn hình 720 × 1280 khớp từng pixel trên toàn khung. Cây điều khiển, nhãn và trạng thái cũng khớp.
Khi ngày hệ thống chuyển thật sang 29/11, cả hai hiển thị “Chủ Nhật, 29/11” và 0 kcal, khớp SQLite.
Trong phép thử riêng, driver dịch ngày của WebView và giữ phản hồi JNI thật khoảng 201 mili giây trước khi giao cho ứng viên.
Phản hồi 200 kcal của ngày 28 về sau không ghi đè 0 kcal của ngày 29. Phòng thử đã khôi phục ngày và tháo các công cụ đo.
Dashboard vẫn khởi động Angular. Lát này chỉ thay bộ điều phối đọc và cách bảo vệ dữ liệu theo phiên.

## Lát mở trực tiếp Dashboard cho người đã hoàn tất hồ sơ

Ba đường Android thử nghiệm là `/`, `/tabs` và `/tabs/dashboard`. Cả ba xác nhận danh tính thật từ vault và hồ sơ đã hoàn tất trước khi mount.
Trong giai đoạn thử, cờ `standaloneDashboardEnabled` chỉ bật trong bản sao nguồn dùng cho nghiệm thu.

| Nơi gọi                      | Hành vi cũ                                                                        | Bước thay thế                                                                                                          | Ca hồi quy                                                                            |
| ---------------------------- | --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Khởi động tài khoản          | Angular xác nhận phiên và hồ sơ, có thể khôi phục workspace trước khi chọn trang. | Chỉ sau khi đọc thấy hồ sơ hoàn tất, Rust trao ba đường Dashboard cho host độc lập.                                    | Trang mới đã đăng nhập, hồ sơ vừa khôi phục, tài khoản hết hạn và deep link Settings. |
| Số liệu, seed, mạng và lịch  | App quản lý listener, ngày, seed, đồng bộ, quyền và thanh trạng thái.             | Dùng lifecycle chung. Angular nhận lại chủ ở cùng document khi sang màn đích.                                          | Seed một lần, không xin quyền khi mở trang, báo ngoại tuyến và lỗi SQLite đúng chỗ.   |
| Thanh điều hướng và bữa chờ  | Ionic đi đến màn khác và truyền yêu cầu Calendar bằng mã một lần.                 | Rust dựng bốn tab. Lần sang màn Angular dùng chính history và cùng bộ token WASM.                                      | So nhãn, ngày, bữa, focus, URL; thử Back khi tạo món chưa lưu trong Calendar.         |
| Nhận xét và ảnh              | Store giữ nội dung theo phiên, kiểm dữ liệu trước và sau trả lời.                 | Một phiên Rust giữ nháp và kết quả trong RAM. Host Angular gắn lại chính phiên khi Back.                               | Giữ chỉnh sửa và nhận xét qua Back; thu hồi phiên khi AI đang trả lời.                |
| Chỉnh/lưu ảnh                | Chọn ảnh, xác nhận ảnh cũ, lưu các khẩu phần được chọn; lỗi giữ bản nháp.         | Tái dùng MealPlanPhoto, DashboardPhotoDraft và facade Groq. Cổng JS chỉ chuyển dữ liệu ảnh sang yêu cầu phân tích.     | Chỉ đọc metadata khi mở, đọc có xác nhận khi bấm, lỗi lưu rồi gửi lại cùng capture.   |
| Lỗi hoặc chuyển màn thất bại | Lỗi đọc SQLite hiển thị thử lại. Nhập tay chỉ bỏ nháp khi đã sang đúng Calendar.  | Rust giữ dữ liệu nếu điều hướng không đến đích. Thiếu plugin đọc native lúc mở dùng shell tương thích với lý do riêng. | Kiểm cả màn lỗi độc lập, dấu fallback và bản nháp sau hủy điều hướng.                 |

Bản preview production dùng Rust 1.100.1 và WASM thật. Các API Android được thay bằng fixture trong Chrome.
Cả ba đường vào đều hiện 200 kcal mà không tải chunk Angular. Sau khi mở Lịch ăn, Angular tải một lần trong cùng document.
Back giữ tên món đã sửa và nhận xét AI. Lịch ăn nhận đúng yêu cầu chọn bữa; nút Back trên form tạo món hiện xác nhận bỏ thay đổi.
Chọn ở lại giữ nguyên URL và tên món chưa lưu. Lỗi SQLite và trạng thái ngoại tuyến vẫn hiển thị trong Rust.
Khi thiếu plugin đọc native, preview chuyển sang Angular và ghi dấu `summary-unavailable`.
Lượt Chrome này dùng IPC tổng hợp. Các kết quả Android thật nằm ở phần tiếp theo.

### Kết quả stress và kiểm chéo trước khi bật

Bản Dashboard trong RAM báo CalendarStore sau khi MealPlanPhoto xác nhận ghi thành công và sau khi kiểm lại binding.
Calendar đã mở từ trước đọc lại và hiển thị tên món vừa lưu khi người dùng quay lại.
Nếu trình duyệt đã chuyển history bằng Back, hệ thống tiếp nhận chính URL đó. Bài kiểm giữ nguyên đường dẫn `/settings/body?q=a%2Fb%20c&flag=x%26y#section-two`.
Codex Rescue đánh giá lại việc báo thay đổi bữa, seed dự phòng và phiên mang `session_revoked`. Phép kiểm độc lập không xác nhận thêm lỗi tại các điểm này.

APK thử đầu `c3b09e578df90e6dd05c44d00ddb987202024637d2f1bf252a5172f50801ac0b` chạy trên API 37, arm64-v8a và trang nhớ 16 KiB.
Ba route lạnh hiển thị 200 kcal đã ăn và 500 kcal dự kiến. WebView không tải hai chunk bootstrap và Angular core xác định từ chính APK này.
Hai ảnh đầu tiên, Tổng quan và Cài đặt, khớp từng pixel ứng dụng với APK đối chứng.
Thử nghiệm trên thiết bị phát hiện một lỗi chưa xuất hiện khi gọi history.back() qua Chrome: Back vật lý để nguyên Cài đặt sau lần bàn giao Angular đầu.
Từ đó, thao tác chuyển màn chủ động phải tạo Dashboard trong Ionic outlet rồi gọi Router tới màn đích. Popstate đã di chuyển giữ nguyên history.
Bản thử đầu vẫn khôi phục đúng ảnh sau khi Android lưu Activity và thu hồi tiến trình. PID mới nhận kết quả từ chính PhotoPicker còn mở.
B không đọc được ảnh A; A đăng nhập lại phải xác nhận. Lỗi ghi SQLite giữ nguyên bản nháp; bấm Lưu hai lần chỉ tạo một receipt và một bữa.
Cờ phát hành vẫn tắt trong lần kiểm đầu tiên bằng nút Back vật lý.

APK sửa Back `32c1cb007a754f37f651ec6b84dac7c50accd9be391a0ac51a1750756a953c46` đã chạy lại trên cùng thiết bị với cùng dữ liệu.
Back vật lý từ Cài đặt trở về Dashboard. Back ở tab Lịch ăn giữ nguyên tab như bản cũ; chạm Tổng quan giữ nguyên nháp ảnh và nhận xét AI.
Hủy hộp xác nhận trên form tạo món giữ tên đang nhập. Trở lại đường dẫn Cài đặt qua lịch sử giữ cả query đã mã hóa và fragment.
Quản lý và Tập luyện mở đúng route. Lịch ăn đặt focus vào đúng món chờ được chọn từ Dashboard.
Cả năm ảnh 720×1280 khớp từng pixel trong vùng ứng dụng. Sự khác biệt dự kiến trong DOM của màn lạnh là không có Angular.

### Nghiệm thu APK cuối

APK `41d42566b520dd160be4b78533374f12b5544612e6bb3b983077e71816e71eae` thuộc cây `cbaaede1690666466c457b2dc63ef7962fa57317`, ARM64/API 37.
Trên cả ba route lạnh, WebView hiển thị đúng 200/500 kcal mà không tải chunk khởi động hoặc Angular core trong APK.
Năm ảnh vùng ứng dụng khớp hoàn toàn với đối chứng. Back vật lý từ Cài đặt, bốn tab, focus món chờ, hủy form chưa lưu và URL mã hóa đều đạt.
PhotoPicker chuyển kết quả thực từ tiến trình 4573 đã bị thu hồi sang tiến trình 5563. B bị từ chối khi đọc ảnh A.
A xác nhận khi đăng nhập lại. Lỗi SQLite giữ nguyên 82,25 gram; hai lần bấm thử lại chỉ tạo một receipt, một bữa phụ 123,375 kcal.
Bộ thử dùng tài khoản tổng hợp và phản hồi Groq giả lập, còn SQLite, trình chọn ảnh và thao tác hệ điều hành chạy thật.
Một lượt force-stop và mở lại cho TotalTime/WaitTime 1.479/1.491 ms, so với 1.398/1.401 ms trên đối chứng.
Máy chủ quan sát đủ số liệu sau 1.705 ms trên ứng viên và 1.665 ms trên đối chứng. Đây là hai quan sát đơn lẻ.
Hai suite Chrome dùng tài nguyên giải nén từ chính APK này đều đạt, gồm suite đăng nhập ban đầu giữ nguyên fixture của bridge cũ.

Android hiện mở Tổng quan độc lập theo mặc định cho tài khoản đã hoàn tất hồ sơ. Khi đi sang màn còn cần Angular, ứng dụng giữ cùng phiên Tổng quan và tuân theo lịch sử của Ionic.

Nếu tài liệu hiện tại còn giao dịch SQLite, màn sau dùng lại đúng kết nối theo tài khoản và thế hệ. Khi chỉ có bridge cũ và chưa mở kết nối, ứng dụng đi qua luồng khởi tạo thông thường.

Sau reboot và mở khóa bằng PIN, Android đăng lời nhắc “Bữa sáng” trước khi mở lại HealthMate. Lời nhắc xuất hiện trễ 10,351 giây so với lịch hệ điều hành vừa khôi phục. Android hẹn lại cho sáng hôm sau. [Bản ghi sau reboot](</Users/khanhhuynh/.codex/visualizations/2026/11/28/01a220fb-eea4-7783-9fa4-e52500fb4c33/capacitor-leptos-mobile-services/standalone-dashboard-native-runtime-api37/final-reboot/result.json>).

[Ảnh, điều hướng và thời gian mở trên Android 17](/Users/khanhhuynh/.codex/visualizations/2026/11/28/01a220fb-eea4-7783-9fa4-e52500fb4c33/capacitor-leptos-dashboard-standalone/android-api37/README.md) · [Các chunk thực sự tải ở ba route lạnh](/Users/khanhhuynh/.codex/visualizations/2026/11/28/01a220fb-eea4-7783-9fa4-e52500fb4c33/capacitor-leptos-dashboard-standalone/android-api37/release/provenance.json)

[Back, guard và query đã mã hóa](/Users/khanhhuynh/.codex/visualizations/2026/11/28/01a220fb-eea4-7783-9fa4-e52500fb4c33/capacitor-leptos-dashboard-standalone/android-api37/release/trace.json) · [Tiến trình, đổi tài khoản và receipt ảnh](/Users/khanhhuynh/.codex/visualizations/2026/11/28/01a220fb-eea4-7783-9fa4-e52500fb4c33/capacitor-leptos-dashboard-standalone/android-api37/release/recovery/trace.json) · [Bộ kiểm Chrome từ APK cuối](/Users/khanhhuynh/.codex/visualizations/2026/11/28/01a220fb-eea4-7783-9fa4-e52500fb4c33/capacitor-leptos-dashboard-standalone/chrome/release-apk/result.json)
