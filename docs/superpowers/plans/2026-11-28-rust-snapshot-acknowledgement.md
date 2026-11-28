# Hợp nhất dữ liệu chỉnh sửa trong lúc chờ xác nhận

| Điểm vào                   | Hành vi cần giữ                                                                                           | Phép đối chiếu                                                                    |
| -------------------------- | --------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| WorkspaceStore.acknowledge | Chỉ hợp nhất ba bản khi có snapshot máy chủ và bản cục bộ đã thay đổi.                                    | Mất phản hồi, gửi lại cùng operationId, sửa thêm trong lúc chờ rồi nhận xác nhận. |
| SnapshotMerge.merge        | Duyệt khóa máy chủ, cục bộ rồi bản gốc. Hai thay đổi khác nhau trên cùng dòng tạo xung đột.               | Thử thêm, sửa, xóa, khóa trùng và thứ tự dòng.                                    |
| WorkspaceSchema            | Dùng khóa và các cột của từng bảng. Snapshot phiên bản 12 có thể thiếu workout_preference.                | So descriptor Java với schema đi kèm Rust.                                        |
| Dòng SQLite                | Giá trị thiếu tương đương null khi so. Hai số so theo double. Cột ngoài schema không quyết định xung đột. | So kết quả chọn dòng gốc, cả trường thừa còn giữ trong kết quả.                   |
| Buổi tập                   | Bỏ qua total_volume khi chọn dòng, sau đó cộng lại từ các hiệp đã ghi.                                    | Dùng hiệp bỏ qua, hiệp tính giây, đơn vị cũ và số thập phân.                      |
| Client Rust                | Giữ chuẩn hóa trước và sau khi chọn dòng.                                                                 | Chạy lại các ca đồng bộ với thao tác chờ và mất phản hồi.                         |

Java giữ giao dịch SQLite, kiểm phiên, ghi revision và xử lý xung đột. Phép kiểm so thuật toán Java đang chạy với Rust trên cùng corpus trước khi nối JNI.

## Kết quả

Lệnh `python3 crates/healthmate-capacitor/tests/snapshot_merge_oracle.py` so 14 ca với hàm Java gốc. Cả 14 ca đạt trước và sau khi nối JNI.

Lệnh `cargo test --locked --manifest-path crates/healthmate-capacitor/Cargo.toml --test snapshot_merge` đạt hai ca. Các ca kiểm cùng corpus, thứ tự dòng, descriptor thay đổi và dữ liệu JSON lỗi.

Lệnh `cargo test --locked -p healthmate-client-sync --test sync` đạt 15 ca. Trong ca mất phản hồi, client gửi lại nguyên yêu cầu, hợp nhất sửa đổi hai phía, rồi gửi bản mới với revision đúng.

Hai ca đối chứng của server trong `healthmate-protocol --test workouts` cũng đạt. Server tiếp tục dùng quy tắc riêng để giải quyết xung đột theo trường.

Trên Android 17 ARM64, `WorkspaceAcknowledgementTest` chạy JNI thật trong tiến trình ứng dụng và đạt 1/1. SQLCipher giữ thao tác chờ sau khi đóng và mở lại cơ sở dữ liệu.

Ca này giữ hai sửa đổi cục bộ, áp dụng sửa đổi của máy chủ và kiểm rollback khi hai phía sửa cùng dòng. Bộ chạy instrumentation trả mã `-1` với kết quả `OK (1 test)`.
