# Pipeline triển khai website CampusShare

CampusShare quản lý kho đồ dùng chung của một CLB hoặc khoa, với một điểm giao nhận và hai vai trò là sinh viên và quản lý kho. Sinh viên tìm, đặt mượn và theo dõi hạn trả. Quản lý duyệt lịch, giao nhận tại quầy và theo dõi tình trạng thiết bị. Phạm vi thử nghiệm là một CLB, mượn miễn phí theo ghi chú slide 4.

**Mốc MVP** hoàn thành quy trình mượn–trả có phân quyền, lịch đặt, ảnh, checklist phụ kiện, nhắc hạn, lịch sử và báo cáo cơ bản. **Mốc demo** bổ sung danh sách chờ để thực hiện tình huống Arduino trong proposal. Các nâng cấp còn lại được xếp theo phụ thuộc ở phần lộ trình.

## 1. Khảo sát và chốt nghiệp vụ

[Bộ bàn giao tuần 1](tuan-1/README.md) lưu phiếu khảo sát, ERD, hợp đồng API và backlog tuần 2.

| Việc cần làm | Đầu ra để bắt đầu xây dựng |
|---|---|
| Đi qua một ca mượn–trả với quản lý và sinh viên | Luồng tại quầy, thông tin cần lưu, trường hợp thiếu phụ kiện, hỏng hoặc trả muộn |
| Chốt cách tổ chức kho | Mỗi mẫu đồ có thể có nhiều đơn vị vật lý, mỗi đơn vị có mã riêng như `A01`. Chốt danh mục, phụ kiện, hướng dẫn sử dụng và dữ liệu mẫu |
| Chốt lịch và quy định | Giờ giao nhận, hạn đến lấy, số món tối đa, thời hạn mượn, quyền xử lý khi quá hạn, quy tắc gia hạn và thời gian phản hồi danh sách chờ |
| Dựng prototype Figma | Sinh viên đi từ tra cứu đến gửi yêu cầu. Quản lý đi từ duyệt đến xác nhận trả và xử lý sự cố |
| Chốt hợp đồng kỹ thuật | Sơ đồ dữ liệu, danh sách API, trạng thái, quy tắc tính lịch, tiêu chí nghiệm thu và dữ liệu demo thống nhất giữa frontend và backend |

**Quy tắc sau khảo sát** dùng múi giờ Việt Nam. Sinh viên xem lịch hôm nay và có thể đổi ngày. Admin gửi thông báo duyệt vào tài khoản người mượn. Hạn phản hồi danh sách chờ là 24 giờ trước giờ nhận. Quầy mở 09:00–18:00 từ thứ Hai đến thứ Sáu. Tối đa hai món đã duyệt hoặc đang mượn mỗi sinh viên, 72 giờ mỗi lượt. [Phiếu khảo sát](tuan-1/khao-sat.md) ghi chính sách đã duyệt.

## 2. Luồng mượn và trả

| Bước | Sinh viên hoặc quản lý thực hiện | Hệ thống xử lý |
|---|---|---|
| 1. Tra cứu | Sinh viên tìm theo tên, loại, tình trạng và khoảng mượn | Hiển thị các đơn vị có thể đặt trong khoảng đó, chi tiết, phụ kiện và hướng dẫn ngắn nếu có |
| 2. Gửi yêu cầu | Sinh viên chọn đơn vị đồ và giờ nhận, giờ trả | Kiểm tra đầu vào và quy định, tạo yêu cầu `PENDING`. Màn hình xác nhận hiển thị đang chờ duyệt |
| 3. Duyệt hoặc từ chối | Quản lý đọc thông tin và quyết định | Khi duyệt, kiểm tra lại kho, lịch và giới hạn rồi ghi giữ lịch. Khi từ chối, lưu lý do. Gửi thông báo trong web cho sinh viên |
| 4. Giao tại quầy | Quản lý mở hồ sơ, ghi tình trạng, ảnh và số lượng phụ kiện thực giao | Kiểm tra đúng hồ sơ đã duyệt và đồ đã thực sự về kho. Lưu mốc giao, người xác nhận, checklist và hạn trả. Chuyển sang `CHECKED_OUT` |
| 5. Theo dõi | Sinh viên xem các lượt của mình. Quản lý xem lượt sắp đến hạn và quá hạn | Tính quá hạn từ lượt còn mở và thời điểm hiện tại. Tác vụ nền gửi nhắc hạn và thông báo quá hạn trong web |
| 6. Trả tại quầy | Quản lý đối chiếu với dữ liệu lúc giao và ghi nhận tình trạng, ảnh, thiếu hoặc hỏng | Đóng lượt, lưu giờ trả thực tế, giải phóng lịch. Khi phát hiện thiếu hoặc hỏng, cập nhật đồ sang cần kiểm tra trong cùng giao dịch |
| 7. Xử lý sau trả | Quản lý xác nhận đồ sẵn sàng hoặc theo dõi sửa chữa | Nếu đồ sẵn sàng, xét danh sách chờ. Nếu đồ cần kiểm tra, loại khỏi lịch đặt mới và đưa các lịch đã duyệt bị ảnh hưởng vào hàng xử lý của quản lý |

`PENDING → APPROVED → CHECKED_OUT → RETURNED` là luồng chính. Quản lý có thể chuyển `PENDING → REJECTED`. Sinh viên được hủy yêu cầu của mình ở `PENDING` hoặc `APPROVED` trước khi nhận. Yêu cầu đã duyệt hết giờ lấy chuyển `EXPIRED` sau khung nhận 30 phút cho đơn thường hoặc 60 phút cho lời mời, trong giờ quầy và trước hạn trả. Hủy hoặc hết hạn vì đến muộn sẽ giải phóng lịch. Nếu người mượn đến muộn mà đồ còn ở kho và lịch mới khả dụng, admin hủy đơn cũ và lập đơn mới từ giờ thực tế, lưu liên kết hai đơn. Nếu đồ chưa về hoặc bị hỏng, admin đổi thiết bị tương đương khi có hoặc hủy lịch bị ảnh hưởng và gửi thông báo vào tài khoản người mượn. Khi còn lượt quá hạn, sinh viên tạm dừng tạo và duyệt đơn mới. Trả muộn được miễn phí 30 phút đầu, sau đó tính 5.000 đồng mỗi 24 giờ hoặc phần lẻ, tối đa 30.000 đồng. Khi mất đồ, admin ghi giá thay thế có căn cứ và xác nhận đã thu tại quầy khi nhận tiền.

Ở dữ liệu kho, trạng thái bảo trì gồm `READY`, `NEEDS_INSPECTION`, `IN_REPAIR` và `ARCHIVED`. Tình trạng vật lý như tốt, trầy hoặc thiếu phụ kiện được ghi riêng. Đồ đang được mượn đến hạn trong tương lai vẫn có thể nhận lịch sau hạn trả dự kiến. Đồ quá hạn chưa về được loại khỏi kết quả đặt mới, hiện cảnh báo trên các lịch liên quan và chặn xác nhận giao cho lượt kế tiếp cho đến khi đồ về.

## 3. Danh sách chờ cho bản demo

1. Khi cả mẫu đồ hết đơn vị phù hợp, sinh viên chọn **Đăng ký chờ** và nhập khoảng mượn. Mỗi sinh viên có tối đa một mục chờ đang hoạt động cho cùng mẫu và cùng khoảng.
2. Sau khi đồ được trả và xác nhận sẵn sàng, hủy lịch, lời mời hết hạn hoặc đồ hoàn tất sửa chữa, hệ thống xét lại các mục chờ. Chọn người đăng ký sớm nhất trong nhóm có khoảng mượn còn hiệu lực và phù hợp với đơn vị vừa trống. Mục chờ chưa phù hợp giữ nguyên vị trí.
3. Hệ thống giữ lịch tạm cho đơn vị được chọn và gửi lời mời trong web. Hạn phản hồi là 24 giờ trước giờ nhận được mời. Nếu lịch gốc đã qua mốc phản hồi, gửi phương án nhận muộn hơn tối đa một ngày quầy mở khi có khoảng phù hợp và giữ nguyên thời lượng. Sinh viên xác nhận lịch đề xuất và có khung đến lấy dài hơn.
4. Khi sinh viên chấp nhận lời mời đúng hạn, hệ thống tạo yêu cầu `PENDING` gắn với lượt giữ chỗ. Lượt giữ sau khi chấp nhận kéo dài đến giờ nhận đã đề xuất. Quản lý duyệt trước giờ nhận để chuyển giữ tạm thành lịch chính thức. Yêu cầu từ lời mời hết hạn cùng lượt giữ, trừ khi quản lý đã duyệt.
5. Khi lời mời bị từ chối, bị hủy, hết hạn hoặc mất hiệu lực vì đồ hỏng, hệ thống thu hồi giữ chỗ và đánh giá lại danh sách. Tác vụ nền xử lý các mốc hết hạn. Mỗi lời mời và lần chuyển lượt có khóa chống xử lý lặp.

**Nghiệm thu demo** dùng bộ Arduino A01. Sinh viên A mượn từ thứ Hai đến thứ Tư lúc 17:00. B cần nhận thứ Tư lúc 16:00 nên đăng ký chờ. A trả sớm thứ Ba lúc 15:00. Nếu A01 sẵn sàng, B nhận thông báo và phản hồi trước thứ Ba lúc 16:00. Thử thêm ca trả thiếu cáp, có hoặc hết đồ thay thế, lập đơn tại quầy khi đến muộn và ghi phạt trả muộn. Xem [kịch bản nghiệm thu](tuan-1/nghiem-thu.md).

## 4. Kiến trúc và dữ liệu

Giữ stack dự kiến ở slide 9. **React + Vite** phục vụ giao diện sinh viên và quản lý. **Node.js + Express** xử lý API và kiểm tra nghiệp vụ. **PostgreSQL** lưu dữ liệu nghiệp vụ, lịch và ảnh riêng tư của MVP. Tác vụ nền xử lý thông báo và hết hạn. Nhóm dùng GitHub cho mã nguồn, Figma cho thiết kế và Postman cho kiểm tra API. Cổng sinh viên và cổng quản lý có bản build riêng và dùng chung API. Mỗi cổng chuyển tiếp API qua origin của mình và có cookie phiên riêng.

| Nhóm | Bảng hoặc dữ liệu | Mục đích |
|---|---|---|
| Tài khoản | `users`, `sessions` | Vai trò, trạng thái tài khoản, phiên đăng nhập |
| Kho | `categories`, `item_models`, `inventory_units`, `unit_accessories` | Danh mục, mẫu đồ, từng đơn vị vật lý, tình trạng, mã quản lý và danh sách phụ kiện mặc định |
| Mượn | `borrow_requests`, `reservations`, `loans` | Đơn và lý do xử lý, lịch giữ tạm hoặc đã duyệt, mốc giao, hạn trả và mốc trả thực tế. Một yêu cầu có tối đa một lượt mượn |
| Giao nhận | `inspections`, `inspection_lines`, `inspection_photos` | Hai lần kiểm tra theo lượt mượn. Lưu bản chụp tên, số lượng và trạng thái phụ kiện để dữ liệu cũ vẫn đúng khi danh mục thay đổi |
| Khoản phạt | `penalties` | Số tiền, vi phạm, lý do và quản lý ghi khoản phạt khi trả muộn hoặc mất đồ |
| Theo dõi | `notifications`, `audit_events`, `outbox_events` | Hộp thông báo, người thay đổi trạng thái, sự kiện chờ xử lý có thể thử lại |
| Danh sách chờ | `waitlist_entries`, `waitlist_offers` | Khoảng cần mượn, thứ tự, người được mời, thời hạn và liên kết lịch giữ tạm |
| Nâng cấp | `extension_requests`, `incidents`, `repair_events`, `kit_components`, `lending_policy`, `task_tags` | Gia hạn, sửa chữa, cấu phần bộ, quy định và nhãn gợi ý theo nhiệm vụ |

**Lịch và cập nhật đồng thời**

- API nhận thời điểm có múi giờ. Database lưu `timestamptz`. Lịch dùng khoảng `[bắt đầu, kết thúc)` để hai khoảng nối tiếp nhau hợp lệ. Phiên khảo sát chốt giờ nhận, giờ trả và thời gian đệm tại quầy nếu có.
- PostgreSQL áp dụng ràng buộc loại trừ chồng lấn theo mã đơn vị đồ và khoảng thời gian trên các bản ghi giữ tạm hoặc đã duyệt còn hiệu lực. Đơn đang chờ duyệt thông thường chưa giữ chỗ. Lỗi chồng lịch trả `409 Conflict` để frontend tải lại lịch.
- Duyệt, giao, trả, gia hạn và cấp lời mời thực hiện trong giao dịch. Khóa bản ghi đơn vị trước khi kiểm tra lại lịch và cập nhật. Với bộ có nhiều đơn vị, khóa theo thứ tự mã cố định và đặt toàn bộ trong cùng giao dịch. Bảo đảm mỗi đơn vị có tối đa một lượt đã giao mà vẫn chưa trả.
- Khi áp dụng giới hạn theo sinh viên, các thao tác làm thay đổi số món được giữ hoặc đang mượn khóa bản ghi sinh viên trước bản ghi đơn vị và đếm lại sau khi lấy khóa. Hai lượt duyệt cùng lúc cho hai món khác nhau vẫn phải tuân thủ giới hạn.
- Đóng lượt và giải phóng lịch khi trả, giữ lại thời điểm dự kiến và thực tế cho báo cáo. Việc giải phóng giữ chỗ hết hạn chạy dưới cùng quy tắc khóa trước khi cấp lịch mới. Khoảng đặt mới phải bắt đầu trong tương lai.
- Dùng khóa duy nhất theo loại sự kiện và đối tượng để tránh ghi trùng thông báo. Tác vụ nền ghi nhận lần xử lý và thử lại sự kiện lỗi. Yêu cầu giao hoặc trả lặp trả lại kết quả đã ghi hoặc trạng thái xung đột, không sinh thêm lượt.

**Quyền và tệp đính kèm**

- Sinh viên chỉ đọc đơn và ảnh giao nhận thuộc lượt của mình. Quản lý có quyền tác nghiệp và tra cứu hồ sơ trong kho. Express kiểm tra cả vai trò lẫn quyền trên từng bản ghi.
- Dùng phiên đăng nhập qua cookie `HttpOnly` và `Secure` khi triển khai HTTPS, bảo vệ các yêu cầu thay đổi trạng thái trước CSRF và băm mật khẩu. Seed tài khoản riêng cho môi trường kiểm thử.
- Kiểm tra định dạng và dung lượng ảnh. Lưu ảnh trong bảng riêng, liên kết ID vào biên bản và mở qua API kiểm tra quyền. Ghi nhật ký cho các thao tác duyệt, hủy, giao, trả và cập nhật bảo trì.

## 5. Màn hình và API

Dùng tiền tố `/api/v1`. Các API danh sách hỗ trợ lọc và phân trang. Trả lỗi dễ hiển thị, như ngày không hợp lệ, đồ vừa hết lịch và yêu cầu đã được xử lý.

| Màn hình | Hành động chính | API |
|---|---|---|
| Đăng nhập | Vào hệ thống, xem thông tin phiên, đăng xuất | `POST /auth/login`, `GET /auth/me`, `POST /auth/logout` |
| Danh mục và chi tiết | Tìm và lọc, xem lịch và hướng dẫn đồ | `GET /items`, `GET /items/:id`, `GET /items/:id/availability` |
| Đơn và lượt mượn của tôi | Gửi hoặc hủy đơn, xem trạng thái, giờ nhận, hạn trả và biên bản | `POST /requests`, `GET /requests/me`, `POST /requests/:id/cancel`, `GET /loans/me` |
| Bảng điều khiển kho | Xem đơn chờ duyệt, lượt sắp đến hạn, quá hạn, đồ hỏng và lịch bị ảnh hưởng | `GET /admin/dashboard`, `GET /admin/requests`, `GET /admin/loans` |
| Quản lý danh mục | Thêm mẫu, cập nhật đơn vị, phụ kiện và tình trạng | `POST /admin/items`, `POST /admin/items/:id/units`, `PATCH /admin/units/:id` |
| Duyệt đơn và giao nhận | Duyệt hoặc từ chối, ghi ảnh, đối chiếu phụ kiện, xác nhận giao hoặc trả | `POST /admin/requests/:id/approve`, `POST /admin/requests/:id/reject`, `POST /admin/requests/:id/checkout`, `POST /admin/loans/:id/return` |
| Ảnh giao nhận | Tải ảnh dưới quyền quản lý, chỉ mở cho người có quyền xem biên bản | `POST /admin/inspection-photos`, `GET /inspection-photos/:id` |
| Xử lý tại quầy | Lập lại đơn đến muộn, đổi hoặc hủy khi hết đồ, ghi khoản phạt | Xem [hợp đồng kỹ thuật](tuan-1/hop-dong.md) |
| Thông báo và danh sách chờ | Xem nhắc hạn, đăng ký hoặc rời hàng chờ, phản hồi lời mời | `GET /notifications`, `PATCH /notifications/:id`, `POST /waitlist`, `GET /waitlist/me`, `POST /waitlist/:id/cancel`, `POST /waitlist/offers/:id/respond` |
| Báo cáo | Xem số lượt, danh sách quá hạn, lịch sử theo ngày và theo món | `GET /admin/reports/loans`, `GET /admin/reports/overdue` |

Ví dụ, `POST /requests` nhận `unitId`, `pickupAt` và `dueAt`, trả mã đơn và trạng thái `PENDING`. Khi gửi biên bản giao hoặc trả, frontend gửi tình trạng, checklist và các ID ảnh đã tải lên. Trong MVP, ảnh nằm trong bảng riêng của PostgreSQL. Backend kiểm tra quyền với từng ID ảnh, gắn ảnh và lưu biên bản trong cùng giao dịch nghiệp vụ. Tác vụ định kỳ dọn ảnh tải lên đã quá hạn mà chưa gắn với biên bản.

## 6. Lộ trình triển khai

Lịch dưới đây giả định nhóm bốn người trong tám tuần. Phân vai gợi ý gồm frontend, API và dữ liệu, nghiệp vụ kho, kiểm thử và triển khai. Mỗi hạng mục có một người phụ trách và một người review. Thứ tự phụ thuộc là **kho và phân quyền → lịch đặt → giao nhận → nhắc hạn → danh sách chờ → nâng cấp**.

| Tuần | Hạng mục và việc song song | Mốc hoàn thành |
|---|---|---|
| 1 | Khảo sát, wireframe Figma, trạng thái, ERD và hợp đồng API | Duyệt prototype luồng mượn–trả, chốt dữ liệu mẫu và tiêu chí nghiệm thu |
| 2 | Tạo frontend, API, migration, seed và CI. Làm đăng nhập, phân quyền, danh mục và kho | Sinh viên tìm được đồ. Quản lý quản lý kho. API kiểm tra đúng quyền |
| 3 | Làm bộ lọc lịch, gửi và hủy đơn, duyệt hoặc từ chối, khóa lịch ở database | Hai yêu cầu trùng chỉ có một yêu cầu được duyệt, kể cả khi bấm đồng thời |
| 4 | Làm giao, trả, checklist, ảnh, lịch sử, dashboard và nhắc hạn | Hoàn tất MVP trên staging với một lượt mượn thật trong dữ liệu mẫu |
| 5 | Làm danh sách chờ, giữ chỗ, sự kiện xét hàng chờ, chuyển lượt và kiểm thử demo | Hoàn thành tình huống A01, ca trả thiếu phụ kiện và ca lời mời hết hạn |
| 6 | QR, gia hạn và quy định mượn có thể cấu hình | Quét mở đúng hồ sơ. Gia hạn kiểm tra lịch và giới hạn khi duyệt. Quy định hiển thị rõ khi chặn thao tác |
| 7 | Báo hỏng và sửa chữa, mượn theo bộ, gợi ý theo nhiệm vụ | Đồ hỏng được loại khỏi kết quả đặt. Đặt cả bộ kiểm tra đủ thành phần. Gợi ý lọc theo lịch |
| 8 | Báo cáo nâng cao, kiểm thử hồi quy, nghiệm thu và triển khai | Các chỉ số có định nghĩa, bản phát hành có hướng dẫn vận hành, dữ liệu demo và kịch bản trình bày |

**Tiêu chí cho các nâng cấp sau demo**

| Tính năng | Tiêu chí nghiệm thu |
|---|---|
| Gia hạn | Sinh viên gửi hạn mới. Khi quản lý duyệt, kiểm tra lại xung đột, giới hạn gia hạn và thời lượng. Cập nhật cả hạn trả và lịch trong một giao dịch, với hạn mới dùng cho nhắc hạn |
| QR | Mỗi đơn vị có mã riêng. Quản lý quét bằng camera hoặc nhập mã. Mã mở hồ sơ phù hợp, quản lý vẫn thực hiện bước xác nhận giao hoặc trả |
| Báo hỏng và sửa chữa | Người đang mượn gửi mô tả và ảnh. Quản lý ghi lịch sử sửa, xử lý lịch đã duyệt bị ảnh hưởng bằng đổi đồ hoặc hủy có thông báo, sau đó mở đặt lại khi đồ sẵn sàng |
| Mượn theo bộ | Quản lý khai báo từng thành phần. Duyệt giữ lịch toàn bộ thành phần cần theo dõi lịch. Hai biên bản giao và trả đối chiếu từng thành phần |
| Quy định mượn | Quản lý chỉnh số món, số ngày, giới hạn gia hạn và cách xử lý quá hạn. Áp dụng cho quyết định mới và lưu giá trị dùng tại thời điểm duyệt để đối chiếu |
| Gợi ý theo nhu cầu | Quản lý gắn nhãn, ví dụ quay thuyết trình hoặc thực hành IoT. Sinh viên thấy các món phù hợp còn lịch trong khoảng đã chọn |
| Thống kê nâng cao | Đếm lượt đã giao theo món, tỷ lệ đúng hạn bằng lượt trả đúng hạn chia lượt đã trả, yêu cầu không đáp ứng dựa trên lý do hết đồ hoặc xung đột lịch, số sự cố theo thiết bị. Mỗi chỉ số hiển thị phạm vi ngày và cách tính |

## 7. Kiểm thử, phát hành và bàn giao

| Cấp kiểm thử | Điều kiện nghiệm thu |
|---|---|
| Đơn vị | Kiểm tra giờ bắt đầu nhỏ hơn giờ kết thúc, lịch giáp ranh, đúng giờ hạn trả, cách chọn người chờ phù hợp và giới hạn mượn |
| Tích hợp với PostgreSQL | Hai lần duyệt đồng thời chỉ một lần thành công. Gia hạn đụng lịch bị từ chối. Trả thiếu phụ kiện đóng lượt và đưa đồ sang cần kiểm tra. Nhận lời mời hết hạn bị từ chối. Chạy lại tác vụ không lặp thông báo |
| Phân quyền và tệp | Sinh viên không mở được đơn hoặc ảnh của người khác, không xác nhận giao trả. Tệp ngoài định dạng hoặc vượt giới hạn bị từ chối |
| Từ đầu đến cuối | Hai tài khoản sinh viên và một tài khoản quản lý hoàn thành luồng A01, từ tìm đồ tới lịch sử và người chờ nhận thông báo. Quản lý thử ghi nhận đồ hỏng, quét QR và nhập mã trên điện thoại ở phiên bản nâng cấp |
| Nghiệm thu tại quầy | Quản lý dùng dữ liệu thử để xác nhận giao đủ, trả thiếu, quá hạn, lịch bị ảnh hưởng và chuyển lượt. Kiểm tra từng tình huống hiển thị đúng ở cả hai vai trò |

1. **Trong pull request** chạy lint, build frontend và kiểm thử API, migration và lịch trên PostgreSQL kiểm thử. Review theo tiêu chí nghiệm thu của hạng mục.
2. **Trên staging** áp dụng migration, seed dữ liệu giả, chạy tác vụ nền, kiểm tra API và chạy luồng A01 qua giao diện. Chốt bản phát hành sau khi qua kiểm tra phân quyền và ca mượn trùng lịch.
3. **Khi phát hành** cấu hình HTTPS, biến môi trường, PostgreSQL, kho ảnh và tác vụ nền. Sao lưu trước migration, kiểm tra đăng nhập, đặt lịch và thông báo sau triển khai. Chuẩn bị cách quay về bản ứng dụng trước đó và thử phục hồi dữ liệu trên staging.
4. **Bàn giao** repo, hướng dẫn chạy, migration, seed demo, tài liệu API hoặc bộ Postman, kịch bản demo và hướng dẫn hàng ngày cho quản lý. Theo dõi lỗi API, lỗi gửi thông báo và số tác vụ chưa xử lý trong giai đoạn dùng thử.

## Tài liệu đầu vào

- [Proposal CampusShare](proposal.txt) nêu nhu cầu, chức năng cốt lõi, tám nâng cấp và tình huống danh sách chờ khi trả bộ Arduino.
- Slide CampusShare dùng khi lập pipeline. Slide 3–5 mô tả người dùng, phạm vi và MVP, slide 6–8 mô tả nâng cấp và luồng A01, slide 9 nêu stack. Phạm vi thử nghiệm và một số quy tắc vận hành nằm trong ghi chú diễn giả.
