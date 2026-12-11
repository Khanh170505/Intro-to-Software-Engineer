# Bàn giao tuần 5–8 CampusShare

Bản hợp nhất ngày 11/12/2026 giữ triển khai tuần 5–6 của nhánh `tuan_236008`, bổ sung chức năng tuần 7–8 và giao diện của teammate. Xem [biên bản review và kiểm tra](../PR_REVIEW_INTEGRATION_2026-12-11.md).

## Cập nhật và chạy

```sh
npm ci
npm run db:migrate
npm run db:seed       # chỉ database demo mới
npm run db:seed:demo  # tùy chọn, dữ liệu demo bổ sung
```

Cấu hình `backend/.env` theo `.env.example`. Seed demo thêm sinh viên C, tripod, cảm biến S01–S02, bộ IoT K01 và nhãn nhu cầu; dùng mật khẩu từ biến môi trường. Không seed lên database thật.

## Tuần 5–6 được giữ lại

Quy tắc, API và kiểm thử chuẩn nằm trong [bản nâng cấp tuần 5–6](../upgrades-week5-6.md). Không sử dụng mô hình `/extensions`, `/admin/scan` hoặc `lending_policy` của bản PR trước hợp nhất.

- Danh sách chờ dùng FIFO theo lịch phù hợp, giữ chỗ `HELD`, hạn phản hồi riêng, chấp nhận tạo đơn chờ duyệt dùng cùng hold. Đơn từ lời mời có khung nhận tối đa 60 phút. Từ chối, hết hạn hoặc mất điều kiện giải phóng lịch và xét tiếp.
- QR dùng `CAMPUSSHARE:A01`, tra `GET /admin/qr/:code`. Camera dùng ZXing; có ô nhập mã. Mã thành phần cũng tìm được đơn/lượt mượn của bộ chứa thành phần. Quản lý xác nhận checklist giao/trả.
- Gia hạn dùng `POST /loans/:id/renewals`, `GET /renewals/me`, `GET /admin/renewals`, `POST /admin/renewals/:id/approve` hoặc `/reject`. Tính tổng thời lượng từ giờ giao thực tế và kiểm tra xung đột cả thành phần của bộ.
- Chính sách dùng `GET /policy`, `PATCH /admin/policy`: `maxActiveLoans`, `maxLoanHours`, `maxRenewals`, `blockOverdue`, `pickupLocation`, `version`. Snapshot hồ sơ cũ được giữ.
- Giữ sửa lỗi giải phóng hold hết hạn trước khi tìm thiết bị thay thế, phối hợp khóa với tác vụ hàng chờ và xử lý đến nhận muộn.

## Tuần 7 — Báo hỏng, bộ thiết bị và gợi ý

- Sinh viên đang mượn báo hỏng bằng mô tả và tối đa ba ảnh. Quản lý cũng báo từ kho. Thiết bị cần kiểm tra không được đặt mới; lịch bị ảnh hưởng hiện cảnh báo để đổi thiết bị hoặc hủy. Sửa chữa có lịch sử, ghi chú, chi phí và thao tác mở lại lịch hoặc ngừng sử dụng. Chỉ mở lại khi mọi sự cố đang mở đã xử lý xong.
- Quản lý khai báo bộ bằng mã thành phần, không hỗ trợ bộ lồng nhau. Lịch bộ giữ đồng thời mọi thành phần; lịch trực tiếp của thành phần chặn đặt bộ. Checklist lưu snapshot từng thành phần và phụ kiện; trả thiếu/hỏng/mất cập nhật đúng thiết bị thực tế.
- Quản lý gắn nhãn nhu cầu. Sinh viên chọn nhu cầu và khoảng giờ tại Tổng quan để tìm thiết bị còn lịch, theo chính sách đang áp dụng.

| Nhóm | API bổ sung |
|---|---|
| Báo hỏng | `POST /incident-photos`, `POST /loans/:id/incidents`, `GET /incidents/me`, `POST /admin/units/:id/incidents`, `GET /admin/incidents`, `POST /admin/incidents/:id/actions`, `GET /admin/units/:id/history` |
| Bộ thiết bị | `PUT /admin/units/:id/components` |
| Nhãn và gợi ý | `GET /tags`, `POST /admin/tags`, `PUT /admin/items/:id/tags`, `GET /recommendations` |

## Tuần 8 — Thống kê

`GET /admin/reports/advanced?from=YYYY-MM-DD&to=YYYY-MM-DD`, theo ngày Việt Nam, tối đa 366 ngày. API và màn hình ghi rõ cách tính:

| Chỉ số | Cách tính |
|---|---|
| Sử dụng | Số lượt giao trong khoảng; giờ sử dụng tính phần giao nhau với khoảng báo cáo, gồm lượt giao trước ngày bắt đầu, tối đa đến hiện tại |
| Trả đúng hạn | Lượt đã trả trước hạn hoặc trong 30 phút miễn phạt / lượt đã trả trong khoảng; loại lượt ghi mất |
| Nhu cầu chưa đáp ứng | Mục chờ tạo trong khoảng đã hết hạn chưa được phục vụ + số đơn riêng biệt hủy trong khoảng do không có bộ thay thế; không cộng chờ đang mở, đã phục vụ, tự hủy hoặc từ chối thông thường |
| Sự cố | Báo hỏng tạo trong khoảng, nhóm theo đơn vị |
| Giao theo ngày | Số lượt giao mỗi ngày Việt Nam |

## Migration và kiểm tra

Thứ tự mới: `004_policies.sql`, `005_waitlist.sql`, `006_renewals.sql`, `007_repairs_kits_tags.sql`. Database đã chạy nhánh teammate với `004_waitlist_policy.sql` và `005_repairs_kits_tags.sql` có bước chuyển tự động sang schema chuẩn. Hồ sơ cũ được sao chép và giữ bảng/cột legacy để đối chiếu; trạng thái gia hạn hủy chỉ giữ trong bảng legacy. Sao lưu database trước khi nâng cấp môi trường thật.

Kiểm thử: `waitlist.test.js`, `upgrades-integration.test.js`, `policy-renewals.test.js`, `qr.test.js`, `kits-integration.test.js`, `kit-renewals.test.js`, `upgrades.test.js`, `incident-loan-history.test.js`, `legacy-migration.test.js`, cùng các kiểm thử MVP. Chạy `npm run lint`, `npm run build`, `npm test` với `TEST_DATABASE_URL` riêng.

## Giao diện và giới hạn

Hai cổng có Tổng quan, điều hướng desktop/mobile, chế độ sáng/tối và cảnh 3D giảm chuyển động khi hệ điều hành yêu cầu. QR giữ phương án nhập tay; camera cần HTTPS/localhost và quyền truy cập. Thông báo hiện trong ứng dụng, chưa gửi email/SMS. Chi phí sửa chữa chưa tự cộng vào tiền phạt. Thống kê không ghi nhận mọi lần kiểm tra lịch thất bại nếu sinh viên không đăng ký chờ.
