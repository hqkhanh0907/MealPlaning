# Hoàn tất một lượt đồng bộ SQLite trên Android

Mốc đối chứng là `a34dd49b`. WorkManager và nút “Đồng bộ ngay” cùng gọi `SyncEngine.Transfer`.
Khi xử lý xung đột, Cài đặt còn gọi cùng luồng với lựa chọn máy hoặc máy chủ.
Ba thao tác cuối hiện có trong `WorkspaceStore.java` và trong `healthmate-client-sync/src/store.rs`.
Đích là dùng Rust cho giao dịch dữ liệu của Android. Vault vẫn xác nhận chủ và thế hệ trước khi giao dịch bắt đầu.

| Nơi gọi | Trước | Sau | Nguy cơ và phép đối chiếu |
|---|---|---|---|
| `Transfer.resolve` chọn giữ bản trên máy | Đọc trạng thái, lấy revision máy chủ, rồi kiểm lại revision và change_version trong giao dịch. | Giữ cùng điều kiện chấp nhận. Xóa yêu cầu pending, giữ clean_version và các hàng người dùng. | Thay đổi địa phương giữa hai lần đọc phải hủy toàn bộ giao dịch. |
| `Transfer.send` nhận biên lai thông thường | Kiểm operationId hiện hành rồi dùng pending_version làm clean_version. | Cùng biên lai và phiên chỉ xác nhận đúng thao tác. | Mất ACK rồi phát lại giữ nguyên UUID. Một thay đổi địa phương mới hơn vẫn cần gửi. |
| `Transfer.send` nhận snapshot đã hợp nhất | Nếu chưa có thay đổi mới, thay bảng theo thứ tự khóa ngoại. Nếu có, hợp nhất ba bản trong giao dịch. | Tiếp tục dùng phép hợp nhất Rust đã kiểm. | Không xóa bản ghi địa phương đến sau khi gửi. Lỗi khóa ngoại phải phục hồi mọi bảng. |
| `Transfer.receive` nhận bản máy chủ hoặc pull nền | Kiểm đồng thời revision, change_version và trạng thái dirty trước khi thay dữ liệu. | Chỉ lựa chọn máy chủ mới cho phép ghi đè một workspace đang dirty. | Giữ thứ tự bảng, quy tắc NULL, UUID, timestamp, dấu thập phân và số lần tăng phiên bản. |
| `healthmate-client-sync` cho client Rust | Đọc pending_version theo quy tắc của client; normalize snapshot trước khi ghi. | Dùng lại logic giao dịch khi các đầu vào tương đương. | Giữ nguyên trường hợp client từ chối pending thiếu version. Android Cursor có thể đọc NULL thành 0. |
| Đổi chủ, đăng nhập lại, worker bị dừng | Java thực thi callback ghi trong `vault.whileCurrent` với khóa phiên gốc. | Giữ khóa qua lần ghi và commit của Rust. | Không mở tệp của tài khoản khác. Lỗi hoặc lượt retry không được đánh dấu clean cho chủ mới. |

| Công việc | Bằng chứng cần có |
|---|---|
| Đối chiếu thao tác giữ bản trên máy | Trích đúng các hàm Java từ commit đối chứng. Chạy chúng với SQLite thật, so kết quả và trạng thái hàng trước/sau. |
| Chuyển giao dịch qua Rust | So đường gọi Android và client Rust với cùng dữ liệu mới. Dùng giao dịch cạnh tranh và trigger thất bại để kiểm rollback. |
| Chuyển nhận và xác nhận snapshot | Kiểm bản sạch, bản bẩn, ACK trễ, xung đột và lỗi dữ liệu. Đo cả thay đổi ngoài bảng sync_workspace. |
| Nghiệm thu hai entry point | Dùng cùng đầu vào đi qua plugin thủ công và worker nền. Kiểm lại cổng tài khoản, đồng bộ khi đóng app và hiện kết quả Cài đặt. |

Chỉ tiêu so sánh dùng dữ liệu do hai tài khoản thử tạo. Phần đọc JSON của Android phải giữ hành vi quan sát được ở đường vào này.
Các hàm dùng chung của máy chủ và client cần giữ hợp đồng hiện tại khi nhận cùng đầu vào.

## Giữ bản trên máy

| Đường gọi | Trước và sau | Phép thử |
| --- | --- | --- |
| Cài đặt → SyncEngine.Transfer.resolve → keepLocal | Đọc revision từ máy chủ. Kiểm lại revision và change_version đã chụp trước khi ghi. | Thử revision mới hơn, thấp hơn, cùng giá trị và ngoài giới hạn số nguyên chính xác của JavaScript. |
| Khi có thay đổi giữa hai lần đọc | Trả Changed nếu revision hoặc change_version khác. Giữ nguyên toàn bộ hàng. | So riêng từng loại thay đổi. Thử thêm một thay đổi từ kết nối SQLite thứ hai. |
| Workspace có yêu cầu chờ gửi | Khi chấp nhận, xóa pending và pending_version. Không xét operationId, clean_version hoặc nội dung yêu cầu khi so trạng thái mong đợi. | Thay riêng pending hoặc clean_version, giữ nguyên hai bộ đếm dùng để so. |
| Android Cursor và JSONObject | Nếu pending khác NULL, khởi tạo JSONObject ngay trong giao dịch. Android đọc pending_version NULL thành 0. | Thử JSON Android chấp nhận, JSON sai, giá trị không phải object và NULL version. |
| Máy khách Rust | Giữ phép đọc JSON hiện tại. Nếu pending có dữ liệu nhưng thiếu version, trả InvalidData. | Đối chiếu kết quả Android và client theo từng bộ quy tắc. |
| Đổi tài khoản hoặc đăng nhập lại | SyncEngine giữ vault.whileCurrent quanh lần ghi. Native mở đúng DB gắn với chủ. | Thử mở nhầm DB, thiếu file, khóa ghi và lỗi trigger. Kiểm lại các hàng của chủ còn lại. |

### Kết quả của thao tác giữ bản trên máy

Hàm Java `WorkspaceStore.keepLocal(long, State)` giữ chữ ký cũ. JNI nhận thư mục, chủ, tên DB và ba số nguyên 64 bit. Ba số này là revision máy chủ, revision dự kiến và change_version dự kiến. Dữ liệu đầu vào lấy từ phiên đã giữ khóa trong SyncEngine.Transfer.resolve.

Rust mở file sẵn có, dùng `BEGIN IMMEDIATE` và đọc lại trạng thái sau khi nhận khóa ghi. Android tiếp tục dùng JSONObject của nền tảng khi kiểm nội dung pending. Client Rust tiếp tục dùng serde_json và yêu cầu pending_version khi có pending. Cả hai dùng chung câu UPDATE và giao dịch trong healthmate-store. Thao tác này không kéo HTTP hoặc TLS vào thư viện JNI.

Lệnh `python3 crates/healthmate-capacitor/tests/workspace_keep_local_oracle.py --profile release` đối chiếu phương thức Java tại `a34dd49b` với JNI. Phép thử tạo DB bằng bộ khởi tạo production và mở một DB riêng cho tài khoản thứ hai. Trigger sau UPDATE chèn thêm hàng rồi báo lỗi. SQLite hủy cả lần ghi phụ và lần cập nhật sync_workspace.

Bản đối chứng và JNI cho cùng trạng thái trả về, hàng sync_workspace và hàng weight_log trong 14 tình huống. Bộ kiểm prepare/prepareResolution cũ cũng khớp bốn yêu cầu với Java tại `4ad88029`. Phép thử trên máy phát triển dùng SQLite JDBC cho phía Java và SQLite của rusqlite cho phía Rust. Kiểm thử WorkManager, vault và SQLCipher trên đúng APK Android còn chờ lượt nghiệm thu.

Các test Rust đã chạy trên máy phát triển gồm 3/3 ở cầu Capacitor, 3/3 ở kho outbox và 17/17 ở client đồng bộ. Trong số đó, test UseLocal gửi lượt mới với operationId mới và revision máy chủ vừa xác nhận. Phép so Java/JNI dùng hai bộ 14 DB mới, mỗi DB chính có một DB tài khoản khác đi kèm.

Log ở `/private/tmp/healthmate-workspace-keep-local`. Tệp `canonical.log` ghi hai bản đối chiếu, `previous.log` ghi đối chứng outbox cũ, `cap.log`, `store.log` và `client.log` ghi kết quả Rust. Tệp `entry-red.log` ghi lỗi thiếu JNI trước khi chuyển đường gọi. Tệp `entry-green.log` xác nhận chữ ký và lời gọi JNI sau khi chuyển.
