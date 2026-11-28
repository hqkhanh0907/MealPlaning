# Lịch sử tập luyện độc lập

Nguồn đối chiếu là `40a78411`. Tab Lịch sử mở `/training/history`. Đường dẫn `/tabs/fitness/history` chuyển đến cùng màn. Today và Session đã có bộ điều khiển riêng.

| Luồng | Điểm vào hiện tại | Hợp đồng cần giữ |
|---|---|---|
| Vào màn | `FitnessHistoryPage.refresh`, `WorkoutRepository.recentSessions(20)` | Lấy tối đa 20 buổi có `completed_at`, sắp theo ngày và giờ hoàn tất giảm dần. Danh sách hiện tại kết thúc tại đây. |
| Mở chi tiết | `history.page.html`, `LeptosWorkoutHistory.snapshotFor` | Giữ thứ tự bài và hiệp, số hiệp đã ghi, hiệp bỏ qua, ghi chú và hướng dẫn đơn vị. |
| Xem xu hướng | `refreshTrend`, `progressSummary`, `weeklyVolumes` | Đủ tám tuần từ thứ hai, điền tuần trống bằng 0. Lỗi thống kê cho phép tải lại riêng. |
| Sửa hiệp | `canEditSet`, `saveSet`, `reviseCompletedSet` | Kiểm hiệp đã ghi và đơn vị. Chuyển tạ mỗi tay thành tổng tạ. Giữ thông số khác và cập nhật thống kê sau giao dịch. |
| Xóa | `requestDelete`, `confirmDelete`, `deleteCompletedSession` | Hủy bước xác nhận giữ dữ liệu. Xác nhận chỉ xóa buổi đã hoàn thành cùng các hàng con. Xóa là vĩnh viễn. |
| Tập lại | `prepareReplay`, `FitnessStore.previewReplay`, `startReplay` | Chỉ hiện cho buổi tự do có bài. Kiểm dụng cụ, nơi tập và buổi đang diễn ra. Tạo buổi mới từ bản xem trước và giữ nguyên buổi nguồn. |
| Rời màn | `ionViewWillLeave`, `clearAction`, `WorkoutNavigation` | Vô hiệu kết quả xem trước cũ. Back quay về nguồn điều hướng. Tiếp tục buổi đang tập mở Session. |

## Phân công

Module mới trong `crates/healthmate-capacitor/src/fitness_history.rs` cung cấp các thao tác đọc lịch sử, xu hướng và xóa buổi theo tài khoản. Bộ so SQLite nằm tại `crates/healthmate-capacitor/tests/fitness_history.rs`. Sửa hiệp và tập lại dùng các lệnh native hiện hành.

Module mới trong `crates/healthmate-leptos/src/fitness_history_startup/` quản lý chọn buổi, biểu mẫu, xác nhận và các phản hồi bất đồng bộ. Cổng WebView, cờ thử và các phép đối chiếu giao diện nằm trong `src/app/features/fitness/leptos/history-standalone/`. Chủ shell giữ router, khai báo module, danh sách lệnh Java và bộ điều phối.

## Phép kiểm trước khi bật

1. Đối chiếu SQLite thật cho dữ liệu rỗng, danh sách hơn 20 buổi, thứ tự thời gian, tuần giao năm và các hiệp khác đơn vị.
2. So dữ liệu biểu đồ, tải tập theo cơ, sức mạnh, cân nặng và nguồn số đo với WorkoutRepository tại commit gốc.
3. So sửa hiệp, từ chối sai đơn vị, hủy xác nhận xóa, mất phản hồi sau commit và hoàn tác giao dịch khi xóa lỗi.
4. So xem trước, tranh chấp với buổi đang tập, hủy thao tác, chuyển tài khoản và mất quyền trong lúc chờ.
5. Kiểm tập lại tạo UUID mới. So từng hàng buổi, bài và hiệp nguồn trước và sau khi mở buổi mới.
6. Kiểm qua đường dẫn History thật trên hai APK. So ảnh, Back, hộp xác nhận, SQLite và phiên tài khoản trước khi bật cờ mặc định.

## Kết quả đã có trên máy phát triển

Bộ so sánh chạy 25 trường hợp qua WorkoutRepository tại `40a78411` và Rust với cùng dữ liệu SQLite. Cả 25 kết quả trùng khớp. Bốn phép kiểm Rust release đều đạt. Bộ điều hợp NativeDatabase và migration lấy từ cây nguồn đang kiểm. Các phép đọc giữ nguyên phiên bản workspace và không lên lịch đồng bộ. Xóa buổi thiếu không ghi gì. Lỗi giữa ba lệnh xóa hoàn tác cả giao dịch.

Khi tám nhóm cơ có cùng khối lượng, truy vấn SQLite gốc lấy sáu khóa theo thứ tự giảm dần. Tương tự, hai bài có cùng ước tính sức mạnh xếp theo mã giảm dần. Cổng lịch sử dùng thứ tự đã đo trước khi cắt danh sách hoặc làm tròn. Cổng Day giữ thứ tự trước đó.

Một phép thử bỏ phản hồi sau khi xóa, mở lại cơ sở dữ liệu và kiểm buổi đã biến mất. Phép thử tập lại đối chiếu buổi nguồn trước và sau khi tạo UUID mới, bao gồm các bài, ghi chú và hiệp đã ghi.

Mười bốn ca Chrome đã đạt trên bản WASM `b38dde7b`. Mười ca kiểm nhãn, hiệp bỏ qua, sửa hiệp theo giây hoặc số lần, xóa, tập lại và lỗi thống kê. Bốn ca kiểm chuyển phiên, đóng màn và phân biệt lỗi mới với phản hồi cũ. Phép thử Ionic tháo nội dung ngay sau khi gắn màn và sau khi vào màn. Cả hai thời điểm đều không ghi lỗi.

Trên cây tích hợp `303f5af2`, Chrome chạy lại 14 ca trên và 17 ca hiện hành của màn Angular. Cả 31 ca đều đạt với WASM `c630e1d2`. Clippy kiểm cả mã host và WASM. Cả 17 phép kiểm Rust của crate Leptos đều đạt.

Khi lệnh tập lại đã trả UUID mới, bộ điều khiển ghi nhận buổi đang tập trước khi đọc chi tiết. Lỗi đọc buổi hoặc hiệp gần nhất đều cho chọn “Tiếp tục buổi đang tập”. Mỗi ca ghi đúng một buổi. Khi sửa hoặc xóa thành công, màn hình báo thay đổi dữ liệu đúng một lần.

Hai ca về nguồn dữ liệu đã khớp trên cả hai bản. Hồ sơ 64,25 kg cho số hiển thị 64,3 kg. Mười ba tuần liên tiếp cho chuỗi 12 tuần.

Chạy `cargo test --release --locked --manifest-path crates/healthmate-capacitor/Cargo.toml --test fitness_history` cho cổng native. Từ bản xuất mã, trỏ `WORKOUT_MOVEMENT_ORACLE_REPO` tới kho chứa commit gốc.

## Đối chiếu trên Android 17

Trên emulator 5740, APK đối chứng `61b1c300` và APK cuối `b87ae394` đều lưu 14,5 kg mỗi tay × 9 lần thành 29 kg × 9. Tập lại tạo một UUID mới với 0 hiệp và giữ nguyên từng hàng của buổi nguồn. Xóa buổi nguồn cần xác nhận và giữ lại bản mới. Cả hai bản khôi phục đúng tài khoản ban đầu sau phép thử. Dữ liệu hai tài khoản đối chứng giữ nguyên.

Đường dẫn cũ, URL trực tiếp và nút Quay lại của Android đều đạt. Năm cặp ảnh WebView trùng từng pixel. Năm cặp ảnh toàn màn hình chỉ khác 394 pixel trong đồng hồ hệ thống. Cả ba trạng thái sửa hiệp, xem trước và xác nhận xóa đều hiện trọn trong khung đo sau khi cuộn.

Phép đối chiếu cuối có SHA-256 `7d94541450bcb635588d0c6c8ab62db60edf7aa90d973c39304513130b42dd72`. [Ảnh, số liệu và hai APK](/Users/khanhhuynh/.codex/visualizations/2026/11/28/01a220fb-eea4-7783-9fa4-e52500fb4c33/capacitor-leptos-mobile-services/management-editors-history-api37/history-final-comparison.json)

## Chạy lại phép so giao diện

`openTrainingPanel` dùng chung phiên tài khoản cho Hôm nay, Buổi tập và Lịch sử. Khi đổi màn, nó tháo màn trước. Lời đáp cũ không thể mở lại màn đã đóng.

Khi người dùng đang tập lại, Lịch sử chuyển đến phiên đang chạy. Quay lại từ Buổi tập mở Hôm nay. Quay lại từ Lịch sử trả về nguồn mở Tập luyện. Giáo án và Bài tập tiếp tục mở trong Ionic. Khi quay về Lịch sử trong Ionic, ứng dụng chỉ hiển thị thanh tab của Ionic.

Chín phép kiểm chạy qua `node --test src/app/features/fitness/leptos/history-standalone/history-routing.oracle.cjs`. Angular bỏ query và fragment khi chuyển từ đường dẫn cũ `/tabs/fitness/history`. Angular giữ cả hai khi mở thẳng `/training/history`. Phép so dùng Router thật và bảng route của ứng dụng.

Bộ đóng gói tách JavaScript của Lịch sử thành tệp tải riêng khi mở màn lần đầu. Hai lần mở liên tiếp dùng chung một lượt tải và chỉ lượt mới nhất gắn giao diện. Sau khi tài khoản rời ứng dụng, bộ điều khiển giải phóng kết quả đến muộn.

Chrome đã chạy bản production của cây `303f5af2` với cờ Lịch sử bật. Mở Hôm nay ghi nhận 0 lượt tải tệp JavaScript Lịch sử. Mở Lịch sử ghi nhận đúng 1 lượt. Tệp này có 2.706 byte trước khi nén truyền tải.

Phép thử đi từ Quản lý qua Lịch sử rồi trở lại đúng URL gốc. Hai luồng tập lại và tiếp tục dùng cùng UUID. Chuyển qua Giáo án hoặc Bài tập rồi trở lại chỉ còn một thanh tab. Cả bộ thử Hôm nay/Buổi tập và bộ thử Lịch sử kết thúc với nhật ký lỗi Chrome trống.

Tạo bộ WASM từ cùng nguồn trước khi chạy Chrome.

```sh
node scripts/build-leptos.mjs
npx ng test --configuration=leptos-parity --watch=false --browsers=ChromeHeadless \
  --include='src/app/features/fitness/leptos/history-standalone/*.parity.ts' \
  --include='src/app/features/fitness/leptos/history-standalone/*.spec.ts' \
  --include='src/app/features/fitness/history/history.page.spec.ts'
```

Sau khi dựng Angular với `--stats-json`, chạy `node crates/healthmate-leptos/tests/dashboard-startup.mjs <browser> <stats.json> <report.json> fitness-history`. Chạy lại lệnh với `fitness` để kiểm Hôm nay và Buổi tập.
