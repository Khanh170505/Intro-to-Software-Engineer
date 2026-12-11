# Review và hợp nhất PR CampusShare — 11/12/2026

## PR #2 — UAT cổng sinh viên

[PR #2](https://github.com/Khanh170505/Intro-to-Software-Engineer/pull/2) chỉ thêm biên bản UAT, không thay đổi ứng dụng. Đã review và merge vào nhánh nguồn của PR #1, commit `25be7b8177e8a537ba119b31d5875e684b14d5ff`. Kết quả 20/20 trong biên bản là ghi nhận của tác giả; không coi là bằng chứng kiểm tra production của bản tích hợp.

## PR #1 — Chọn phần bổ sung và giữ sửa lỗi hiện có

[PR #1](https://github.com/Khanh170505/Intro-to-Software-Engineer/pull/1) có triển khai tuần 5–6 độc lập, gây conflict với `tuan_236008`. Bản tích hợp lấy `cf86d1a` làm cơ sở và hợp nhất nguồn `25be7b8`.

| Phần | Quyết định |
|---|---|
| Sửa lỗi hold hết hạn, đổi thiết bị, đến nhận muộn, phối hợp khóa | Giữ triển khai hiện tại và các test hồi quy |
| Hàng chờ, lời mời, hết hạn, chuyển lượt | Giữ `backend/src/waitlist/waitlist.js`, schema 005 và UI dùng API này |
| Chính sách, snapshot | Giữ `backend/src/policy/policy.js`, schema 004 và UI tương ứng |
| Gia hạn | Giữ `backend/src/renewals/renewals.js`, schema 006; bổ sung kiểm tra mọi thành phần của bộ |
| QR | Giữ `backend/src/qr.js`, qrcode + ZXing; mã thành phần tìm được đơn/lượt mượn của bộ |
| Báo hỏng/sửa chữa, bộ thiết bị, nhãn/gợi ý, thống kê | Nhận phần mới của teammate, sửa các vấn đề dưới đây |
| Giao diện | Nhận Tổng quan, sidebar desktop/mobile, sáng/tối, 3D và trang mới; nối lại các luồng tuần 5–6 hiện tại |
| Dependencies, cấu hình | Bỏ theo dõi node_modules, .env và .DS_Store; thêm .gitignore và CI. Giữ .env.example |

## Vấn đề phát hiện và đã sửa

- Kiểm tra lịch bộ cần tính cả trạng thái, lịch giữ và lượt quá hạn của thành phần; đặt thành phần cũng phải nhìn thấy bộ đang mượn. Giữ lịch con trong cùng giao dịch và thứ tự khóa thống nhất với hàng chờ.
- Gia hạn và QR của bộ cần cùng quy tắc tài nguyên trên; checklist lưu đơn vị nguồn để trả thiếu/hỏng/mất tác động đúng thiết bị.
- Báo hỏng phải được trả về trong DTO lịch sử lượt mượn. Không mở lại thiết bị khi còn sự cố khác chưa xử lý; ảnh báo hỏng không được dùng lại làm ảnh biên bản hoặc bị dọn như ảnh tạm.
- Thống kê giờ sử dụng cần tính phần giao nhau của lượt bắt đầu trước khoảng báo cáo; UI không được ẩn hàng có 0 lượt giao nhưng có giờ sử dụng. Nhu cầu chưa đáp ứng không cộng lượt đã phục vụ, tự hủy hoặc mọi đơn từ chối.
- Lỗi tải thông báo không được làm mất danh sách đơn đã tải thành công; chi tiết thiết bị phải thử lại được. Tổng quan/thống kê có thông báo lỗi và nút thử lại.
- Hai nhánh dùng schema tuần 5–6 khác nhau. Thêm cầu chuyển dữ liệu cũ, giữ bản ghi legacy, bảo toàn các mục FULFILLED trùng khoảng hợp lệ. Backfill checklist bộ cũ từ snapshot để việc trả mất sau nâng cấp cập nhật đúng thành phần, kể cả phụ kiện đã bị xóa khỏi danh mục.
- Cập nhật tài liệu tuần 5–8 để không trỏ đến các endpoint và bảng đã loại bỏ.

## Bằng chứng kiểm tra trên bản tích hợp

Môi trường local cô lập: Windows, PostgreSQL 18; API test dùng schema tạm, browser dùng database review riêng. Không sửa database phát triển/production của người dùng.

- `npm test`: **64/64 đạt**, 0 fail, 0 skip. Giữ toàn bộ 40 test trước tích hợp và bổ sung 24 test cho bộ thiết bị, gia hạn/QR của bộ, báo hỏng, gợi ý, thống kê và chuyển dữ liệu cũ.
- `npm run lint`: đạt; lint bổ sung `backend/src backend/test backend/test-support`: đạt.
- `npm run build`: frontend và admin đều đạt.
- Migration chạy từ schema mới và schema cũ của teammate; chạy lần hai không phát sinh migration. Kiểm tra giữ policy, lịch chờ, lời mời/thông báo, gia hạn, sự cố và snapshot thành phần.
- Walkthrough trình duyệt: sinh viên đặt K01 → quản lý duyệt → tra QR S01 tìm đơn K01 → giao bộ → sinh viên báo hỏng và thấy lịch sử → trả qua QR thành phần → bắt đầu sửa → sửa xong, thiết bị sẵn sàng → thống kê có sự cố và giờ sử dụng của lượt bắt đầu trước khoảng → gợi ý theo nhu cầu tìm được K01/S01/S02.
- Màn hình mobile 390px đã kiểm tra Tổng quan/gợi ý sinh viên và chính sách/hàng chờ quản lý: không cuộn ngang; đổi sáng/tối hoạt động.

Các ca phụ thuộc thời gian dùng đồng hồ có kiểm soát trên dữ liệu tạm. Chưa kiểm chứng camera vật lý, tải lớn hoặc rollback production. Chưa triển khai lại các dịch vụ Render. GitHub Actions và trạng thái merge được xác minh riêng sau khi push.
