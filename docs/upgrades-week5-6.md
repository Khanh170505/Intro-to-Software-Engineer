# CampusShare — bản nâng cấp tuần 5–6

Triển khai ngày 10/12/2026 theo [đặc tả](superpowers/specs/2026-12-10-borrowing-upgrades-design.md) và [kế hoạch](superpowers/plans/2026-12-10-borrowing-upgrades.md). Mã nguồn được bàn giao theo hai nhóm: commit sửa lỗi và commit triển khai chức năng.

## Cập nhật và chạy

Từ thư mục gốc repo, với PostgreSQL và `backend/.env` trỏ đúng database của môi trường:

```powershell
npm ci
npm run db:migrate
npm run dev:backend
```

Ở hai terminal khác chạy `npm run dev:frontend` và `npm run dev:admin`. Cổng sinh viên mặc định 5173, quản lý 5174. `npm ci` cài lại đúng dependency cho nền tảng hiện tại, bao gồm thư viện tạo/đọc QR mới.

Migration mới: `004_policies.sql`, `005_waitlist.sql`, `006_renewals.sql`. Migration nâng cấp schema cũ, không yêu cầu seed lại và không xóa hồ sơ hiện có. Không dùng database test chung với dữ liệu thật. API test tiếp tục dùng schema tạm qua `TEST_DATABASE_URL`.

## Sửa lỗi xử lý ngoại lệ

Trước khi tìm bộ thay thế, hết hạn giữ chỗ chưa nhận không còn hiệu lực. Nếu A01 hỏng và A02 có giữ chỗ vừa hết hạn, đơn được đổi sang A02 khi lịch phù hợp. Đổi bộ được phối hợp với tác vụ hàng chờ bằng cùng khóa giao dịch để tránh deadlock giữa hai thao tác khóa nhiều thiết bị. Đơn từ lời mời vẫn giữ khung nhận 60 phút khi đổi bộ.

Luồng đến lấy muộn tiếp tục lập đơn mới tại quầy, liên kết đơn cũ, kiểm tra lịch và chính sách hiện hành rồi ghi nguyên tử. Snapshot chính sách của lần duyệt trước không bị ghi đè chỉ vì đổi thiết bị.

## Hàng chờ và lời mời

1. Sinh viên vào **Danh mục**, chọn mẫu và khoảng giờ. Nếu không có bộ phù hợp, bấm **Đăng ký hàng chờ cho lịch này**.
2. Vào **Hàng chờ** để xem đăng ký. Quản lý có cùng màn hình để theo dõi người đăng ký.
3. Khi trả đủ, hủy đơn, hết giữ chỗ hoặc thiết bị sẵn sàng trở lại, hệ thống xét thứ tự đăng ký trong các khoảng còn phù hợp. Tác vụ nền cũng xét mỗi phút khi backend hoạt động.
4. Lời mời có mã bộ, giờ nhận/trả cụ thể và hạn phản hồi. Hệ thống giữ lịch tạm; sinh viên bấm **Chấp nhận lịch được mời** hoặc **Từ chối lời mời**.
5. Chấp nhận đúng hạn tạo đơn **Chờ duyệt**, dùng cùng giữ chỗ. Quản lý duyệt tại **Duyệt yêu cầu**. Khung nhận của đơn này tối đa 60 phút, cắt tại giờ đóng quầy/hạn trả.

Hạn phản hồi là giờ nhận được mời trừ 24 giờ thực. Nếu mốc của lịch gốc đã qua, chỉ đề xuất dời tối đa một ngày quầy mở, giữ thời lượng, và cả nhận/trả phải trong ngày/giờ hợp lệ. Ví dụ, nhận thứ Sáu có thể được dời sang thứ Hai. Lịch mới phải được sinh viên chấp nhận rõ ràng.

Từ chối, hủy, hết hạn hoặc mất điều kiện sẽ nhả giữ chỗ rồi xét người tiếp theo. Bộ cần kiểm tra không được mời. Kiểm tra lại hạn ngay sau khi đợi khóa và trước khi ghi nhận ACCEPT; gửi yêu cầu trước hạn nhưng chỉ xử lý được sau hạn vẫn bị từ chối.

## Gia hạn

Sinh viên vào **Lịch sử mượn → Yêu cầu gia hạn**, nhập hạn mới. Xem kết quả tại **Gia hạn**. Quản lý vào **Gia hạn** để duyệt hoặc từ chối có lý do.

Hạn mới chưa có hiệu lực khi đơn còn chờ. Khi duyệt, backend kiểm tra lại lượt còn mở, chưa quá hạn, tài khoản/thiết bị, số lần gia hạn, tổng thời lượng và xung đột với lịch CONFIRMED hoặc HELD của lời mời. Loan, request và reservation được cập nhật trong cùng giao dịch; nhắc hạn dùng hạn mới.

Tổng thời lượng khi gia hạn tính từ **giờ xác nhận giao thực tế** (`checked_out_at`). Số lần gia hạn và chính sách áp dụng được lưu lại. Chính sách duyệt ban đầu vẫn còn trong hồ sơ; chính sách dùng khi xét gia hạn được lưu riêng trong bản ghi gia hạn.

## Chính sách có thể cấu hình

Quản lý vào **Chính sách**; sinh viên có màn hình xem chính sách hiện hành.

| Trường | Mặc định | Giới hạn |
|---|---|---|
| Số món giữ/mượn đồng thời | 2 | 1–20 |
| Thời lượng tối đa | 72 giờ | 1–720 giờ |
| Số lần gia hạn tối đa | 1 | 0–10; 0 tắt gia hạn |
| Chặn khi có lượt quá hạn | Có | Có/không |
| Địa điểm nhận đồ | Cấu hình API hoặc Quầy kho CLB | 1–200 ký tự |

Giờ quầy vẫn 09:00–18:00 thứ Hai–thứ Sáu. Policy có version; quyết định mới dùng cấu hình hiện hành và ghi snapshot. Việc đổi cấu hình không tự dời hạn trả của lượt cũ. Lời mời còn hiệu lực cũng tính vào sức chứa tài khoản để không mời/duyệt vượt hạn mức.

## QR giao nhận

- Trong **Quản lý kho**, mở đơn vị rồi bấm **Hiển thị / tải QR** để tải PNG và in.
- Trong **Quét QR**, dùng camera hoặc nhập `A01`/`CAMPUSSHARE:A01`.
- Kết quả là các đơn đã duyệt và lượt đang mượn của đúng đơn vị. Chọn hồ sơ để mở form checklist giao/trả đang dùng.
- QR chỉ chứa mã công khai; lookup không tự giao/trả. URL hoặc nội dung ngoài định dạng bị từ chối. Quyền quản lý và CSRF vẫn áp dụng cho xác nhận.
- Camera cần HTTPS hoặc localhost, quyền camera và thiết bị hỗ trợ. Có thể tắt camera hoặc dùng nhập mã; chuyển màn hình giải phóng stream/decoder.

## API bổ sung

| API | Quyền và nội dung |
|---|---|
| `GET /policy`, `PATCH /admin/policy` | Xem cấu hình; quản lý cập nhật |
| `POST /waitlist`, `GET /waitlist/me`, `POST /waitlist/:id/cancel` | Đăng ký/xem/hủy hàng chờ của mình |
| `GET /admin/waitlist` | Quản lý theo dõi |
| `POST /waitlist/offers/:id/respond` | Chủ lời mời phản hồi ACCEPT/DECLINE |
| `POST /loans/:id/renewals`, `GET /renewals/me` | Sinh viên gửi và xem gia hạn của mình |
| `GET /admin/renewals`, `POST /admin/renewals/:id/approve`, `/reject` | Quản lý quyết định gia hạn |
| `GET /admin/qr/:code` | Quản lý tìm hồ sơ theo mã, không tự ghi giao/trả |

Các endpoint dùng cả ba namespace API hiện có. Mutation yêu cầu phiên, vai trò tương ứng và CSRF.

## Truy vết và kết quả kiểm tra

| AC | Kiểm thử / bằng chứng |
|---|---|
| FIX-01 | `recovery.test.js`: bộ thay thế hết giữ chỗ; phối hợp khóa trước khi đổi nhiều bộ. Regression đã chạy đỏ rồi xanh |
| WL-01/02/04 | `waitlist.test.js`: FIFO theo lịch phù hợp, hai worker đồng thời, hết hạn/chuyển lượt, thứ Sáu→thứ Hai, đồ cần kiểm tra, tài khoản không hoạt động, hạn mức |
| WL-03 | `upgrades-integration.test.js`: hủy đơn kích hoạt lời mời, thông báo hiển thị, ACCEPT dùng cùng hold, duyệt/đổi bộ vẫn 60 phút; ACCEPT chờ khóa qua hạn bị chặn |
| POL-01/02 | `policy-renewals.test.js`, `upgrades-integration.test.js`: vai trò/CSRF, phạm vi giá trị/version, thời lượng mới, hạn mức, snapshot cũ không đổi |
| REN-01 | `policy-renewals.test.js`: cập nhật nguyên tử, lịch HELD/CONFIRMED, quyền, chính sách thay đổi, lượt đã trả/quá hạn, cạnh tranh hai quyết định, tính từ giờ giao thực tế |
| QR-01/SEC-01 | `qr.test.js`: quyền quản lý, mã sai/không tồn tại, lookup không tạo loan; API test phân quyền/CSRF ở các nhóm trên |

Kết quả cuối: **40/40 test backend đạt**, không skip. Lint frontend/admin/shared và lint bổ sung backend đạt. Hai build production đạt. `npm audit` báo 0 vulnerability tại thời điểm kiểm tra.

Đã walkthrough qua giao diện trên dữ liệu tạm: đổi chính sách → A đặt/được duyệt → B đăng ký chờ → A hủy → B nhận lời mời → quản lý duyệt → tra QR/mở checklist/giao → B xin gia hạn → quản lý duyệt → B thấy hạn mới → quản lý trả qua QR. Tạo PNG QR và giải mã lại bằng thư viện browser cho kết quả đúng `CAMPUSSHARE:A01`. URL giả bị chặn; mô phỏng từ chối quyền camera vẫn cho nhập mã. Kiểm tra ở chiều rộng 390px không có cuộn ngang tại màn hình QR/hàng chờ.

Chưa kiểm chứng quét bằng camera vật lý trên điện thoại, tải lớn trên production hoặc rollback triển khai. Camera thực trong môi trường tự động không hoàn tất bước cấp quyền; kiểm thử fallback dùng mô phỏng `NotAllowedError`. Chưa áp dụng migration vào database phát triển/production của người dùng; chỉ chạy trên database/schema tạm.


## Hợp nhất tuần 7–8

Ngày 11/12/2026: giữ quy trình tuần 5–6 ở trên và bổ sung kiểm tra tài nguyên thành phần của bộ trong đặt mượn, QR và gia hạn. Kết quả 40/40 là mốc ngày 10/12; kết quả mới nằm trong [biên bản tích hợp](PR_REVIEW_INTEGRATION_2026-12-11.md).
