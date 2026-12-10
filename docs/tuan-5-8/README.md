# Bàn giao tuần 5–8 CampusShare

Tài liệu này ghi lại các hạng mục sau MVP theo [proposal](../proposal.txt) và [pipeline](../CampusShare-pipeline.md): danh sách chờ (tuần 5), QR, gia hạn và quy định mượn (tuần 6), báo hỏng và sửa chữa, mượn theo bộ, gợi ý theo nhu cầu (tuần 7), thống kê nâng cao, kiểm thử hồi quy và bàn giao (tuần 8). Giao diện của cả hai cổng được thiết kế lại theo cùng một hệ thống màu, có chế độ sáng và tối.

## Chạy thử nhanh

```sh
npm ci
npm run db:migrate
npm run db:seed
npm run db:seed:demo   # sinh viên C, tripod T01–T02, cảm biến S01–S02, bộ IoT K01, máy tính C01, nhãn nhu cầu
```

`sinhvien.c@campusshare.test` dùng mật khẩu `DEMO_STUDENT_PASSWORD`. Seed demo chạy lặp an toàn.

## Tuần 5 — Danh sách chờ

| Nội dung | Cách triển khai |
|---|---|
| Đăng ký chờ | Khi kiểm tra lịch mà mọi đơn vị của mẫu đều không còn trống, sinh viên bấm **Đăng ký chờ**. API từ chối (`UNITS_AVAILABLE`) nếu vẫn còn đơn vị trống. Mỗi sinh viên có tối đa một mục chờ còn hiệu lực cho cùng mẫu và cùng khoảng. |
| Xét hàng chờ | `reviewWaitlist` chạy sau khi trả đồ, hủy hoặc từ chối đơn, đổi trạng thái thiết bị, hoàn tất sửa chữa, từ chối lời mời, và mỗi phút trong tác vụ nền. Người đăng ký sớm nhất có khoảng phù hợp được mời trước; mục chưa phù hợp giữ nguyên vị trí. Khóa advisory và chỉ mục duy nhất chặn xử lý lặp. |
| Lời mời và giữ chỗ tạm | Tạo lịch giữ `HELD` cho đơn vị được chọn, hạn phản hồi bằng giờ nhận trừ `offerResponseHours` (mặc định 24 giờ). |
| Qua mốc phản hồi | Nếu lịch gốc đã qua mốc phản hồi, hệ thống đề xuất dời sang ngày quầy mở kế tiếp, giữ nguyên giờ và thời lượng. Lời mời ghi `shifted = true` và sinh viên thấy cảnh báo rõ. |
| Chấp nhận | Tạo đơn `PENDING` gắn với lời mời, lịch giữ kéo dài đến giờ nhận. Quản lý duyệt thì lịch thành `CONFIRMED` với khung đến lấy `offerPickupWindowMinutes` (mặc định 60 phút). Nếu không được duyệt trước giờ nhận, đơn hết hạn cùng lịch giữ. |
| Thu hồi | Lời mời bị từ chối, hết hạn hoặc mất hiệu lực vì thiết bị chuyển sang Cần kiểm tra, Đang sửa hoặc Ngừng dùng thì lịch giữ được giải phóng và hàng chờ được xét lại. Khi lời mời mất hiệu lực, mục chờ giữ nguyên vị trí. |

## Tuần 6 — QR, gia hạn và quy định mượn

- **QR**: mỗi đơn vị có mã `campusshare:unit:<MÃ>` tại `GET /admin/units/:id/qr.svg`. Mục **Quét QR** dùng camera qua BarcodeDetector khi trình duyệt hỗ trợ, nếu không thì nhập mã tay. `GET /admin/scan?code=` mở lượt đang mượn để nhận trả hoặc đơn đã duyệt để giao. Quản lý vẫn tự xác nhận biên bản.
- **Gia hạn**: sinh viên gửi hạn mới ở **Lịch sử mượn**. Khi duyệt, API kiểm tra lại lịch kế tiếp (gồm cả thành phần nếu là bộ), số lần và số giờ gia hạn, rồi cập nhật hạn trả, đơn và lịch giữ trong một giao dịch. Ràng buộc chống chồng lịch của PostgreSQL là lớp bảo vệ cuối.
- **Quy định mượn**: bảng `lending_policy` gồm số món tối đa, thời lượng tối đa, số lần và số giờ gia hạn, chặn khi quá hạn, khung đến lấy và hạn phản hồi lời mời. Thông báo lỗi nêu giá trị đang áp dụng. Giá trị lúc duyệt được lưu vào `borrow_requests.policy_snapshot`. Giờ quầy và mức phạt trả muộn giữ theo chính sách đã duyệt.

## Tuần 7 — Báo hỏng, mượn theo bộ và gợi ý

- **Báo hỏng và sửa chữa**: người đang mượn gửi mô tả và tối đa 3 ảnh; quản lý cũng có thể báo hỏng từ kho. Thiết bị chuyển sang Cần kiểm tra và bị loại khỏi kết quả đặt mới. Lịch đã duyệt bị ảnh hưởng hiện cảnh báo ở **Duyệt yêu cầu** để đổi đồ hoặc hủy có thông báo. Quản lý ghi Bắt đầu sửa, Ghi chú, Sửa xong (mở lại lịch và xét hàng chờ) hoặc Ngừng sử dụng, kèm chi phí. Lịch sử sửa chữa xem ở mục Lịch sử của từng đơn vị.
- **Mượn theo bộ**: quản lý khai báo thành phần của một bộ bằng mã thiết bị. Trigger `sync_kit_reservations` tạo lịch giữ con cho từng thành phần nên duyệt bộ thất bại nếu một thành phần đã bị giữ, và mọi thay đổi lịch của bộ áp dụng cho thành phần. Checklist giao và trả có một dòng cho từng thành phần cùng phụ kiện của thành phần. Bộ chỉ sẵn sàng khi mọi thành phần sẵn sàng. Không hỗ trợ bộ lồng nhau.
- **Gợi ý theo nhu cầu**: quản lý gắn nhãn như "Thực hành IoT", "Quay thuyết trình". Ở **Tổng quan**, sinh viên chọn nhu cầu và khoảng giờ để thấy các mẫu còn đơn vị trống trong khoảng đó.

## Tuần 8 — Thống kê nâng cao

`GET /admin/reports/advanced?from=YYYY-MM-DD&to=YYYY-MM-DD` (giờ Việt Nam, tối đa 366 ngày). Mỗi chỉ số trả kèm định nghĩa:

| Chỉ số | Cách tính |
|---|---|
| Sử dụng theo mẫu đồ | Số lượt giao có giờ giao trong khoảng và số giờ sử dụng nằm trong khoảng |
| Tỷ lệ trả đúng hạn | Lượt trả trước hạn hoặc trong 30 phút miễn phạt, chia số lượt đã trả trong khoảng. Không tính lượt ghi mất |
| Nhu cầu chưa đáp ứng | Mục đăng ký chờ, đơn bị từ chối và đơn bị hủy vì không có bộ thay thế |
| Sự cố theo thiết bị | Số báo hỏng tạo trong khoảng, nhóm theo đơn vị |
| Lượt giao theo ngày | Số lượt giao mỗi ngày |

## API mới

| Nhóm | API |
|---|---|
| Quy định | `GET /policy`, `PATCH /admin/policy` |
| Danh sách chờ | `POST /waitlist`, `GET /waitlist/me`, `POST /waitlist/:id/cancel`, `POST /waitlist/offers/:id/respond`, `GET /admin/waitlist` |
| Gia hạn | `POST /loans/:id/extensions`, `POST /extensions/:id/cancel`, `GET /admin/extensions`, `POST /admin/extensions/:id/approve`, `POST /admin/extensions/:id/reject` |
| QR | `GET /admin/units/:id/qr.svg`, `GET /admin/scan?code=` |
| Báo hỏng | `POST /incident-photos`, `POST /loans/:id/incidents`, `GET /incidents/me`, `POST /admin/units/:id/incidents`, `GET /admin/incidents`, `POST /admin/incidents/:id/actions`, `GET /admin/units/:id/history` |
| Bộ thiết bị | `PUT /admin/units/:id/components` |
| Gợi ý | `GET /tags`, `POST /admin/tags`, `PUT /admin/items/:id/tags`, `GET /recommendations` |
| Thống kê | `GET /admin/reports/advanced` |

Migration mới: `004_waitlist_policy.sql`, `005_repairs_kits_tags.sql`.

## Kịch bản nghiệm thu A01

`backend/test/upgrades.test.js` chạy đúng các kịch bản trong proposal mục 6 và 9:

1. A giữ A01 đến thứ Tư 17:00. B đăng ký chờ nhận 16:00 thứ Tư, C đăng ký sau, nhận 16:30.
2. A trả đủ thứ Ba 15:00, B nhận lời mời, hạn phản hồi 16:00 thứ Ba.
3. B không phản hồi, lúc 16:00 thứ Ba lời mời hết hạn và C được mời, hạn phản hồi 16:30 thứ Ba. C chấp nhận, quản lý duyệt, khung đến lấy 60 phút.
4. A trả thiếu cáp, A01 sang Cần kiểm tra, hàng chờ dừng. Quản lý xác nhận sẵn sàng thì B được mời.
5. Đề xuất dời một ngày quầy mở khi đã qua mốc phản hồi, và đơn từ lời mời hết hạn nếu không được duyệt trước giờ nhận.

## Hướng dẫn hằng ngày cho quản lý

1. Mở **Tổng quan** để xem đơn chờ duyệt, lượt sắp đến hạn, quá hạn, yêu cầu gia hạn, đồ hỏng và cảnh báo lịch bị ảnh hưởng.
2. Tại quầy, dùng **Quét QR** để mở đúng hồ sơ giao hoặc trả.
3. Xử lý **Gia hạn** và **Báo hỏng và sửa chữa** trong ngày để hàng chờ được xét kịp.
4. Đổi thông số ở **Quy định mượn** khi CLB thay đổi chính sách; đơn đã duyệt giữ giá trị lúc duyệt.
5. Xem **Thống kê** cuối tuần, ghi rõ khoảng ngày khi báo cáo.

## Giới hạn đã biết

- Quét bằng camera cần trình duyệt có BarcodeDetector (Chrome, Edge trên Android và máy tính). Safari trên iPhone dùng ô nhập mã.
- Thông báo vẫn chỉ nằm trong ứng dụng, chưa gửi email hoặc tin nhắn.
- Thống kê nhu cầu chưa đáp ứng chưa đếm lần sinh viên gửi đơn bị chặn vì trùng lịch mà không đăng ký chờ, vì các lần này không được lưu.
- Chi phí sửa chữa chỉ được ghi nhận, chưa tự tính vào khoản phạt của sinh viên.
