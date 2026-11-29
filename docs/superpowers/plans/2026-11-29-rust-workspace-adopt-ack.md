# Nhận dữ liệu tài khoản và xác nhận lượt gửi

Mốc đối chiếu là `a34dd49b`. Kiểm trên hai tài khoản tổng hợp mới. Mỗi bộ chạy tạo tệp SQLite riêng cho từng tài khoản.

| Luồng | Trước | Sau | Nguy cơ và phép kiểm |
|---|---|---|---|
| WorkManager hoặc nút Đồng bộ ngay nhận dữ liệu | `Transfer.receive` kiểm revision máy chủ. Vault khóa phiên khi gọi `WorkspaceStore.adopt`. | Rust kiểm lại revision, change_version và quyền ghi đè trong cùng giao dịch SQLite. | Gây thay đổi sau khi tải. So trạng thái, dữ liệu và tài khoản thứ hai. |
| Cài đặt chọn bản máy chủ | Cùng hàm nhận, với quyền ghi đè thay đổi cục bộ. | Giữ điều kiện dừng nếu có thay đổi mới trong lúc tải. | Thử bản cục bộ sạch, bẩn, có yêu cầu chờ, sai revision hoặc khác change_version. |
| Xác nhận lượt gửi thông thường | `Transfer.send` kiểm operationId và revision rồi gọi `acknowledge` với snapshot trống. | Chỉ xóa yêu cầu hiện tại trùng operationId. | Thử nhận lại biên lai, yêu cầu khác và chỉnh sửa phát sinh sau lượt gửi. |
| Máy chủ đã gộp hoặc có revision mới | Client tải lại snapshot. Java thay dữ liệu hoặc gọi `SnapshotMerge` nếu người dùng vừa sửa. | Dùng thứ tự bảng từ schema và giữ đúng thay đổi sau lượt gửi. | Thử một hàng đổi độc lập, cùng sửa một hiệp, dữ liệu thiếu bảng và lỗi khóa ngoại. |
| Client Rust dùng trong phép thử Day | `Store::adopt` và `Store::acknowledge` dùng hợp đồng JSON của giao thức. | Giữ hợp đồng của từng client khi dùng chung SQL. | So JSON có thuộc tính thêm, cột thiếu, giá trị null, số lớn và kiểu dữ liệu không phù hợp. |

## Bước đối chiếu

Dùng phương thức Java từ Git, lớp JSONObject của Android và bộ điều hợp SQLite JDBC của phép thử outbox. Bật khóa ngoại như ứng dụng Android. Chụp các hàng theo khóa chính và giữ nguyên thứ tự hàng trong phần snapshot gửi đến.

Chụp revision, change_version, clean_version, pending và pending_version trước và sau mỗi lệnh. Đọc lại dữ liệu bằng kết nối mới sau lỗi. Gắn trigger từ chối hàng chèn cuối để phát hiện giao dịch dở dang.

Phía Rust cần mở tệp đã có, kiểm chủ và schema trước khi ghi. Giữ khóa phiên hiện tại qua phần xác nhận cuối. Trình nhập, trình tạo món và bộ xử lý hiệp không gọi các phương thức này trực tiếp.

## Đối chứng Android

Mười tám tình huống đã chạy qua phương thức Java ở mốc trên. Mỗi tình huống dùng hai tệp SQLite mới do `healthmate_store::open_account` tạo. Tài khoản thứ hai giữ nguyên trong cả mười tám trường hợp.

Khi chỉ nhận biên lai, ứng dụng giữ hàng cục bộ. Khi sửa trong lúc chờ, change_version là 3 và clean_version là 2 sau khi nhận biên lai. Khi hai máy thêm hai hàng khác nhau, bản gộp có cả hai hàng.

JSONObject của Android chấp nhận schemaVersion bằng chuỗi `"13"`. Hàm thay dữ liệu của client Rust kiểm phiên bản bằng số. Cần giữ quy tắc riêng cho mỗi client. Bản đối chứng hoàn tác khi thiếu bảng hoặc trùng khóa sau khi đã bắt đầu xóa dữ liệu.

Mã chạy tạm nằm trong `/private/tmp/healthmate-verified-slices-1128/reference-finalization.py`. Tệp `workspace-finalization-before.json` ghi trạng thái và hàng thực tế sau mỗi lệnh. Phần này mới ghi nhận hành vi Java.

Thư viện JSON của Android SDK 36.1 giữ thứ tự khai báo bảng. JAR Vaadin trong bộ thử đầu dùng HashMap và đổi thứ tự bảng. Bộ thử tiếp theo biên dịch trực tiếp sáu tệp nguồn JSON của SDK cục bộ.

Bộ thử này đạt 27 ca. Công thức, nguyên liệu và liên kết giữ nguyên sau khi nhận. Khi thiếu hàng cha hoặc trigger từ chối lần cập nhật cuối, SQLite hoàn tác cả giao dịch. Phép so trực tiếp với SQLCipher trên Android 17 còn chờ.
