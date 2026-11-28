# Lịch ăn Android chạy độc lập bằng Rust

**Đích nghiệm thu là mở và sử dụng Lịch ăn khi chưa tải Angular.** Màn ngày, màn tuần và nội dung bộ chọn món đã có renderer Leptos.
Hiện `LeptosCalendarPage` vẫn kế thừa `CalendarPage`. Angular tạo header, host Ionic, các hộp thoại, cử chỉ và các store.
Chỉ thay điểm vào khi nút, dữ liệu, thông báo và điều hướng bên dưới chạy qua đường mới. Trang web và bản Angular đối chiếu giữ đường cũ.

## Điểm vào và nguồn hiện tại

```text
/tabs/calendar                 Tổng quan
        │                     món mới / món chờ
        └────────────┬──────────────┘
                 Lịch ăn
       ngày / tuần / hộp thoại
          │        │         │
     MealPlanMeals │      Groq theo tài khoản
              kho công thức
```

`src/app/features/calendar/leptos/calendar.page.ts` nhận snapshot từ CalendarStore, NutritionStore, LocalDay và các tín hiệu của trang gốc.
`calendar.page.html` của host Leptos vẫn tạo hai bộ chọn ngày, hai bộ chọn bữa, xác nhận ăn, xác nhận sao chép tuần, menu món và bộ chọn món.
`crates/healthmate-leptos/src/calendar` sở hữu renderer, vùng tổng kết, ngày, tuần, picker và focus món chờ.
`src/app/core/account/calendar-hydration.ts` đã có đường gọi WASM nạp ngày/tuần trong cây làm việc. Dùng phiên bản đã qua gate của lát hydration trước khi tích hợp.
Tại mốc viết kế hoạch `47f7197c`, các cổng native cho công thức và các thao tác ghi bữa đã có trên main.
Ở mốc lập kế hoạch, Calendar vẫn cần Angular để mở màn hình.

## Nơi gọi và nguy cơ thay đổi hành vi

| Luồng                           | Hành vi đang có                                                                                                                  | Phần cần nối với Rust                                                                                                       | Trường hợp phải so                                                                                                  |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Vào thẳng Lịch ăn               | Guard tài khoản, guard hoàn tất hồ sơ, initializer SQLite, seed và sync chạy trước hoặc theo lịch.                               | Dùng session tài liệu chung của Dashboard, hồ sơ theo generation và lifecycle đã kiểm.                                      | Chưa đăng nhập, thiếu hồ sơ, DB lỗi, đang giao dịch, ngày mới và mở `/tabs/calendar` trực tiếp.                     |
| Dashboard mở một bữa            | CalendarPage lấy mã yêu cầu đúng một lần trong ionViewWillEnter. Nó chuyển về ngày, chọn đúng bữa hoặc chuẩn bị lấy focus.       | Giữ `openCalendarEntry`, `takeCalendarEntry` và kiểm binding. Dùng cùng WASM trong document.                                | Hai món ở cùng bữa, điều hướng thất bại, đổi chủ và Back không mở lại yêu cầu đã tiêu thụ.                          |
| Focus sau chuyển cảnh           | Trang đợi ionViewDidEnter, dữ liệu của đúng ngày và đúng phần tử trước khi cuộn/lấy focus.                                       | Gọi `focusPending` sau khi view hiển thị, vẫn kiểm date, mealType, id và generation lúc chạy callback.                      | Đích chưa nạp, bị xóa, view chuyển sang tuần và người dùng rời màn trong lúc chờ.                                   |
| Nạp ngày và tổng kết            | Đọc ngày; nếu thiếu thì tạo rồi đọc lại. Mục tiêu theo hồ sơ, tổng đã ăn tách với dự kiến.                                       | Tái dùng Calendar hydration, `MealPlanSync.calendarDays`, `getOrCreateDay` và cổng hồ sơ.                                   | Ngày chưa tồn tại, bốn slot, hai lượt đọc trả ngược, mục tiêu rỗng, số lẻ và chủ mới cùng ngày.                     |
| Nạp tuần và thay ngày           | Tuần đi từ thứ Hai đến Chủ nhật. Ngày đã ghim khác với ngày hiện tại tự đổi qua nửa đêm.                                         | Tái dùng tính tuần và day/week renderers. Giữ ±7 ngày, chọn hàng mở ngày, swipe chỉ trong chế độ ngày.                      | Qua cuối tháng/năm, đổi múi giờ, đổi view khi đang nạp và phân biệt tuần chưa nạp với tuần rỗng.                    |
| Chọn ngày                       | Bộ chọn giữ một ngày tạm. Chọn mới commit; đóng không đổi ngày đang xem.                                                         | Bọc ion-datetime bằng adapter DOM thuần. Rust quản lý ngày tạm, khoảng min/max và mục đích chọn.                            | Nhấn Hôm nay, hủy, Back, giá trị có giờ và sao chép sang trùng ngày.                                                |
| Thêm món và mở thư viện         | Chọn bữa, tải toàn bộ món cùng danh sách gần đây. Picker hỗ trợ tìm, lọc, khẩu phần, yêu thích, trạng thái trống và tạo món mới. | Tái dùng renderer picker đã có. Nối cổng công thức và truy vấn món đã ghi gần đây; tách host ion-modal/search khỏi Angular. | Thứ tự, món thiếu, đóng khi đang tải, nhập tiếng Việt, bàn phím, chọn hai lần và lỗi ghi.                           |
| Thêm, đánh dấu, bỏ đánh dấu     | Thêm bằng id và số phần. Xác nhận trước khi thay trạng thái ăn. Món đã ăn dùng dinh dưỡng chốt lúc ghi.                          | Dùng MealPlanMeals với addToDayMeal/addToSlot, markCompleted, unmarkCompleted. Chỉ invalidation sau commit đúng chủ.        | Bấm hủy không ghi; công thức đổi sau khi ăn; cùng id ghi lại; Dashboard hoặc tuần đã mở nhận cập nhật.              |
| Sửa số phần                     | Menu chỉ cho sửa khi món còn dự kiến. Alert nhập số từ 0,1 tới 20, chấp nhận số lẻ.                                              | Tái dùng editServings và quy tắc Rust. Host Ionic mở alert, Rust quyết định lỗi, chặn gửi đôi và thời điểm đóng.            | Rỗng, NaN, sát ngưỡng, nhấn hai lần, đổi trạng thái món hoặc đổi ngày khi alert mở.                                 |
| Di chuyển hoặc sao chép một món | Menu giữ ngày, slot, id. Di chuyển kiểm bữa đích hiện tại. Sao chép chọn ngày khác, giữ loại bữa.                                | Tái dùng movePlannedDish, getCopySource và chuỗi ghi hiện có. Giữ thông báo và vòng đời đóng menu trước khi mở picker.      | Đích cùng slot, ngày đổi khi đang chọn, đích thiếu, hai lần chọn và món có ảnh đã chốt.                             |
| Hôm qua và tuần trước           | Hôm qua chỉ điền ngày rỗng. Sao chép tuần cần xác nhận, chỉ thay món dự kiến và giữ món đã ăn.                                   | Dùng copyDayIntoEmpty/copyPreviousWeek theo giao dịch hiện có và tuần đích đã xác nhận.                                     | Nguồn trống, ngày đích vừa có món, đổi tuần khi đang xác nhận, số món và số ngày trên toast.                        |
| Xóa và hoàn tác                 | Xóa trả snapshot. Mỗi toast FIFO có hạn tám giây riêng. Undo loại phần tử trước khi gọi callback khôi phục.                      | Tái dùng deletePlannedDish/restorePlannedDish và receipt gắn binding. Đưa timer/queue vào session Rust của Calendar.        | Nhiều lần xóa, hết hạn độc lập, hủy toast, retry, đổi chủ và callback chậm. Không khôi phục nhầm tài khoản.         |
| AI gợi ý trong picker           | MenuSuggestionAi chọn từ thư viện thật. Gợi ý không tự ghi món; người dùng chọn số phần và đồng ý.                               | Tái dùng prepareMenuSuggestion và Groq Android thuần. Điều phối request theo chủ, generation, ngày, bữa và picker còn mở.   | Thiếu khóa, ngoại tuyến, id lạ, không còn món hợp lệ, đổi bữa/đóng picker giữa phản hồi; mở màn không gửi AI.       |
| AI lập lịch ngày                | MealPlanAi dùng mục tiêu, số đã ăn, các bữa đã ghi và thư viện. Trang đọc lại trước khi replaceCurrentDatePlan.                  | Đối chiếu riêng prompt/schema, ngân sách và biến đổi kết quả. Dùng replaceDatePlan; danh sách rỗng phải giữ lịch.           | Năng lượng đã đủ, thay mục tiêu, đổi ngày, thêm bữa khi chờ, id lạ, số phần làm tròn và lỗi quota/network.          |
| Tạo món, Settings và các tab    | Tạo món đi qua `/tabs/management/dish/new` sau đóng picker. Component đích có canDeactivate khi người dùng đã nhập.              | Dashboard và Calendar dùng chung host tab độc lập. Chỉ bàn giao Angular khi vào màn còn phụ thuộc Angular.                  | Back vật lý, tab đang chọn, Back nút thanh công cụ, hủy bỏ form giữ URL/tên đã nhập và deep link có query/fragment. |
| Dữ liệu thay ở màn khác         | Lưu ảnh, sửa kho món hoặc nguyên liệu làm đổi dữ liệu Calendar. Tick và dữ liệu từ seed kích đọc lại.                            | Một bộ phát invalidation cho cùng binding. Giữ tick sau commit, xử lý cả khi đang bàn giao document.                        | Calendar mở rồi quay lại từ Dashboard sau lưu ảnh; recipe sửa nguyên liệu; không đọc lại dưới chủ cũ.               |

Các test nguồn nằm ở `calendar.page.spec.ts`, `calendar.store.spec.ts`, `calendar.parity.ts`, các parity picker và bộ tuần/tổng kết.
Các ca giao dịch và hợp đồng dữ liệu nằm ở `crates/healthmate-capacitor/tests`, các repository bữa, công thức và các oracle đi kèm.
Hàm AI cho picker và hàm AI thay lịch ngày có hợp đồng khác nhau. Lát Groq đã có cung cấp vận chuyển; không tự động chuyển các quy tắc lập lịch.

Trong picker, nút cộng/trừ đi theo bước 0,5 và chặn trong 0,5–20 phần. Alert sửa món đã lên lịch nhận số lẻ tự nhập trong 0,1–20.
Cử chỉ ngày đăng ký ngưỡng 30 px và chỉ đổi ngày khi kéo ít nhất 60 px. Kéo sang trái đi tới ngày kế.
AI lập lịch một ngày có giới hạn 2.048 token và thời hạn 45 giây. Không gửi yêu cầu khi đã đủ ngân sách theo quy tắc cũ.

## Chia việc theo tệp

Các đường dẫn mới dưới đây là đề xuất khi bắt đầu triển khai. Không giao hai người sửa cùng barrel/route.

| Trách nhiệm                      | Tệp riêng                                                                                                                        | Phụ thuộc                                                                                       |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Điều phối và đọc dữ liệu         | `crates/healthmate-leptos/src/calendar_startup/{state,hydration}.rs`; `src/app/features/calendar/leptos/standalone/data.ts`      | Dùng API hydration đã chốt và cùng dữ liệu profile/seed/account.                                |
| Thao tác món, cảnh báo và undo   | `calendar_startup/{commands,undo}.rs`; fixture `tests/calendar-commands.mjs`                                                     | Hợp đồng đọc/ghi và receipt có trước. Không viết lại thuật toán SQLite.                         |
| Overlay ngày, bữa, menu, ghi món | `calendar_startup/{overlays,logging}.rs`; `src/app/features/calendar/leptos/standalone/overlays.ts`                              | Dùng cùng state/command; giữ các shared component Angular làm đối chứng cho các màn dùng chung. |
| AI theo ngày và bữa              | `calendar_startup/proposals.rs`; `src/app/core/services/ai/calendar-groq.ts`; các oracle prompt và ngân sách                     | Dùng facade Groq hiện có và DTO đã so; không đưa raw key vào WebView.                           |
| Route, shell và kiểm tích hợp    | `calendar_startup/mod.rs`; `src/app/features/calendar/leptos/standalone/entry.ts`; các điểm vào Dashboard/Calendar cùng `lib.rs` | Một người duy nhất nối barrel, route và chủ lifecycle sau khi những phần trên ổn định.          |
| Nghiệm thu độc lập               | Test browser `crates/healthmate-leptos/tests/calendar-startup.mjs` và driver Android ngoài repo                                  | Cần APK có SHA, source tree, hai tài khoản, dữ liệu ngày/tuần và cổng AI tổng hợp.              |

## Thứ tự thực hiện

1. Ghi các snapshot ngày, tuần, picker, overlay và thay đổi SQLite từ bản Angular gốc. Chụp cả nhãn, focus, toast và trạng thái nút.
2. Cho trang Angular/Leptos hiện tại gọi cùng controller Rust của Calendar. Chạy các ca đọc, mutation và undo trước khi thay route.
3. Bổ sung những cổng Android thuần còn thiếu. Ưu tiên đọc thư viện/gần đây, giao dịch của món và dữ liệu AI theo ngày.
4. Chuyển lần lượt overlay sang Rust/DOM. Giữ các control dùng chung của Angular cho màn khác tới khi đối chiếu chúng độc lập.
5. Ghép lịch vào session tài liệu sau đăng nhập. Dashboard ↔ Calendar phải giữ cùng binding, ngày/view, nháp ảnh và lịch sử điều hướng.
6. Chạy preview production, dùng thống kê bundle và WASM thật để xác nhận không tải Angular ở cold Calendar hoặc khi đổi giữa hai tab Rust.
7. Kiểm trên API 37 với SQLite native, Back vật lý, PhotoPicker/ghi ảnh ảnh hưởng Calendar và một form tạo món chưa lưu. Chụp lại từ cùng fixture.
8. Chỉ đổi cờ mặc định sau khi cả UX, lưu dữ liệu và chuyển giao sang Angular đạt đối chiếu.

## Các dấu hiệu hoàn tất

- Khi app mở trực tiếp Calendar, WebView hiện đúng ngày hoặc tuần, đúng dữ liệu, đúng quyền tài khoản và không tải chunk Angular.
- Trên Dashboard, thêm bữa và chọn món chờ mở đúng lịch. Đi lại giữa hai màn không khởi động Angular và không làm mất bản nháp.
- Mọi overlay hiển thị nhãn/role/nút, cho phép hủy, giữ focus hợp lệ và không tạo thao tác ghi khi người dùng hủy.
- Đổi tab, chỉnh món hoặc thêm công thức có điểm bàn giao rõ. Ionic có trang nguồn trong outlet trước lần chuyển màn cần Angular.
- Kết quả SQLite và các lần gọi plugin khớp cho ghi/hoàn tác/copy/AI; payload phản hồi muộn không thay dữ liệu của ngày hoặc người dùng mới.
- Ghi riêng runtime thiếu plugin và lỗi đọc dữ liệu; màn dự phòng không tính vào kết quả standalone. Dùng cùng nguồn APK khi so ảnh/DOM.

## Hợp đồng giữa các phần triển khai

Bộ điều khiển giữ cùng owner và generation với Dashboard. Adapter dữ liệu ở `src/app/features/calendar/leptos/standalone/data.ts` xuất `openCalendarData(lease)`.
Lease gồm `ownerId`, `generation` và `isCurrent()`. Các phương thức day(date), range(start,end), totals(date), catalog() và recent(limit) trả về DTO đang dùng.
Calendar truyền 20 khi đọc mục gần đây. Adapter command nhận MealLogCommand với cấu trúc của plugin, không nhận SQL.
Hai phương thức remove(id) và restore(receipt) trao lại chính tham chiếu đối tượng. Rust giữ tham chiếu trong RAM suốt thời hạn undo.
Cổng AI ở `src/app/features/calendar/leptos/standalone/proposal.ts` nhận cùng lease. calendarMenuProposal và calendarDayProposal không ghi cơ sở dữ liệu.
Hàm loggedMealContext cung cấp số dinh dưỡng đã ăn, tập bữa đã ghi và khóa so sánh của đúng ngày.
Điểm vào hiện hành tiếp tục qua Angular cho tới hết các phép đối chiếu. Tách phần dữ liệu và AI khỏi việc thử route.

## Kết quả đối chiếu trình duyệt

Chrome chạy 27 ca trên đường gọi của trang gốc. Bộ tích hợp sau khi sửa chạy đủ 40 ca thành công.
Các ca dùng WASM thật cùng hàm nạp lịch, bộ chọn món, dữ liệu món chờ và tham chiếu hoàn tác.
Hai lỗi từ đợt rà soát độc lập có phép kiểm đỏ trước khi sửa.

- Khi quay lại từ Cài đặt, Calendar nhận lại ngày và hồ sơ hiện tại trước khi vẽ.
- Khi lưu khẩu phần cũ xong, hộp thoại mới người dùng vừa mở vẫn hiển thị.
- Khi chọn Hôm nay, Calendar bỏ ghim và chuyển ngày qua nửa đêm. Ngày quá hạn dừng ở biên ±365.
- Khi đổi chủ, phiên, ngày, mục tiêu hoặc lượt yêu cầu, phản hồi AI cũ không ghi kế hoạch.

Hai kịch bản trình duyệt chạy riêng trên bản ứng viên `f6ffe6c0`.
Mở Lịch ăn, đổi qua Tổng quan rồi quay lại không tải gói Angular.
Mở trình sửa món lần đầu vẫn khởi động Angular và dùng hộp thoại xác nhận khi rời mẫu đang sửa.
Kịch bản Tổng quan giữ bản nháp ảnh và nhận xét qua lần nhấn Quay lại từ Cài đặt.
Sau khi lưu ảnh, Calendar đang nằm trong bộ nhớ đọc lại dữ liệu.
Các kịch bản này dùng cầu nối Android giả lập. Phép kiểm trên Android dùng SQLite và plugin thật.

## Hai khác biệt tìm thấy trên Android 17

Trên ứng viên `e6b73822`, nút chọn ngày và nút chuyển tuần có đúng kích thước nhưng thiếu biểu tượng.
Chrome đã tái hiện lỗi bằng cách đọc SVG thật trong shadow root khi chưa tải Angular.
Bản `0a4c445c` đăng ký đủ biểu tượng. Ảnh ngày và tuần trên máy ảo khớp từng pixel với bản đối chứng.

Trên bản đối chứng `56ea79b5`, nút Back giữ menu HTML, bộ chọn ngày và hai hộp xác nhận.
Cùng nút Back đóng cửa sổ Ionic chỉnh khẩu phần và thư viện món.
Ứng viên `0a4c445c` đóng cả bốn hộp HTML. Trace ghi cùng Activity, PID, URL, lịch sử và trạng thái foreground trước và sau.
Lỗi cũng xuất hiện khi mở thẳng Lịch ăn và khi quay về từ Cài đặt.
Phép kiểm trình duyệt đã tái hiện lỗi, rồi chạy thành công với nhánh Back mới trong Rust.

Khi so thao tác chuyển rồi sao chép món, phép kiểm chờ đúng UUID xuất hiện trong hàng Bữa tối.
Cả hai bản đều sao chép món sang Bữa tối hôm sau với 2,5 khẩu phần.

## Nghiệm thu Android 17

Bản đối chứng có SHA-256 `56ea79b533b03ffe470f80917b20345a97a065d325bd49fbf0b0d070539f03a2`.
Bản cuối có SHA-256 `f2b727bcf8dc35268368adbf725a6574a07451e124a7b8fe7073572fc6674e0a`, từ cây Git `b26a2986c78698fa62eec5b2c6440f147139c53b`.
Máy ảo chạy API 37, ARM64 và trang nhớ 16 KiB. Mỗi bản bắt đầu với hai tài khoản thử mới và cùng dữ liệu bữa ăn.
[APK, gói Angular, WASM và nguồn](</Users/khanhhuynh/.codex/visualizations/2026/11/28/01a220fb-eea4-7783-9fa4-e52500fb4c33/capacitor-leptos-mobile-services/standalone-calendar-workout-api37/artifacts.json>).

- Mở thẳng Lịch ăn gọi `openStandaloneCalendar` và đọc SQLite. Ứng viên tải 0 gói Angular. Bản đối chứng tải cả hai gói đã nhận diện.
- Vào từ món chờ đặt focus đúng UUID trong Bữa trưa. Vuốt sang ngày mai rồi quay lại trả đúng ngày.
- Ghi, bỏ đánh dấu, sửa 2,5 phần, chuyển, sao chép, xóa, hoàn tác và thêm từ thư viện đều khớp dữ liệu SQLite.
- Cả hai bản sao chép đúng ngày và tuần. Quay lại từ Cài đặt về Lịch ăn. Hủy thoát trình sửa giữ nguyên nội dung.
- Nút Back giữ bốn hộp HTML và đóng hai cửa sổ Ionic. Hai bản đều giữ đúng menu sau khi quay về từ Cài đặt.
- Sau khi đổi từ A sang B, B thấy 0 món của A. Đăng nhập lại A khôi phục đúng bốn dòng đã lưu.
- Phản hồi AI đến sau khi đổi ngày hoặc tài khoản không ghi bữa. Phép thử thay phản hồi Groq và trạng thái mạng tại cầu nối.

[So sánh các thao tác và SQLite](</Users/khanhhuynh/.codex/visualizations/2026/11/28/01a220fb-eea4-7783-9fa4-e52500fb4c33/capacitor-leptos-mobile-services/standalone-calendar-workout-api37/functional-comparison.json>).

Mười hai trạng thái có cùng nhãn điều khiển, thứ tự, trạng thái nút và tọa độ.
Khi bỏ đánh dấu, giờ ghi bữa thực tế là 13:15 và 13:16. Hai nút cùng hiển thị “Bỏ đánh dấu”.
Ảnh WebView khớp từng pixel ở 11 trạng thái. Ảnh hệ thống Android khớp ở bốn trạng thái, gồm cửa sổ chỉnh khẩu phần.
Chênh lệch lớn nhất trên ảnh hệ thống nằm ở lớp nền sau menu. Cả hai ảnh WebView đều hiển thị đúng lớp nền tại vùng đó.
Sau khi hiệu ứng dừng, ba cặp ảnh WebView của gợi ý AI khớp từng pixel. Ảnh hệ thống vẫn lệch 94 pixel tại tay nắm.
[So sánh ảnh và DOM](</Users/khanhhuynh/.codex/visualizations/2026/11/28/01a220fb-eea4-7783-9fa4-e52500fb4c33/capacitor-leptos-mobile-services/standalone-calendar-workout-api37/comparison.json>).

Hai kịch bản trình duyệt chạy riêng trên đúng tài nguyên trong APK cuối.
[Lịch ăn](</Users/khanhhuynh/.codex/visualizations/2026/11/28/01a220fb-eea4-7783-9fa4-e52500fb4c33/capacitor-leptos-mobile-services/standalone-calendar-workout-api37/final-calendar-browser.json>).
[Tổng quan](</Users/khanhhuynh/.codex/visualizations/2026/11/28/01a220fb-eea4-7783-9fa4-e52500fb4c33/capacitor-leptos-mobile-services/standalone-calendar-workout-api37/final-dashboard-browser.json>).
Runner đã dừng máy 5732 và thu hồi đĩa thử.

## Hợp đồng điều hướng cho các màn tiếp theo

Tổng quan và Lịch ăn dùng chung một document, một phiên tài khoản và một bộ lắng nghe Android.
Mỗi tab giữ trạng thái riêng của đúng chủ và thế hệ đăng nhập. Đổi chủ hoặc thế hệ phải hủy cả nhóm.

| Điểm vào | Trạng thái khi quay lại | Nút Quay lại |
| --- | --- | --- |
| `/tabs/dashboard`, `/tabs/calendar` | Giữ ảnh, nhận xét, ngày, chế độ tuần và yêu cầu mở bữa theo phiên. | Đóng hộp thoại trước. Khi ở gốc tab, giữ hành vi Android đã đo. |
| `/tabs/management` | Tải lại hàng và số tham chiếu sau khi đóng trình sửa món hoặc nguyên liệu. | Hủy menu đang mở. Chuyển trình sửa sang Ionic khi cần bảo vệ bản nháp. |
| `/training/today`, `/training/session` | Đọc buổi tập đang hoạt động theo tài khoản. SQLite giữ UUID và số hiệp. | Đóng hộp thoại trước. Từ buổi tập về trang Hôm nay. |
| `/settings` và trình sửa | Giữ màn nguồn khi mở Cài đặt từ bất kỳ tab nào. | Trình sửa về Cài đặt. Cài đặt về đúng màn nguồn. |

Chỉ có bốn tab. Cài đặt dùng lịch sử màn hình riêng.
Mỗi phần có cờ thử riêng. Khi qua màn còn cần Angular, shell cài đúng trang nguồn vào Ionic trước lần điều hướng đầu tiên.
Nếu người dùng hủy điều hướng, shell giữ bản nháp và URL hiện tại.
Phép thử từng phần kiểm tra URL có query và fragment, quyền truy cập dữ liệu, cùng lần nhấn Quay lại thật.
