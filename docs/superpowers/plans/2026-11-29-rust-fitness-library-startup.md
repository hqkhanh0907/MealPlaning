# Thư viện bài tập trên Android

Route chính là `/training/exercises`. WorkoutLibrary mở ExercisePickerSheet ở chế độ toàn trang. Chọn một hàng mở hướng dẫn. Bộ chọn trong buổi tập dùng hàng kết quả tương tự nhưng ghi bài tập khi chọn.

| Điểm vào hiện tại                         | Hành vi đối chiếu                                                                                                                 | Phép thử                                                                                                            |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| WorkoutTabs và WorkoutNavigation          | Bốn tab tập luyện, nút quay lại giữ đúng nguồn ban đầu.                                                                           | Vào từ Hôm nay, Giáo án, Lịch sử và qua đường dẫn trực tiếp.                                                        |
| WorkoutLibrary.ionViewWillEnter           | FitnessStore gộp khởi tạo đồng thời. Seed thành công rồi lấy tối đa 1000 bài, sắp compound trước isolation, sau đó theo tên Việt. | Đối chiếu thứ tự ID và đảm bảo có thể thử lại khi seed hoặc đọc lỗi.                                                |
| ExercisePickerSheet.ngOnInit              | Tải riêng ba hồ sơ nơi tập. Lỗi tải nơi tập không xóa danh mục đã đọc.                                                            | Gây từng lỗi độc lập và bấm nút Thử lại đúng vùng.                                                                  |
| LeptosExercisePicker và ExerciseDiscovery | Tìm không phân biệt dấu. Ưu tiên nhóm cơ chính rồi cơ phụ. Trang đầu 40 bài, nút xem thêm tăng 40.                                | So thứ tự và nhãn với Angular, bao gồm dữ liệu thiếu dụng cụ và bài tự tạo.                                         |
| Bộ lọc và chip                            | Lọc theo nơi, nhóm cơ, dụng cụ hoặc kết hợp. Đổi bộ lọc giữ từ khóa. Xóa từng chip và xóa từ khóa là hai tác vụ riêng.            | So số bài và hàng đầu sau mỗi lần chọn, xóa và phân trang.                                                          |
| Nơi tập và nơi tập mặc định               | Chọn nơi trong thư viện chỉ lọc kết quả. Lưu tên và danh mục dụng cụ cập nhật đúng hồ sơ trong SQLite.                            | Phân biệt danh sách dụng cụ trống với chưa khai báo. Kiểm tên bắt buộc, giới hạn 48 đơn vị UTF-16 và chống lưu lặp. |
| ExerciseGuideSheet                        | Hiện mục đích, dụng cụ, hướng dẫn từng bước và hình WebP. Nếu thiếu hình, ẩn riêng khung lỗi và giữ phần hướng dẫn.               | So thông tin bài, nguồn, nhãn ảnh, lỗi một khung, lỗi toàn bộ và bài chưa có hướng dẫn.                             |
| Nút Back, bàn phím và chuyển tab          | Từ nơi tập trở về bộ lọc, rồi trở về kết quả. Đóng hướng dẫn trả về đúng danh sách.                                               | Đối chiếu vị trí focus, lịch sử điều hướng và dữ liệu khi quay lại.                                                 |
| Đổi tài khoản khi đang tải hoặc lưu       | Mọi truy vấn workout dùng binding của tài khoản hiện tại. Việc lưu không được ghi sang tài khoản hay thế hệ khác.                 | Giữ phản hồi đến sau khi đổi chủ, kiểm giao dịch SQLite và việc cập nhật panel.                                     |

Phép so trang gốc phải giữ các thao tác đang có. Cờ mới tách riêng việc bật thư viện khỏi buổi tập và lịch sử. Nghiệm thu thiết bị cần ảnh mới từ APK chứa đúng lần ghép route.

## Truy vấn trên Android

`MealPlanWorkout.apply({command:{op:'fitnessLibraryExercises'},ownerId,generation,reason})` sử dụng cùng binding với các thao tác tập luyện. Plugin kiểm chủ từ vault trước khi trả kết quả. Rust đọc trong một snapshot SQLite. Lệnh trả mảng bài tập và `changed:false`.

Truy vấn lấy đủ chín cột của ExerciseRepository.list. SQLite xếp nhóm compound, isolation rồi các loại còn lại. Trong mỗi nhóm, SQLite dùng `name_vi COLLATE NOCASE ASC`. Giới hạn 1000 áp dụng trước tìm kiếm trong giao diện. Thử nghiệm đọc 1050 hàng tổng hợp bằng cả hai bản. Danh sách đầu ra gồm cùng 1000 hàng theo cùng thứ tự. Một yêu cầu mượn DB của chủ khác thất bại.

Trang chỉ dùng `fitnessPlaces` để đọc hồ sơ nơi tập. Nó dùng `saveFitnessPlace` để lưu tên và dụng cụ. Một lần lưu không đổi nơi mặc định hoặc nội dung buổi tập. Nếu mất phản hồi sau COMMIT, thao tác thử lại kiểm hàng đã ghi trước khi gửi lại. Nếu SQLite chưa cho đọc, trang giữ bản sửa cho người dùng thử lại.

## Kiểm thử cục bộ

Thử bằng Rust 1.100.1, bộ dữ liệu 415 bài đi kèm và một bài tự tạo. Sáu bộ lọc trả 416, 10, 63, 30, 113 và 0 bài. Oracle so toàn bộ thứ tự, nhãn, cơ phụ và dụng cụ với TypeScript gốc. Trang giữ từ khóa sau khi mở lại và phân trang 40 bài mỗi lần.

Hai lần mở đồng thời từng phát sinh hai lần đọc. Test hiện xác nhận một lần đọc. Trường hợp mất phản hồi sau COMMIT vẫn phát sinh đúng một lần ghi và một lần báo danh mục đã thay đổi.

Bằng chứng nằm trong `/private/tmp/healthmate-fitness-library-qa`. Các tệp `red.log`, `race-red.log`, `race-green.log`, `native.log` và `wasm-final.log` ghi kết quả thực. SHA-256 WASM dùng cho phép so là `2c8898579c1ee772794180b61e29408bad15fe8e40a59c02ec5c3494fa174bf5`.

Cờ `standaloneFitnessLibraryEnabled` vẫn tắt. Cần nối route trong shell và so màn hình trên APK Android 17 trước khi bật mặc định.

Chrome 158 chạy WorkoutLibrary gốc và giao diện WebAssembly trong cùng trình duyệt. Cổng native trong phép thử dùng dữ liệu tổng hợp theo tài khoản. Hai giao diện cho cùng danh sách, nhãn bộ lọc, dữ liệu lưu nơi tập và trình tự quay lại. Kết quả 1/1 nằm trong `karma.log`. Phép đối chiếu SQLite chạy riêng trên cơ sở dữ liệu thật.

FitnessStore.refresh cũng đọc giáo án, buổi tập hiện tại, tiến trình và các hiệp gần đây. Các màn khác dùng dữ liệu này. Thư viện dùng truy vấn riêng cho danh mục. Lỗi riêng ở giáo án hoặc tiến trình vì vậy không chặn việc tra bài tập. Cần kiểm điều hướng trong ứng dụng và nút Back Android trên APK tiếp theo.

Phép thử Chrome riêng mở hộp thoại Ionic thật. Hướng dẫn `ab-wheel-rollout` tải đủ ảnh WebP và hiện từng bước tập. Khi các khung hình báo lỗi, giao diện giữ các bước tập. Nút Đóng và hàm xử lý Back đều đóng hộp thoại. Khi đổi tài khoản, trang hủy hộp thoại đang mở. Báo cáo `guide.json` ghi phép thử trình duyệt. Nút vật lý Android còn chờ kiểm.
