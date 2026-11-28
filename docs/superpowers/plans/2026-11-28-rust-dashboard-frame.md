# Khung màn Tổng quan trong Leptos

`LeptosDashboardPage` hiện tạo header, nút Cài đặt, vùng cuộn và footer trong template Angular. Rust gắn nội dung vào hai vùng con. Khi tách Dashboard khỏi Angular, hai host cần dùng chung khung và xử lý cùng một nút Cài đặt.

| Luồng | Trước | Sau | Ca kiểm |
|---|---|---|---|
| Mở Dashboard | Angular tạo header rồi mount nội dung và footer Leptos | Một lần mount Leptos tạo đủ ba vùng dưới cùng trang | So cây Ionic, nhãn và số lần mount |
| Mở Cài đặt | Nút ở cuối toolbar mở đường dẫn Cài đặt | Nút Rust gửi hành động điều hướng một lần | Bấm nút trên trang thực rồi dùng Back |
| Nhận ảnh và hủy bản nháp | Footer xuất hiện khi có bản nháp, biến mất sau khi hủy | Tín hiệu Rust điều khiển cùng footer và các nút lưu | So lần đầu, khi sửa, khi lưu và khi hủy |
| Lỗi khi mount hoặc dispose | Host chuyển sang trang Angular dự phòng | Gỡ toàn bộ khung đã mount trước khi chuyển | Sau dispose không còn footer, nút hoặc callback cũ |

Trang Angular đối chứng giữ template gốc. Hàm `mountDashboard` còn được bộ kiểm trình duyệt gọi trực tiếp để thử hợp đồng cũ. Thay đổi này dùng lại CSS, biểu tượng Ionic và nhãn tiếng Việt của dự án.

| Công việc | Phép kiểm |
|---|---|
| Dựng khung hoàn chỉnh trong Rust | Dùng cùng JSON cho hai renderer. Kiểm tiêu đề, vị trí footer và cấu trúc phần cuộn |
| Nối host đang chạy | So giao diện và hành động trên Chrome, rồi chụp Dashboard Android sau khi đóng APK |

Trên Chrome, hàm `mountDashboardPage` tạo đúng ba phần tử Ionic cùng cấp. Bấm nút trên toolbar gửi đúng một yêu cầu mở Cài đặt. Khi cập nhật bản nháp, Rust hiện lại footer cũ. Khi gỡ trang, cả ba phần tử biến mất.

Hai APK đã chạy trên cùng máy ảo Android 17. Phép đo V8 xác nhận bản đối chứng gọi `mountDashboard`, còn bản ứng viên gọi `mountDashboardPage`. Cả năm ảnh khớp trong vùng ứng dụng. Thanh tiêu đề cao 72 CSS pixel. Footer cao 73 CSS pixel khi có ảnh và bằng 0 sau khi hủy. Back vật lý từ Cài đặt đưa người dùng về Tổng quan. [Ảnh và số đo](/Users/khanhhuynh/.codex/visualizations/2026/11/28/01a220fb-eea4-7783-9fa4-e52500fb4c33/capacitor-leptos-dashboard-photo-draft/android-api37/frame-comparison.json)
