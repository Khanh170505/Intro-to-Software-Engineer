# Hợp đồng kỹ thuật CampusShare

Phạm vi MVP gồm tài khoản, danh mục và kho, đơn mượn, duyệt lịch, giao trả, thông báo hạn và báo cáo cơ bản. Danh sách chờ áp dụng cho mốc demo sau MVP. QR, gia hạn, bộ thiết bị, sửa chữa, quy định cấu hình, gợi ý và báo cáo nâng cao theo [pipeline dự án](../CampusShare-pipeline.md). Các giới hạn vận hành áp dụng theo chính sách đã duyệt trong [phiếu khảo sát](khao-sat.md).

## Quyền và chuyển trạng thái

| Thao tác | Quyền | Trước → sau và tác động |
|---|---|---|
| Tra cứu | Hai vai trò đã đăng nhập | Mặc định lọc hôm nay theo giờ Việt Nam, cho chọn ngày khác. Trả lịch và thông tin đồ. Ẩn danh tính người đang mượn với sinh viên. |
| Tạo đơn | Sinh viên, cho mình | Tạo `PENDING`; đơn thường chưa giữ chỗ. Từ chối nếu giờ sai, đồ đóng nhận đặt hoặc tài khoản bị chặn. |
| Duyệt | Quản lý | `PENDING → APPROVED`; kiểm tra lại lịch, tình trạng đồ và hạn mức trong giao dịch rồi giữ chỗ và gửi thông báo có mã đơn, địa điểm, giờ nhận và hạn trả vào tài khoản sinh viên. |
| Từ chối | Quản lý | `PENDING → REJECTED`; lưu lý do. Giải phóng giữ tạm nếu đơn sinh từ lời mời. |
| Hủy | Sinh viên sở hữu đơn hoặc quản lý | `PENDING/APPROVED → CANCELLED`; giải phóng giữ chỗ. Hủy từ phía quản lý có lý do và thông báo. |
| Quá giờ đến lấy | Tác vụ nền | `APPROVED → EXPIRED`; chỉ thực hiện khi chưa giao và đã hết khung nhận 30 phút cho đơn thường hoặc 60 phút cho đơn theo lời mời, cắt ở giờ đóng quầy hoặc hạn trả. Giải phóng giữ chỗ. Đơn bị ảnh hưởng do kho được chuyển admin xử lý. |
| Đến lấy muộn | Quản lý | Kiểm tra đồ còn ở kho và lịch mới khả dụng. Hủy đơn cũ, tạo đơn mới đã duyệt bắt đầu từ giờ tại quầy, liên kết hai hồ sơ và thông báo. |
| Xử lý hết đồ | Quản lý | Đổi sang thiết bị tương đương nếu có lịch phù hợp. Nếu hết đồ thay thế, chuyển đơn sang `CANCELLED`. Gửi kết quả vào tài khoản người có lịch. |
| Giao | Quản lý | `APPROVED → CHECKED_OUT`; xác nhận trong khung nhận, đồ đã về kho và đủ điều kiện giao. Tạo lượt, lưu biên bản và hạn trả. |
| Trả | Quản lý | `CHECKED_OUT → RETURNED`; lưu biên bản, mốc trả, giải phóng lịch. Nếu có thiếu/hỏng, cùng giao dịch chuyển đồ sang `NEEDS_INSPECTION`. |
| Khoản phạt | Hệ thống và quản lý | Khi đóng lượt, hệ thống tính phí trả muộn theo quy tắc. Nếu mất toàn bộ hoặc một phần, quản lý nhập giá thay thế có căn cứ. Tài khoản sinh viên nhận thông báo. Quản lý ghi nhận đã thu tại quầy và lưu người xác nhận, thời điểm. |
| Xem hồ sơ và ảnh | Sinh viên sở hữu lượt hoặc quản lý | Kiểm tra quyền trên từng bản ghi. |

`OVERDUE` là chỉ báo tính từ lượt đang mở có `now > dueAt`. Trạng thái bảo trì của đồ được lưu riêng gồm `READY`, `NEEDS_INSPECTION`, `IN_REPAIR`, `ARCHIVED`. Quản lý xác nhận `READY` sau kiểm tra, sửa hoặc xử lý món bị mất. Khi mất toàn bộ thiết bị, hệ thống đóng lượt với kết quả mất và không đưa món trở lại kho khả dụng. Các lịch đã duyệt bị ảnh hưởng xuất hiện để quản lý đổi món hoặc hủy có lý do.

## Mô hình dữ liệu

```mermaid
erDiagram
    USERS ||--o{ BORROW_REQUESTS : creates
    USERS ||--o{ NOTIFICATIONS : receives
    CATEGORIES ||--o{ ITEM_MODELS : groups
    ITEM_MODELS ||--o{ INVENTORY_UNITS : has
    INVENTORY_UNITS ||--o{ UNIT_ACCESSORIES : lists
    INVENTORY_UNITS ||--o{ BORROW_REQUESTS : requested_for
    INVENTORY_UNITS ||--o{ RESERVATIONS : reserves
    BORROW_REQUESTS o|--o| RESERVATIONS : links
    BORROW_REQUESTS ||--o| LOANS : becomes
    LOANS ||--o| PENALTIES : incurs
    LOANS ||--o{ INSPECTIONS : records
    INSPECTIONS ||--o{ INSPECTION_LINES : captures
    INSPECTIONS ||--o{ INSPECTION_PHOTOS : attaches
    USERS ||--o{ WAITLIST_ENTRIES : joins
    ITEM_MODELS ||--o{ WAITLIST_ENTRIES : requested_for
    WAITLIST_ENTRIES ||--o{ WAITLIST_OFFERS : receives
    WAITLIST_OFFERS o|--|| RESERVATIONS : holds
```

| Nhóm | Khóa và cột chính |
|---|---|
| Tài khoản | `users(id, email, password_hash, role, active)`. Email duy nhất, vai trò `STUDENT` hoặc `MANAGER`. Phiên tách ở `sessions`. |
| Danh mục và kho | `categories(id, name)`, `item_models(id, category_id, name, guide)`, `inventory_units(id, item_model_id, code, maintenance_status, condition)`, `unit_accessories(id, unit_id, name, expected_quantity)`. Mã đơn vị duy nhất. |
| Đơn và giữ lịch | `borrow_requests(id, student_id, unit_id, pickup_at, due_at, pickup_location, status, decision_reason, replaces_request_id)`, `reservations(id, unit_id, request_id, slot, status, expires_at)`. `request_id` có thể rỗng khi lời mời chưa được chấp nhận. Lịch còn hiệu lực dùng `HELD` hoặc `CONFIRMED`, lịch đã nhả dùng `RELEASED`. |
| Lượt mượn | `loans(id, request_id, unit_id, checked_out_at, due_at, returned_at, closed_at, outcome)`. `request_id` duy nhất. Chỉ một lượt chưa đóng cho mỗi đơn vị. Khi mất toàn bộ, lưu `outcome = LOST`, ghi `closed_at` và để trống `returned_at`. |
| Khoản phạt | `penalties(id, loan_id, late_amount_vnd, replacement_amount_vnd, reason, recorded_by, recorded_at, collected_by, collected_at)`. Một hồ sơ phạt cho một lượt. Hai cột thu rỗng đến khi quản lý xác nhận đã thu. Tổng tiền bằng hai thành phần cộng lại. |
| Biên bản | `inspections(id, loan_id, kind, recorded_by, recorded_at, condition, notes)`, duy nhất theo `(loan_id, kind)` với `CHECKOUT` và `RETURN`. `inspection_lines` lưu tên và số lượng tại thời điểm kiểm tra. Trong MVP, `inspection_photos` lưu ảnh nhị phân và quyền truy cập qua biên bản trong PostgreSQL. |
| Thông báo và lịch sử | `desk_settings(location, time_zone, opening, closing, open_weekdays)`, `notifications(id, user_id, type, dedupe_key, created_at, read_at)`, `audit_events(actor_id, action, entity_type, entity_id, created_at)`, `outbox_events(id, type, payload, processed_at)`. |
| Hàng chờ | `waitlist_entries(id, student_id, item_model_id, pickup_at, due_at, status, created_at)`, `waitlist_offers(id, entry_id, reservation_id, offered_pickup_at, offered_due_at, reply_by, status)`. Dùng ID làm tiêu chí phụ khi cùng thời điểm đăng ký. |

### Quy tắc ghi dữ liệu

1. Giờ quầy 09:00–18:00 từ thứ Hai đến thứ Sáu, theo giờ Việt Nam. Giờ nhận trước 18:00, giờ trả có thể đúng 18:00. Lượt tối đa 72 giờ theo thời gian thực. Lưu thời điểm dưới dạng `timestamptz`. Mỗi khoảng lịch dùng kiểu `tstzrange` với biên `[pickupAt, dueAt)`. `pickupAt` phải trước `dueAt`. Khi tạo đơn cả hai ở tương lai. Nếu A kết thúc đúng lúc B bắt đầu thì hai khoảng tiếp giáp.
2. Dùng ràng buộc loại trừ PostgreSQL theo `unit_id` và khoảng lịch chồng lấn cho các bản ghi `HELD` hoặc `CONFIRMED`. Kiểm tra lại khi duyệt. Ở thao tác duyệt hoặc lập đơn tại quầy, khóa bản ghi sinh viên trước bản ghi đơn vị và đếm lại để không vượt hai món đã duyệt hoặc đang mượn. Nếu còn lượt quá hạn, chặn tạo đơn, duyệt đơn và lập đơn tại quầy đến khi trả hoặc đóng hồ sơ mất. Cập nhật lịch, trạng thái và sự kiện trong một giao dịch.
3. Kiểm tra đơn `APPROVED`, đúng giờ nhận và chưa có lượt mở cùng đơn vị trước khi tạo lượt. Khi trả, lưu giờ trả thực tế và giữ nguyên dữ liệu lịch dự kiến để đối chiếu. Checklist bắt buộc và lưu mã bộ, tình trạng và số lượng từng món. Khi nghi lỗi, ghi nhận đã thử hoạt động trước khi giao. Khi nhận trả thiếu phụ kiện hoặc hư hỏng có thể đối chiếu, yêu cầu ảnh. Khi báo mất cả bộ, yêu cầu mô tả và xác nhận của quản lý. Khi lập lại đơn đến muộn, kiểm tra còn đồ tại quầy và khoảng mới, sau đó hủy đơn cũ, tạo đơn đã duyệt và cập nhật lịch trong một giao dịch. Khi đổi thiết bị, khóa cả hai đơn vị trước khi cập nhật.
4. Tác vụ nền tính nhắc hạn, hết giờ lấy nếu áp dụng và hết hạn lời mời. Mỗi sự kiện có khóa chống lặp. Yêu cầu giao hoặc trả lặp nhận kết quả đã ghi hoặc `409 STATE_CONFLICT` theo thao tác, không tạo thêm biên bản.
5. Hàng chờ dùng thứ tự đăng ký trong nhóm còn khoảng phù hợp. Dùng `replyBy = offeredPickupAt - 24 giờ`. Sau mốc của lịch gốc, chỉ mời nếu có phương án nhận muộn hơn tối đa một ngày quầy mở, giữ nguyên thời lượng, vẫn trong lịch khả dụng và còn thời gian phản hồi. Mốc 24 giờ dùng thời gian thực nên có thể rơi vào ngày quầy nghỉ. Hiển thị lịch mới, hạn phản hồi và khung đến lấy kéo dài. Chấp nhận tạo đơn `PENDING` gắn giữ tạm đến giờ nhận để quản lý duyệt. Hết hạn ở bước nào thì nhả lịch và xét người tiếp theo.

### Tính và thu tiền phạt

- Với lượt đã trả, trừ 30 phút miễn phạt khỏi thời gian quá hạn. Phần dương được làm tròn lên theo khối 24 giờ, mỗi khối 5.000 đồng, tối đa 30.000 đồng tiền trả muộn cho mỗi lượt. Ví dụ, trả chậm đúng 30 phút không phát sinh tiền phạt, chậm 31 phút tính 5.000 đồng.
- Khi thiếu phụ kiện, cộng phí trả muộn nếu có với giá thay thế do quản lý nhập kèm lý do và căn cứ giá. Khi mất cả bộ chỉ áp dụng giá thay thế bộ. Quản lý xác nhận đã thu tại quầy một lần, lưu tác nhân và mốc giờ rồi thông báo cho sinh viên.

## API

Tiền tố `/api/v1`. Các thời điểm dùng ISO 8601 kèm múi giờ. Môi trường triển khai dùng cookie phiên, xác thực và kiểm tra CSRF cho thao tác ghi. Danh sách trả `{ items, total, page, pageSize }`. Lỗi dùng `{ error: { code, message } }`.

Cập nhật 11/12/2026: hợp đồng phân trang và đọc/chưa đọc, nhật ký và outbox đã triển khai qua migration 008. Mặc định API 20 bản ghi, tối đa 100; các mục lịch sử tuần 3–4 bên dưới mô tả phiên bản cũ. Xem [hợp đồng hiện tại và nghiệm thu](../CORRECTNESS_CONTRACT_2026-12-11.md).

| Nhóm | API | Hợp đồng tối thiểu |
|---|---|---|
| Phiên | `POST /auth/login`, `GET /auth/me`, `POST /auth/logout` | Đăng nhập bằng `email, password`. Phiên trả `id, displayName, role`. |
| Danh mục | `GET /items`, `GET /items/:id`, `GET /items/:id/availability` | Lọc theo `q, categoryId, condition, pickupAt, dueAt`. Màn hình chi tiết trả danh sách đơn vị, checklist mặc định và lịch khả dụng cho khoảng đã chọn. |
| Địa điểm quầy | `PATCH /admin/desk-settings` | Quản lý lưu `location`. Đơn đã duyệt lưu địa điểm dùng khi xác nhận. |
| Kho | `POST /admin/items`, `POST /admin/items/:id/units`, `PATCH /admin/units/:id` | Quản lý tạo mẫu và đơn vị, chỉnh tình trạng, trạng thái bảo trì, phụ kiện. |
| Đơn | `POST /requests`, `GET /requests/me`, `GET /loans/me`, `POST /requests/:id/cancel` | Tạo đơn trả `201` và trạng thái `PENDING`. Đơn và lượt mượn chỉ trả cho sinh viên sở hữu. |
| Duyệt | `GET /admin/requests`, `POST /admin/requests/:id/approve`, `POST /admin/requests/:id/reject` | Duyệt trả đơn `APPROVED` và mã giữ lịch. Từ chối nhận `reason`. Hai thao tác trả `200`. |
| Đến muộn và hết đồ | `POST /admin/requests/:id/rebook`, `POST /admin/requests/:id/resolve-unavailable` | Lập lại đơn nhận `dueAt`, thời điểm nhận lấy từ máy chủ. Xử lý hết đồ cho biết đơn đã đổi sang mã thay thế hay đã hủy. Hai thao tác lưu lịch sử và gửi thông báo. |
| Khoản phạt | `POST /admin/loans/:id/penalty`, `POST /admin/loans/:id/penalty/collect` | Giá thay thế nhận `replacementAmountVnd` và `basis`. Máy chủ tính tiền trả muộn, lấy người xác nhận và mốc thu từ phiên và đồng hồ máy chủ. Sinh viên xem chi tiết trong hồ sơ. |
| Giao trả | `POST /admin/requests/:id/checkout`, `POST /admin/loans/:id/return` | Cùng hình dạng biên bản. Giao trả `201` và mã lượt. Trả đồ trả `200`, giờ trả thực tế và trạng thái bảo trì. |
| Ảnh | `POST /admin/inspection-photos`, `GET /inspection-photos/:id` | Tải multipart với trường `file`, trả `201` và `photoId`. Quyền mở ảnh kế thừa quyền xem biên bản. Ảnh tạm chỉ quản lý đã tải có quyền gắn. |
| Theo dõi | `GET /notifications`, `PATCH /notifications/:id`, `GET /admin/dashboard`, `GET /admin/loans`, `GET /admin/reports/loans`, `GET /admin/reports/overdue` | Đọc và đánh dấu thông báo của mình. Quản lý lọc lượt, hạn trả và sự cố kho. |
| Hàng chờ | `POST /waitlist`, `GET /waitlist/me`, `POST /waitlist/:id/cancel`, `POST /waitlist/offers/:id/respond` | Tạo mục bằng `itemModelId, pickupAt, dueAt`. Phản hồi bằng `decision: ACCEPT/DECLINE`. |

### Hợp đồng đang dùng trong tuần 3

- `GET /items/:id/availability` nhận `pickupAt` và `dueAt` có múi giờ. Trả `itemId, pickupAt, dueAt, units`. Mỗi đơn vị gồm `id, code, status` với một trong ba trạng thái `AVAILABLE`, `RESERVED`, `UNAVAILABLE`.
- `POST /requests` nhận `unitId` là ID dạng số hoặc mã thiết bị dạng chuỗi. `GET /requests/me` trả các đơn của phiên sinh viên. `GET /admin/requests` cho quản lý lọc theo `status`. Hai danh sách tuần 3 trả `{ items }`.
- `POST /admin/requests/:id/approve` ghi đơn, giữ lịch và thông báo trong cùng giao dịch. Khi PostgreSQL từ chối lịch trùng, API trả `409 SCHEDULE_CONFLICT`. Đơn vẫn chờ duyệt để quản lý xử lý tiếp.
- `GET /notifications` trả thông báo duyệt hoặc từ chối cho đúng sinh viên. Lời duyệt lấy địa điểm từ cấu hình `PICKUP_LOCATION`. Khoảng giữ hết hạn của đơn chưa nhận được giải phóng khi xử lý yêu cầu tiếp theo. Tác vụ chạy theo lịch thuộc phần theo dõi của MVP.

### Hợp đồng giao nhận dùng trong tuần 4

- `GET /admin/requests/:id/checkout` trả checklist để quản lý mở biên bản giao. `POST` trên cùng đường dẫn lưu biên bản và trả `201` cùng hồ sơ lượt mượn. `POST /admin/loans/:id/return` lưu biên bản trả dựa trên checklist lúc giao rồi trả hồ sơ đã đóng.
- Payload biên bản gồm `condition`, `lines`, `photoIds`, `notes` và kết quả thử hoạt động khi có dấu hiệu lỗi. Khi mất toàn bộ, gửi `condition: LOST`, `lines: []` và mô tả. Với phụ kiện thiếu hoặc hư hỏng, gửi ít nhất một ảnh đối chiếu.
- `POST /admin/inspection-photos` nhận một ảnh multipart mỗi lần. Chỉ người tải có thể gắn ảnh chưa dùng vào biên bản trong 24 giờ. Sau khi gắn, quản lý và sinh viên sở hữu lượt mượn có thể mở ảnh. MVP lưu JPEG, PNG hoặc WebP tối đa 5 MB mỗi tệp trong PostgreSQL.
- `GET /loans/me` trả lịch sử và biên bản của đúng sinh viên. `GET /admin/reports/loans` trả `{ summary, items }`. Tác vụ nền kiểm tra hạn mỗi phút, chống lặp thông báo theo lượt và hạn trả.
- Khi cần thu giá thay thế, `POST /admin/loans/:id/penalty` nhận `replacementAmountVnd` và `basis`. `POST /admin/loans/:id/penalty/collect` ghi thời điểm và người xác nhận đã thu.

Ví dụ gửi đơn từ dữ liệu demo.

```json
{
  "unitId": "A01",
  "pickupAt": "2026-12-07T13:00:00+07:00",
  "dueAt": "2026-12-09T17:00:00+07:00"
}
```

```json
{"id":"REQ-001","unitId":"A01","status":"PENDING"}
```

Ví dụ biên bản trả thiếu cáp. Danh sách dòng khi trả dựa trên ảnh chụp dữ liệu checklist lúc giao. Máy chủ suy ra thiếu khi số lượng thực nhận thấp hơn lúc giao.

```json
{
  "condition": "GOOD",
  "lines": [
    {"accessoryId":"board","actualQuantity":1,"damaged":false},
    {"accessoryId":"cable","actualQuantity":0,"damaged":false},
    {"accessoryId":"sensor","actualQuantity":1,"damaged":false}
  ],
  "photoIds": ["PHOTO-001"],
  "notes": "Thiếu cáp USB"
}
```

```json
{"loanId":"LOAN-001","status":"RETURNED","unitStatus":"NEEDS_INSPECTION","returnedAt":"2026-12-08T15:00:00+07:00"}
```

| HTTP | Mã lỗi cần hỗ trợ |
|---|---|
| 400 | `VALIDATION_ERROR` cho khoảng ngày, checklist hoặc ảnh không hợp lệ |
| 401 | `UNAUTHENTICATED` |
| 403 | `FORBIDDEN` cho thao tác ngoài vai trò |
| 404 | `NOT_FOUND` cho bản ghi không tồn tại hoặc hồ sơ cá nhân ngoài quyền xem |
| 409 | `SCHEDULE_CONFLICT`, `UNIT_UNAVAILABLE`, `STATE_CONFLICT`, `OFFER_EXPIRED`, `BORROW_LIMIT`, `ACCOUNT_OVERDUE` |
