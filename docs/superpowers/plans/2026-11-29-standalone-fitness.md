# Màn Tập luyện độc lập

Đường vào `/tabs/fitness` chuyển sang `/training/today`. Hôm nay, Giáo án, Bài tập và Lịch sử dùng thanh điều hướng riêng. `/training/session` mở ngoài thanh này. Màn kết thúc là một bảng trượt trên buổi tập.

| Màn | Nguồn đối chiếu | Hành vi cần giữ và chủ sở hữu |
|---|---|---|
| Hôm nay | WorkoutToday, FitnessStore.initialize và refresh, workoutDay | Fitness đọc giáo án đang dùng, ngày theo lịch địa phương, bài tập, nơi mặc định và hiệp gần đây. Có buổi đang tập thì hiển thị Tiếp tục. |
| Buổi tập | FitnessPage, FitnessStore, RestTimer, các vùng Leptos entry, tabs, rows | Fitness chọn bài, lưu bản nháp và UUID theo tài khoản, ghi hoặc bỏ hiệp, hiển thị đồng hồ nghỉ và tổng khối lượng. |
| Tổng kết | WorkoutSummaryModal và completionSummary | Fitness đếm hiệp đã ghi, phân biệt hiệp bỏ qua, hiển thị thời lượng, khối lượng, lý do và mức tạ kế tiếp. |
| Giáo án | WorkoutPlans, WorkoutPlanFinder, TrainingPlanRepository | Fitness giữ lựa chọn nơi tập, lịch, hồ sơ, dụng cụ, xem trước và xác nhận. Luồng AI giữ nguyên quyền của tài khoản. |
| Bài tập | WorkoutLibrary, ExercisePickerSheet và ExerciseRepository | Fitness giữ từ khóa, bộ lọc, hướng dẫn, đơn vị và hành động thêm bài vào buổi. |
| Lịch sử | WorkoutHistory, WorkoutRepository và màn chỉnh hiệp | Fitness giữ nhóm tuần, trạng thái mở, sửa hiệp, xem trước nơi tập và chọn Tập lại. |
| Điều hướng, tài khoản, vòng đời | Shell ứng dụng và WorkoutNavigation | Chủ shell nối các đường dẫn. Mỗi phiên giao diện kiểm chủ và thế hệ trước khi công bố kết quả bất đồng bộ. |

Phần đầu sở hữu `crates/healthmate-leptos/src/fitness_startup/` và `src/app/features/fitness/leptos/standalone/`. Cờ mới mặc định tắt. Chỉ nối lệnh ghi đã có ở cổng MealPlanWorkout. Lệnh đọc trạng thái ngày và việc khởi tạo dữ liệu mẫu phải có phép kiểm riêng.

## Các ca đối chiếu

1. Mở Hôm nay với giáo án trống, ngày nghỉ, ngày có bài và buổi đang tập. So nội dung, đường dẫn và điều khiển với WorkoutToday.
2. Bắt đầu buổi, mở lại cùng ID và khôi phục bài đang chọn. Đối chiếu kho SQLite và khóa bản nháp của tài khoản.
3. Nhập tạ mỗi tay, số lần hoặc số giây. Ghi hiệp và bỏ hiệp. Đối chiếu lệnh, UUID, khối lượng, thông báo và đồng hồ.
4. Chuyển ứng dụng ra nền và trở lại. So số giây còn lại và trạng thái nhập liệu với RestTimer.
5. Hoàn thành sau hiệp đã ghi. So thống kê, ghi chú và mức tải đã chọn. Đóng tổng kết rồi quay lại Hôm nay.
6. Đổi tài khoản trong lúc đọc hoặc ghi. Kiểm kết quả cũ không xuất hiện dưới tài khoản mới.

Lượt kiểm Android của các thao tác thêm bài và đánh giá cuối buổi dùng bản nguồn đã khóa riêng. Màn độc lập và cờ định tuyến mới cần một lượt chạy Android riêng.

## Cổng dữ liệu và giao diện

`fitnessHome` đọc giáo án, ngày, danh mục, buổi hiện hành và hiệp trước trong giao dịch chỉ đọc. Lần mở mới dùng hai giao dịch riêng để nạp bài tập và giáo án mẫu. Ngày, hồ sơ và giáo án đang chọn không đổi sau khi nạp.

Oracle gọi TrainingPlanRepository, ExerciseRepository, ExercisePlaceRepository và WorkoutRepository tại `367faac2`. Lần đầu có 415 bài, 4 giáo án, 28 ngày và 67 bài trong giáo án. Workspace tăng 514 và gọi hai lần bảo vệ trước ghi. Lần nạp lại không thêm hàng. Các lệnh cập nhật giáo án vẫn gọi một lần bảo vệ và báo đồng bộ, giống Angular.

Bộ đối chiếu nơi tập bao phủ danh sách mặc định, cắt khoảng trắng, dụng cụ trùng, hồ sơ sai và lần lưu không đổi nội dung. Sau khi ghi thành công nhưng mất lần đọc, bảng chọn thử đọc lại. Cùng một lần nhấn lưu chỉ gửi một lệnh ghi.

Bốn thao tác sửa buổi dùng cổng MealPlanWorkout có kiểm tài khoản và thế hệ. Chúng xóa hiệp, xóa bài, hủy và hoàn tác. Bộ thử so 23 trường hợp với dữ liệu SQLite của repository gốc. Ca riêng bỏ phản hồi sau commit, mở lại và kiểm phiên bản workspace. Đường giao diện chỉ đọc để xác nhận kết quả khi mất phản hồi ghi.

## Phạm vi bàn giao

Chủ shell nối `openFitnessPanel` với `/training/today` và `/training/session` sau cờ `standaloneFitnessEnabled`. UUID buổi đến từ SQLite của tài khoản. Đóng một bảng đang mở sẽ xử lý Back trước khi rời trang. Hàm `refreshWorkoutReminders` dùng hàng đợi cấp tài liệu của shell sau khi kiểm tùy chọn nhắc của người dùng.

Màn buổi dùng lại các vùng Leptos cho nút chọn bài, biểu mẫu, dòng hiệp và hành động. Nó dùng cùng khóa bản nháp, UUID và đồng hồ Rust với FitnessStore. Khi đổi tài khoản hoặc rời trang, panel dỡ cả biểu mẫu và bảng đang mở.

Bảng chọn dùng chỉ mục tìm kiếm Rust đang chạy trong giao diện cũ. Nó giữ từ khóa, bộ lọc nhóm cơ, dụng cụ và nơi tập. Màn sửa nơi tập lưu cùng cấu trúc SQLite với ExercisePlaceRepository. Phần hướng dẫn dùng văn bản và hình cục bộ trong danh mục hiện tại.

Chạy `cargo test --locked --manifest-path crates/healthmate-capacitor/Cargo.toml --test fitness_home --test fitness_session_edit` để so các thao tác dữ liệu. Bản xuất mã cần `FITNESS_HOME_ORACLE_REPO` và `WORKOUT_MOVEMENT_ORACLE_REPO` trỏ về kho có nguồn đối chứng. Chạy `node scripts/build-leptos.mjs`, rồi chạy Jasmine với cấu hình `leptos-parity` và hai mẫu `src/app/features/fitness/leptos/standalone/*.spec.ts`, `src/app/features/fitness/leptos/standalone/*.parity.ts`.

Giáo án, thư viện đầy đủ và lịch sử tiếp tục dùng các đường hiện tại trong lần thử đầu. Việc mở mặc định Hôm nay và Buổi tập còn chờ phép thử qua shell trên Android, ảnh đối chứng, bàn phím, Back và chuyển tài khoản.

## Bằng chứng trước khi nối shell

15 ca Chrome đạt với WASM biên dịch bằng Rust 1.100.1. SHA-256 của WASM là `fcbe0ea24af59071cc519b9f48030ab3096dc17e3f7773d346862a865d77c95c`. Màn độc lập dùng bốn trạng thái Hôm nay làm đầu vào cho cả WorkoutToday cũ và Leptos. Phép kiểm buổi tập gọi FitnessStore cũ, so UUID, tạ, số hiệp, thời gian nghỉ và kết quả tổng kết.

Các phép thử bắt được lỗi lặp hiệp chỉ điền lại biểu mẫu, phản hồi đọc cũ xóa hiệp mới khỏi màn hình và thời gian nghỉ bắt đầu trước khi SQLite trả kết quả. Các ca hồi quy hiện đều đạt. Phần lưu note, tăng tạ, thay bài và bộ lọc có phép đối chiếu riêng.

Bảng hướng dẫn đã phát sự kiện Ionic `ionModalDidPresent` trong Chrome. Phép thử đóng rồi mở lại bảng, đồng thời thu hồi màn khi Ionic còn đang chuyển cảnh. Màn thu hồi nội dung riêng tư, giải phóng bảng một lần và kết thúc không có lỗi từ Ionic.

Bản dựng điều tra của riêng cổng giao diện có 192 mô-đun đầu vào. Danh sách phụ thuộc runtime không chứa Angular hoặc Ionic Angular. Clippy cho wasm32, ESLint và phép biên dịch tệp Sass của màn đều đạt.

## Ghép hai màn Tập luyện vào shell Android

| Đường gọi | Trước | Sau khi bật cờ thử trong bản xuất |
| --- | --- | --- |
| Mở thẳng Hôm nay | Router nạp `/training/today` sau khi kiểm tài khoản và hồ sơ. | Dùng cùng điều kiện. Hiện thanh Tập luyện và bốn mục của nó. |
| Mở thẳng Buổi tập | FitnessStore đọc buổi đang hoạt động của đúng tài khoản. | Đọc qua cổng Rust. Buổi tập dùng toàn màn hình và không hiện thanh tab. |
| Vào từ tab dinh dưỡng | WorkoutNavigation nhớ đường dẫn đầy đủ của tab xuất phát. | Ghi nhớ đường trong document của đúng phiên, gồm query và fragment. |
| Quay lại | Buổi tập về Hôm nay. Hôm nay về tab xuất phát, mặc định Tổng quan. | Nút trên màn và nút hệ điều hành giữ cùng đích. |
| Xem Giáo án, Bài tập hoặc Lịch sử | Router Ionic mở trang con bên dưới thanh Tập luyện. | Angular chỉ nạp khi cần trang con. Khi quay lại, shell gắn panel vào outlet hiện tại. |
| Back khi mở bảng hoặc cảnh báo | Ionic ưu tiên đóng lớp nổi trước khi rời màn. | Trình xử lý ưu tiên 99 của Fitness nhường cảnh báo Ionic có ưu tiên 100. |
| Làm mới nhắc lịch | Quyền thông báo, tùy chọn theo tài khoản và ngày tập quyết định lịch. | Panel yêu cầu runtime hiện hành làm mới. Bản trong Ionic dùng ReminderCoordinator. |

Đường `/tabs/fitness` kế thừa chuyển hướng của router hiện tại. Hai đường thử độc lập là `/training/today` và `/training/session`.
Khi đổi chủ hoặc thế hệ đăng nhập, shell hủy panel và không dùng kết quả SQLite cũ.
Cờ `standaloneFitnessEnabled` giữ giá trị `false` trong mã nguồn khi thử.

Phép kiểm đầu tiên không tìm thấy màn Fitness độc lập trên bản xuất của danh mục đã phát hành.
Bản tích hợp đầu tiên tái hiện một màn Hôm nay trống sau hành trình Lịch sử → Hôm nay → Buổi tập → Hôm nay.
Ionic giữ trang Hôm nay trong outlet con khi chuyển cả outlet cha sang Buổi tập. Wrapper hiện theo dõi vòng đời của outlet cha để gắn lại panel.

Kịch bản trình duyệt sau sửa mở được cả hai đường độc lập và không tải gói Angular.
Nút Back đầu tiên đóng cảnh báo hủy, không xóa buổi tập. Buổi tập quay về đúng tab có query và fragment.
Khi qua Lịch sử, Angular bắt đầu chạy. Sau đó Hôm nay vẫn chỉ có một thanh điều hướng và Buổi tập không có thanh điều hướng.
Thử thu hồi phiên khi đang đọc SQLite đưa ứng dụng về Đăng nhập. Thử bật tùy chọn nhắc sử dụng runtime hiện hành và không hỏi lại quyền.
Các kịch bản Tổng quan, Lịch ăn và Quản lý cũng chạy thành công trên cùng bản xuất. Bốn kịch bản kết thúc với 0 lỗi console.

Trên Android, lần mở danh mục đầu tiên có thể vẫn chờ SQLite khi người dùng đã chọn Tập luyện.
Ứng viên `e20bd3b3` coi việc rời danh mục là lỗi khởi động. Angular khởi động trên Hôm nay rồi Back mở nhầm Tổng quan.
Phép thử giữ một phản hồi danh mục thật, chạm nút đang hiển thị rồi trả cùng dữ liệu. Sổ sự kiện ghi rõ lúc Angular bắt đầu.
Trên bản sửa riêng `50b0fdb8`, cả chạm nhanh, chạm sau khi ổn định và trả dữ liệu đến muộn đều giữ nguyên nguồn có query và fragment.

## Nghiệm thu Android 17

Bản chạy trên máy ảo có SHA-256 bắt đầu bằng `02b99031`. Lệnh `npm run android -- --abi arm64-v8a` dựng lại APK có SHA-256 bắt đầu bằng `02a9248f`.
Hai APK dùng cùng chứng chỉ. Cả 2.122 mục trong gói có cùng đường dẫn và nội dung. Cả hai vượt qua phép kiểm căn chỉnh 16 KiB.
[Kết quả đối chiếu APK Gradle với APK đã cài](</Users/khanhhuynh/.codex/visualizations/2026/11/28/01a220fb-eea4-7783-9fa4-e52500fb4c33/capacitor-leptos-mobile-services/standalone-fitness-shell-api37/gradle-verification/content.json>).

Angular chạy 1.234 ca đạt. Bộ so sánh Leptos chạy 130 ca đạt. Rustfmt, Clippy, các ca Rust của phần lưu trữ, Capacitor và Leptos đều đạt.

Hai bản chạy trên cùng máy ảo ARM64 có trang nhớ 16 KiB. Mỗi lượt chính bắt đầu bằng cài sạch và hai tài khoản thử.
Bản đối chứng là `ef43f758bebce46e59d78ea3af2ec6dc0b87db47a723f6b0460b0ed11453ad4e`.
Bản sửa cuối là `02b99031479debb4a9db6df6faed682cb5e155fe7334638a21f4b42b5cedfd86`, từ cây Git `18b7ba3155914484b8acd7311893e17be13972a2`.

- Mở thẳng Hôm nay và Buổi tập chạy qua Rust. Cả hai đường không tải gói khởi động hoặc gói lõi Angular.
- Back trên cảnh báo hủy chỉ đóng cảnh báo. Cùng UUID buổi tập vẫn ở SQLite và người dùng vẫn đứng trên Buổi tập.
- Quay từ Lịch sử qua Hôm nay và Buổi tập giữ bản nháp 14 kg, 4 lần và ghi chú riêng của A.
- Quay khỏi Tập luyện trả đúng `/tabs/management?origin=a%2Fb%20c&flag=x%26y#training` cả khi phản hồi ban đầu của danh mục đến muộn.
- Bàn phím hệ thống nhận 12,5 kg mỗi tay. Ghi 6 lần lưu 25 kg trong SQLite, tương ứng tổng 150 kg.
- Bộ đếm nghỉ chuyển từ 1:30 sang 1:29. Sau hành trình bàn giao qua Ionic, cả hai bản hiển thị 0:00.
- Tài khoản B không có buổi tập hoặc hiệp của A. Khi A đăng nhập lại, UUID, số hiệp và bản nháp vẫn khớp.

Phép thử nghiệp vụ riêng ghi bốn dòng có UUID khác nhau. Ba hiệp tham gia tổng kết, còn một hiệp có trạng thái bỏ qua.
Kết quả là 200 kg. Bảng tổng kết, nơi tập đã chọn và dữ liệu hai tài khoản giữ nguyên sau thử.
Người dùng thêm ghế vào danh sách dụng cụ của phòng tập đã có tạ đơn. SQLite giữ đúng phòng tập sau khi kết thúc.
[Phép đối chiếu nghiệp vụ](</Users/khanhhuynh/.codex/visualizations/2026/11/28/01a220fb-eea4-7783-9fa4-e52500fb4c33/capacitor-leptos-mobile-services/standalone-fitness-shell-api37/fitness-business-final-comparison.json>).

Trên ứng viên đầu, nút Thêm bài tập thiếu hình dấu cộng. Hai nút Bỏ qua và Lặp hiệp bị thu hẹp.
Vùng nhập hiệp ngắn hơn bản cũ 16 px. Bản sửa khôi phục biểu tượng và cách phân bố phần tử bên trong lưới.
Trên bản cuối, màn Buổi tập trống và biểu mẫu đã ghi hiệp khớp từng pixel ở ba vị trí cuộn 0, 200 và 420 px.
Phép so gồm ảnh hệ thống, ảnh WebView và tọa độ từng điều khiển.
[So sánh hình học](</Users/khanhhuynh/.codex/visualizations/2026/11/28/01a220fb-eea4-7783-9fa4-e52500fb4c33/capacitor-leptos-mobile-services/standalone-fitness-shell-api37/geometry-comparison.json>).

Hai ảnh gõ số ban đầu lệch trong phần chữ đang có con trỏ. Lượt chụp lại dùng cùng thao tác chạm, gõ 12.5 và nhấn phím End.
Giá trị, vùng cuộn ngang và tọa độ trường không lệch nhau. Khi bỏ focus, ảnh hệ thống và ảnh WebView đều khớp từng pixel.
Khi giữ focus, các cặp ảnh khớp hoàn toàn hoặc lệch đúng 78 pixel trong con trỏ nhấp nháy rộng 2 px.
[Đối chiếu bàn phím và con trỏ](</Users/khanhhuynh/.codex/visualizations/2026/11/28/01a220fb-eea4-7783-9fa4-e52500fb4c33/capacitor-leptos-mobile-services/standalone-fitness-shell-api37/caret-comparison.json>).

Máy chủ thử nghiệm từng thiếu dung lượng khi đang đọc lại dữ liệu đối chứng. Máy ảo tạm dừng và tiếp tục với cùng PID, cùng mã khởi động.
SQLite của A qua `PRAGMA quick_check`. Phép kiểm nghiệp vụ đọc lại bốn dòng và biên nhận đã có, không ghi lại các hiệp.
[Tình trạng máy ảo khi tiếp tục](</Users/khanhhuynh/.codex/visualizations/2026/11/28/01a220fb-eea4-7783-9fa4-e52500fb4c33/capacitor-leptos-mobile-services/standalone-fitness-shell-api37/host-memory-recovery.json>).
