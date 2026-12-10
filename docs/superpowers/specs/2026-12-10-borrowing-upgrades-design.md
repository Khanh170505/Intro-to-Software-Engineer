# CampusShare: xử lý ngoại lệ, hàng chờ, QR, gia hạn và chính sách

## Phạm vi được yêu cầu

Sửa lỗi cạnh biên đến nhận muộn/đổi bộ đã tái hiện trong audit, sau đó triển khai đầy đủ hai nhóm tính năng tuần 5–6 theo proposal và pipeline hiện có. Giữ Express/PostgreSQL, hai cổng React và thông báo trong ứng dụng. Không triển khai các nhóm tuần 7–8 hoặc tự push/commit.

## Phương án

Mở rộng các module và giao dịch hiện có, thêm migration và module theo miền. Phương án dịch vụ riêng/hàng đợi ngoài tăng vận hành không cần thiết cho một kho; phương án chỉ mô phỏng trên giao diện không bảo vệ lịch. Chọn mở rộng ứng dụng hiện tại. Đây là lựa chọn kỹ thuật của người triển khai trong phạm vi người dùng đã yêu cầu.

## Yêu cầu và tiêu chí chấp nhận

- FIX-01: Trước khi đổi bộ, hết hạn các giữ chỗ không còn hiệu lực. A01 hỏng, A02 có đơn chưa nhận hết hạn phải đổi sang A02 thay vì hủy nhầm. Lập lại đơn trễ phải nguyên tử, liên kết đơn cũ và áp dụng chính sách hiện hành.
- WL-01: Sinh viên đăng ký theo mẫu đồ và khoảng giờ hợp lệ khi không có bộ phù hợp; cấm trùng mục đang chờ, quyền chỉ trên mục của mình. Sắp theo created_at rồi id trong nhóm còn lịch phù hợp.
- WL-02: Khi có bộ phù hợp, tạo lời mời và HELD reservation cùng giao dịch. replyBy = offeredPickupAt - 24 giờ thực; chỉ ACCEPT khi now < replyBy. Lịch gốc đã qua mốc phản hồi được dời tối đa một ngày quầy mở, giữ thời lượng, ngày nhận/trả phải mở quầy. Nếu vẫn không còn thời gian phản hồi thì hết cơ hội cho mục đó.
- WL-03: ACCEPT tạo PENDING request gắn cùng HELD reservation đến giờ nhận; quản lý duyệt chuyển cùng reservation sang CONFIRMED, khung nhận tối đa 60 phút (cắt tại đóng quầy/hạn trả). DECLINE, hủy, hết hạn, từ chối, thiết bị hỏng hoặc không đủ điều kiện thì nhả giữ chỗ và xét tiếp. Không hai người cùng giữ một bộ/khoảng giờ, tác vụ chạy lặp không lặp lời mời.
- WL-04: Không mời khi bộ cần kiểm tra, đang quá hạn/chưa về trong khoảng yêu cầu hoặc sinh viên không đủ điều kiện. Khởi động lại backend vẫn phục hồi từ database. Kiểm tra sau trả/hủy/hết giữ chỗ/xác nhận READY và định kỳ mỗi phút. Hai portal có màn hình quản lý/xem hàng chờ, chấp nhận/từ chối/hủy và hạn phản hồi.
- POL-01: GET /policy cho tài khoản đã đăng nhập; PATCH /admin/policy cho quản lý. Các trường maxActiveLoans (1–20, mặc định 2), maxLoanHours (1–720, mặc định 72), maxRenewals (0–10, mặc định 1), blockOverdue (boolean, mặc định true), pickupLocation (1–200 ký tự). Version tăng mỗi thay đổi. Giờ quầy giữ 09–18 thứ Hai–thứ Sáu.
- POL-02: Mọi quyết định mới dùng chính sách hiện hành. Lưu policy_snapshot khi duyệt/lập đơn tại quầy; thay đổi settings không sửa lại snapshot hoặc hạn trả của hồ sơ cũ. Giới hạn database 72 giờ cũ được chuyển sang kiểm tra cấu hình ở nghiệp vụ, vẫn ràng buộc due > pickup.
- REN-01: Sinh viên tạo một yêu cầu gia hạn PENDING cho lượt của mình đang mở, chưa quá hạn; dueAt mới phải lớn hơn due hiện tại và hợp lệ giờ quầy. Chặn vượt maxRenewals/maxLoanHours (tổng thời lượng từ lúc nhận), lịch giữ kế tiếp và lời mời hàng chờ. Quản lý duyệt hoặc từ chối có lý do; duyệt kiểm tra lại mọi điều kiện, khóa hồ sơ/đơn vị, cập nhật loan, request và reservation trong cùng giao dịch. Lưu người quyết định, policy snapshot và thông báo; nhắc hạn dùng hạn mới. Yêu cầu lặp/ngoài quyền bị chặn.
- QR-01: Mỗi đơn vị có QR mang mã công khai, không chứa credential. Quản lý quét camera hoặc nhập/dán mã để tìm hồ sơ APPROVED hoặc lượt mở; cho chọn đúng đơn khi nhiều đơn. Quét không tự giao/trả; vẫn mở form checklist và xác nhận như hiện tại. Hỗ trợ camera trên HTTPS/localhost, tắt camera khi đóng hoặc đổi màn hình; có fallback nhập mã và tải ảnh QR để in.
- SEC-01: Mọi mutation có phiên/vai trò/CSRF; sinh viên không đọc hoặc sửa hàng chờ/gia hạn người khác. Không thực thi URL từ QR. SQL có tham số; migration chạy lặp; kiểm thử dùng schema độc lập.

## Hợp đồng API giao diện

- GET /policy → policy object; PATCH /admin/policy → policy object.
- POST /waitlist {itemModelId,pickupAt,dueAt}; GET /waitlist/me và /admin/waitlist → {items}; POST /waitlist/:id/cancel.
- Entry gồm id,itemModelId,itemName,pickupAt,dueAt,status và offer hiện tại {id,unitCode,pickupAt,dueAt,replyBy,status}; POST /waitlist/offers/:id/respond {decision:'ACCEPT'|'DECLINE'} → entry, requestId nếu nhận.
- POST /loans/:id/renewals {dueAt}; GET /renewals/me và /admin/renewals → {items}; POST /admin/renewals/:id/approve hoặc /reject {reason}. Row gồm id,loanId,itemName,unitCode,studentName,currentDueAt,dueAt,status,reason.
- GET /admin/qr/:code → {unit:{id,code,itemName},requests:[...],loans:[...]}; phía client tạo QR dạng CAMPUSSHARE:<code> và chỉ gửi mã đã trích hợp lệ.

## Kiểm chứng

Test-first trên PostgreSQL thật cho FIX/WL/POL/REN/SEC. Build/lint hai portal; walkthrough cả hàng chờ, cấu hình, gia hạn, QR nhập mã và luồng giao–trả hiện có. QR camera cần quyền thiết bị thật, phải báo rõ phần nào đã kiểm tra/phần nào phụ thuộc camera người dùng. Bổ sung bảng truy vết AC → test và kết quả sau triển khai.
