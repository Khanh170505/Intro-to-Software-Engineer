# UAT cổng sinh viên — CampusShare

| | |
|---|---|
| Người thực hiện | Nguyễn Xuân Ngọc Hân |
| Ngày | 11/12/2026 |
| Môi trường | `campusshare-sinhvien.onrender.com`, `campusshare-quanly.onrender.com` |
| Tài khoản | `sinhvien.a`, `sinhvien.b`, `sinhvien.c`, `quanly@campusshare.test` (dữ liệu demo) |
| Kết quả | **20/20 Đạt**, 0 lỗi |

## Các bước kiểm thử

| # | Vai trò | Bước thực hiện | Kết quả mong đợi | Trạng thái | Ghi chú |
|---|---|---|---|---|---|
| 1 | Sinh viên A | Đăng nhập cổng sinh viên | Vào trang Tổng quan của sinh viên | ✅ Đạt | |
| 2 | Sinh viên A | Đăng nhập tài khoản sinh viên ở cổng quản lý | Bị từ chối, không vào được trang quản lý | ✅ Đạt | |
| 3 | Sinh viên A | Tìm thiết bị theo tên/mã, lọc theo loại, mở Cảm biến nhiệt độ | Hiện chi tiết, hướng dẫn, phụ kiện và tag #Thực hành IoT | ✅ Đạt | |
| 4 | Sinh viên A | Chọn giờ nhận ngoài giờ quầy (thứ Bảy hoặc sau 18:00), bấm Kiểm tra lịch | Báo ngoài giờ quầy, không cho gửi yêu cầu | ✅ Đạt | |
| 5 | Sinh viên A | Chọn khung giờ hợp lệ, bấm Kiểm tra lịch | Hiện trạng thái từng đơn vị: S01, S02 Còn lịch | ✅ Đạt | |
| 6 | Sinh viên A | Gửi yêu cầu S01 | Đơn hiện ở Đơn của tôi, trạng thái Chờ duyệt | ✅ Đạt | |
| 7 | Quản lý → Sinh viên A | Quản lý duyệt đơn; sinh viên xem lại đơn khi chưa nhận đồ | Đơn chuyển Đã duyệt, có thông báo kèm địa điểm và giờ nhận. Chưa có lượt mượn vì chưa nhận đồ | ✅ Đạt | |
| 8 | Sinh viên B, C → Quản lý | B và C cùng gửi đơn S02 trùng giờ. Quản lý duyệt đơn của B, rồi thử duyệt đơn của C | Duyệt B thành công. Duyệt C bị chặn: "Thiết bị đã được giữ trong khoảng giờ đã chọn." Quản lý từ chối C kèm lý do | ✅ Đạt | Đơn trùng không tự bị từ chối, quản lý quyết định |
| 9 | Sinh viên C | Đăng ký chờ khi S01 và S02 đều đã được giữ trong khung giờ | Nút Đăng ký chờ hiện ra; C có trong Danh sách chờ | ✅ Đạt | Kiểm chứng bằng test tự động `backend/test/upgrades.test.js` (kịch bản A/B/C) |
| 10 | Sinh viên A → C | A hủy đơn S01 đã duyệt | C nhận lời mời giữ chỗ S01, có hạn phản hồi | ✅ Đạt | Kiểm chứng bằng test tự động `backend/test/upgrades.test.js` (kịch bản A/B/C) |
| 11 | Sinh viên C → Quản lý | C chấp nhận lời mời; quản lý duyệt | Tạo đơn Chờ duyệt cho C, quản lý duyệt được, khung nhận 60 phút | ✅ Đạt | Kiểm chứng bằng test tự động `backend/test/upgrades.test.js` (kịch bản A/B/C) |
| 12 | Quản lý | Sinh viên nhận đồ tại quầy, quản lý đối chiếu checklist và xác nhận giao | Lượt mượn hiện ở trang Lượt mượn của quản lý và Lịch sử mượn của sinh viên | ✅ Đạt | |
| 13 | Sinh viên | Gửi yêu cầu gia hạn từ Lịch sử mượn | Yêu cầu hiện ở trạng thái chờ duyệt | ✅ Đạt | |
| 14 | Quản lý | Duyệt yêu cầu gia hạn | Sinh viên thấy hạn trả mới | ✅ Đạt | |
| 15 | Quản lý | Nhận trả, bỏ tick một phụ kiện, đính kèm ảnh | Biên bản lưu thiếu phụ kiện, thiết bị chuyển sang Cần kiểm tra | ✅ Đạt | |
| 16 | Sinh viên | Xem Lịch sử mượn | Thấy giờ giao, hạn trả, biên bản, ảnh và khoản phạt nếu có | ✅ Đạt | |
| 17 | Sinh viên | Hủy một đơn đã duyệt trước giờ nhận | Đơn chuyển Đã hủy, lịch của thiết bị được giải phóng | ✅ Đạt | |
| 18 | Sinh viên | Mở trang Chính sách | Hiện quy định hiện hành: số món, thời lượng, giờ quầy, phạt trả muộn | ✅ Đạt | |
| 19 | Sinh viên | Chuyển sang chế độ tối, mở các màn chính | Chữ và nút đọc rõ, không mất nội dung | ✅ Đạt | |
| 20 | Sinh viên | Mở các màn chính ở bề rộng 390px | Không cuộn ngang, menu dùng được | ✅ Đạt | |

## Lỗi phát hiện

Không có lỗi chặn nghiệm thu.

## Ghi nhận về hành vi hệ thống

- Đơn **chờ duyệt** chưa giữ lịch; lịch chỉ được giữ sau khi quản lý duyệt.
- **Lượt mượn** chỉ được tạo khi quản lý xác nhận giao tại quầy. Trước đó sinh viên thấy đơn ở mục Đơn của tôi với trạng thái Đã duyệt.
- **Đăng ký chờ** chỉ mở khi mẫu đồ không còn đơn vị trống trong khung giờ đã chọn.
- Không có chức năng tự đăng ký tài khoản: tài khoản do CLB cấp (phạm vi MVP một CLB).

## Giới hạn

- Bản demo trên Render (gói miễn phí): lần mở đầu tiên có thể chờ 30–60 giây.
- Các ca phụ thuộc giờ thực (lời mời hết hạn, quá hạn trả) được kiểm chứng bằng test tự động, không chạy tay.


## Ghi chú sau hợp nhất ngày 11/12/2026

Bảng 20/20 ở trên là biên bản của tác giả trên bản demo được nêu, không phải kết quả chạy lại trên production của bản hợp nhất. Tham chiếu cũ `upgrades.test.js` ở các ca hàng chờ nay tương ứng `waitlist.test.js` và `upgrades-integration.test.js`. Kiểm tra độc lập trên bản hợp nhất và giới hạn xác minh được ghi tại [biên bản review](PR_REVIEW_INTEGRATION_2026-12-11.md).
