# Kịch bản nghiệm thu và backlog CampusShare

Các ca dưới đây mô tả kết quả nghiệp vụ từ tuần khảo sát. Dùng [ứng dụng và dữ liệu seed](../../README.md) để chạy thử các luồng đã triển khai.

## Kịch bản chạy thử

Dùng tài khoản sinh viên A, B và quản lý. Giờ trong bảng là giờ Việt Nam. Khi thử thủ công, chọn các ngày quầy mở trong tương lai có quan hệ thời gian tương đương. Các ca danh sách chờ thuộc mốc tuần 5 và có thể cần thêm sinh viên C.

| Ca | Các bước | Kết quả mong đợi |
|---|---|---|
| NT-01 Duyệt và giao nhận | A gửi đơn A01 từ 13:00 ngày 07/12 đến 17:00 ngày 09/12. Quản lý duyệt, tiến tới 13:00 ngày 07/12, giao đủ. Tiến tới 15:00 ngày 08/12 rồi trả đủ. | A thấy thông báo duyệt trong tài khoản, giờ nhận, giờ trả thực tế và lịch sử. |
| NT-02 Đơn trùng | A và B gửi hai đơn có giờ mượn trùng trước khi có người duyệt. Duyệt A rồi thử duyệt B. | Chỉ A được duyệt vì hai khoảng giao nhau. Khi có backend, chạy thêm hai lệnh duyệt đồng thời. |
| NT-03 Trả thiếu cáp | Giao cho A và đăng ký chờ cho B. Ngày 08/12 lúc 15:00, ghi thiếu cáp và đính kèm ảnh. Sau đó xác nhận A01 sẵn sàng. | Thiếu cáp đưa A01 sang cần kiểm tra. Admin có thể ghi khoản phạt. B chỉ được mời sau khi A01 sẵn sàng. |
| NT-04 Hạn phản hồi | A trả đủ lúc 15:00 ngày 08/12. B có lịch 16:00 ngày 09/12 và mở tài khoản. | B phản hồi trước 16:00 ngày 08/12. Khi B đồng ý, admin duyệt trước giờ nhận. |
| NT-05 Chuyển lượt | C đăng ký chờ sau B. A trả đủ lúc 15:00 ngày 08/12. Không cho B phản hồi, tiến tới 16:00. | B hết lời mời. C nhận lời mời cho 16:30 ngày 09/12, hạn phản hồi là 16:30 ngày 08/12. |
| NT-06 Đề xuất lại giờ nhận | A trả đủ lúc 16:15 ngày 08/12, sau hạn phản hồi của lịch B. | B nhận phương án 16:00 ngày 10/12, hạn phản hồi 16:00 ngày 09/12. Sinh viên thấy khung đến lấy mở rộng. |
| NT-07 Đến lấy muộn | Duyệt A rồi tiến tới 13:31 ngày 07/12. Lập đơn mới tại quầy khi A01 còn rảnh. | Đơn cũ bị hủy và liên kết với đơn mới. Admin giao theo đơn mới. Nếu thời gian mới đụng lịch hoặc đồ chưa về, hệ thống giữ nguyên hồ sơ cũ và báo lý do. |
| NT-08 Đổi đồ hoặc hủy | Giao cho A. Tạo đơn B với giờ nhận từ 17:00 đến 18:00 ngày 09/12. Duyệt B, tiến đến 17:01 khi A chưa trả. Bấm **Đổi thiết bị hoặc hủy đơn**. Lặp lại với bộ thay thế A02 đã được thêm vào kho. | Lần đầu hủy và gửi lý do cho B. Lần hai đổi sang A02 và thông báo mã đồ cùng giờ nhận. |
| NT-09 Phạt | Dùng hạn trả 17:00 ngày 09/12. Thử trả lúc 17:30, rồi ở ca mới trả lúc 17:31. Thử thêm ca mất đồ có mô tả và giá thay thế. | Lúc 17:30 miễn phạt. Lúc 17:31 sinh 5.000 đồng. Khi mất cả bộ chỉ hiện giá thay thế có căn cứ. Quản lý xác nhận thu một lần, sinh viên thấy trạng thái và mốc thu. |
| NT-10 Quyền xem và chọn ngày | A có đơn, đổi sang B và mở **Đơn của tôi**. Từ danh mục, xem lịch hôm nay rồi chọn ngày khác. | B chỉ thấy hồ sơ của mình. Lịch được tính theo khoảng mới. Khi có backend, gọi trực tiếp API bằng phiên B để kiểm tra quyền. |
| NT-11 Giờ quầy và hạn mức | Thử chọn thứ Bảy hoặc lượt trên 72 giờ. Duyệt hai đơn cùng sinh viên, sau đó thử duyệt đơn thứ ba. | Chặn lịch ngoài ngày quầy mở hoặc dài quá 72 giờ. Chặn duyệt món thứ ba. |
| NT-12 Dời qua cuối tuần | Cho A mượn đến 17:00 thứ Sáu 11/12, B chờ từ 16:00 thứ Sáu. A trả lúc 15:00 thứ Sáu. | B nhận lịch thứ Hai 14/12 lúc 16:00, giữ thời lượng và phản hồi trước 16:00 Chủ nhật 13/12. |

Nếu ca thử không đạt, ghi mã ca, bước, mốc thời gian thử, kết quả thực tế và kết quả mong đợi.

## Backlog tuần 2

Các hàng dưới đây có thể sao chép thành issue. Vai trò là gợi ý phân công. Chọn người phụ trách và người review trong buổi duyệt.

| Issue | Phụ trách gợi ý | Phụ thuộc | Tiêu chí hoàn thành |
|---|---|---|---|
| W2-01 Khởi tạo frontend, API và CI | Kiểm thử và triển khai |  | Chạy React/Vite và Express cục bộ theo README. Có biến môi trường mẫu, kiểm tra build và lint trên PR. |
| W2-02 Tạo migration và seed kho | API và dữ liệu | W2-01 | Database mới chạy migration và seed cho hai vai trò, mẫu Arduino, đơn vị A01 cùng ba phụ kiện. Chạy seed lại không tạo bản ghi trùng. |
| W2-03 Đăng nhập và phân quyền | API và dữ liệu | W2-02 | Đăng nhập, xem phiên, đăng xuất. Yêu cầu quản trị chưa đăng nhập nhận `401`, phiên sinh viên nhận `403`. |
| W2-04 Trang danh mục và chi tiết | Frontend | Hợp đồng danh mục, tích hợp sau W2-02 | Tìm được A01 theo tên hoặc mã, lọc loại, hiển thị phụ kiện và trạng thái kho. Khoảng ngày và lịch đặt sẽ được nối ở tuần 3. |
| W2-05 Quản lý kho | Nghiệp vụ kho và frontend | W2-02, W2-03 | Quản lý tạo mẫu, thêm đơn vị, sửa phụ kiện hoặc tình trạng. Danh mục sinh viên phản ánh thay đổi. Không tạo được mã đơn vị trùng. |
| W2-06 Kiểm thử chấp nhận và staging | Kiểm thử và triển khai | W2-03 đến W2-05 | Có đường dẫn staging cho nhóm, tài khoản thử riêng và checklist xác minh phân quyền, dữ liệu seed, tìm kiếm và cập nhật kho. |

## Phiếu duyệt tuần 1

- **Người tham gia và ngày duyệt**
- **Các mã ca đã thử, kết quả và lỗi cần sửa**
- **Quy tắc được CLB xác nhận hoặc còn chờ xác nhận**
- **Tên người phụ trách và người review từng issue**
