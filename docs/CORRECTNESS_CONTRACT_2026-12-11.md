# Bản sửa và nghiệm thu ngày 11/12/2026

## Sáu lỗi đã xử lý

| Lỗi đã tái hiện | Hành vi sau sửa | Bằng chứng trong repository |
|---|---|---|
| Thống kê tính giờ sử dụng cho thiết bị chưa từng mượn | Chỉ cộng lượt mượn thực, cắt khoảng theo kỳ báo cáo và hiện tại; khoảng không giao nhau bằng 0 | `backend/test/report-regressions.test.js` |
| Đổi bộ bị hủy khi hai bộ dùng chung thành phần tốt | Bỏ qua giữ chỗ của chính đơn đang chuyển; giữ nguyên xung đột với đơn khác, chuyển bộ nguyên tử | `backend/test/workflow-regressions.test.js` |
| Sửa kho thành READY bỏ qua báo hỏng chưa xử lý | Từ chối trước khi sửa bất kỳ thông tin/phụ kiện nào nếu còn OPEN/IN_REPAIR | `backend/test/workflow-regressions.test.js` |
| Báo hỏng đồng thời trả đồ gây deadlock | Cùng lấy khóa điều phối trước khóa hàng; cả báo hỏng và trả đều được lưu | `backend/test/workflow-regressions.test.js` |
| Tệp chỉ có đầu PNG được chấp nhận là ảnh | Giải mã đầy đủ bằng sharp, kiểm tra MIME, CRC/chunk PNG và giới hạn tài nguyên | `backend/test/photo-validation.test.js`, `photo-limit-boundary.test.js` |
| Gợi ý giữ dữ liệu lịch đã hết hạn | Chạy hết hạn và chuyển hàng chờ trước truy vấn gợi ý | `backend/test/report-regressions.test.js` |

Kiểm tra biên ảnh gồm JPEG/PNG/WebP thật, WebP động, ảnh hỏng/cắt cụt, APNG bị từ chối, giới hạn 16 triệu điểm ảnh và tệp JPEG đúng 5 MiB được chấp nhận; quá một byte trả 413. Giới hạn giải mã là 3 giây mỗi tác vụ native, tối đa 4 kênh; 16 triệu điểm ảnh tính tổng các khung hình WebP. PNG động không thuộc định dạng hỗ trợ.

## Phần hợp đồng được bổ sung

- Thông báo: `GET /notifications` trả `readAt`, `unreadCount`; `PATCH /notifications/:id` nhận `{ "read": true }` hoặc `false`. Chỉ sinh viên sở hữu được sửa, có CSRF và gọi lặp không đổi mốc đã đọc. UI cho đánh dấu đọc/chưa đọc và giữ trạng thái sau tải lại.
- Phân trang: danh mục, loại đồ, nhãn, gợi ý, đơn, lượt mượn, hàng chờ, gia hạn, báo hỏng, thông báo và hai danh sách vận hành trả `items,total,page,pageSize`. Mặc định API 20, tối đa 100; trang bắt đầu từ 1. UI danh mục chọn rõ 12, thông báo chọn 10. Số đếm trạng thái tính trên toàn bộ danh sách trong phạm vi quyền/tìm kiếm, trước lọc trạng thái. Các dropdown loại đồ/nhãn tải đủ các trang. Đơn và thông báo có phân trang độc lập.
- Nhật ký: PostgreSQL ghi thay đổi nghiệp vụ/kho cùng giao dịch vào `audit_events`; thao tác rollback không xuất hiện. Tác nhân lấy từ phiên, tác vụ tự động là hệ thống. Không ghi mật khẩu, token phiên hay nội dung ảnh. Quản lý xem/lọc tại **Nhật ký thao tác**.
- Gửi thông báo bền vững: `outbox_events` được tạo cùng giao dịch nghiệp vụ, chống trùng bằng khóa duy nhất. Thử gửi ngay bằng savepoint; lỗi lưu thông báo không hủy quyết định nghiệp vụ và còn bản ghi để thử lại. Worker chạy mỗi phút, lùi thời gian thử từ 1 phút tới tối đa 1 giờ; mỗi lượt xử lý tối đa 100 sự kiện. Quản lý xem **Gửi thông báo**, lọc trạng thái và thử lại. Đây là thông báo trong ứng dụng.

API quản lý bổ sung: `GET /admin/audit-events` (lọc `entityType,entityId,action,actorId`), `GET /admin/outbox-events` (lọc `status=ALL|PENDING|FAILED|PROCESSED`) và `POST /admin/outbox-events/:id/retry`. Các API yêu cầu vai trò quản lý; retry cần CSRF. Danh sách outbox không trả payload thông báo.

## Kết quả xác minh

Chạy trên cây mã cuối ngày 11/12/2026, Node.js trên Windows, PostgreSQL 18 trong cluster kiểm thử riêng; không dùng database thật hoặc sửa `.env` của người dùng.

| Kiểm tra | Kết quả |
|---|---|
| `npm test` với PostgreSQL thật | 127 đạt, 0 lỗi, 0 bỏ qua |
| Các script tái hiện độc lập của đợt audit | 6 kiểm tra đạt; ca deadlock được thay bằng regression đồng thời trong repository vì script cũ chờ deadlock xuất hiện |
| `npm run lint`, `npm run build` | Thành công cả hai cổng |
| `npm audit --omit=dev` | 0 lỗ hổng được registry báo cáo tại thời điểm chạy |
| Nâng schema 007 → 008, chạy migration lặp | Giữ thông báo cũ, không dựng lịch sử giả, không áp dụng lại migration |
| Review độc lập cuối | Đã sửa thêm tác nhân của tác vụ tự động và khóa của bước hết hạn; regression quan sát lỗi trước và đạt sau sửa |

Kiểm thử Chrome trên bản build mới: sinh viên đăng nhập, tạo đơn, phân trang độc lập đơn/thông báo, đánh dấu đọc/chưa đọc và tải lại; quản lý duyệt, giao/trả bằng mã QR, duyệt gia hạn, sinh viên báo hỏng, quản lý bị chặn chuyển READY, bắt đầu/hoàn tất sửa chữa. Giả lập lỗi PostgreSQL khi lưu thông báo: duyệt vẫn thành công, retry lỗi vẫn giữ sự kiện, khôi phục rồi retry gửi thành công; kiểm tra nhật ký người thao tác. Thống kê khoảng chưa có lượt hiển thị 0.

Hai cổng đã kiểm tra ở chiều rộng 390 px: không tràn ngang tại màn hình đơn/thông báo sinh viên và nhật ký quản lý. Khi chặn riêng API thông báo, danh sách đơn vẫn hiển thị, có lỗi thông báo riêng và phục hồi sau tải lại. Các ca hàng chờ/lời mời/hết hạn/chuyển lượt, bộ thiết bị, chính sách, phí phạt, quyền ảnh, rollback và tranh chấp đồng thời được kiểm tra bằng bộ API tự động đầy đủ.

Giới hạn: chưa nghiệm thu Render, camera vật lý, Safari hay tải lớn. Extension Chrome chưa cho truy cập tệp nên chưa xác minh tải ảnh qua UI ở lượt này; upload/giải mã và biên kích thước được kiểm tra trực tiếp qua HTTP multipart. Kết quả đạt các kiểm tra nêu trên không bảo đảm không còn lỗi ngoài phạm vi đã kiểm tra.

## Cập nhật môi trường triển khai

1. Sao lưu database theo quy trình của môi trường, cập nhật mã và chạy `npm ci` (có dependency native sharp).
2. Dừng backend cũ hoặc bố trí cửa sổ bảo trì, chạy `npm run db:migrate` với `DATABASE_URL` đúng môi trường. Lệnh sẽ áp dụng `008_operations.sql` và bỏ qua migration đã chạy. Không seed lại dữ liệu thật.
3. Build hai cổng bằng `npm run build`, khởi động backend và cập nhật hai bản frontend. Backend mới cần schema 008 trước khi phục vụ.
4. Kiểm tra health, đăng nhập hai vai trò, trang **Nhật ký thao tác**, **Gửi thông báo**, thông báo sinh viên và một luồng mượn thử trên staging.

Migration chỉ thêm cột/bảng/index/trigger; thông báo cũ được giữ, có `read_at` rỗng. Nhật ký và outbox bắt đầu từ khi nâng cấp. Đã chạy migration trên database kiểm thử; việc triển khai Render vẫn do teammate thực hiện theo quyết định trước đó.
