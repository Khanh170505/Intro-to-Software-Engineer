# CampusShare

CampusShare quản lý việc mượn và trả đồ dùng sinh viên. Project gồm ba ứng dụng npm workspace. Hai giao diện React + Vite có bản build riêng và gọi chung Express 5 cùng PostgreSQL. [Pipeline](docs/CampusShare-pipeline.md) · [Bàn giao tuần 1](docs/tuan-1/README.md) · [Bàn giao tuần 5–8](docs/tuan-5-8/README.md)

Bản nâng cấp tuần 5–6 đã có hàng chờ, lời mời và chuyển lượt, QR giao nhận, yêu cầu gia hạn và chính sách cấu hình. Xem [hướng dẫn và bằng chứng kiểm tra](docs/upgrades-week5-6.md). Sau khi cập nhật mã, chạy `npm ci` và `npm run db:migrate` với PostgreSQL của môi trường tương ứng trước khi khởi động ứng dụng.

Bản sửa ngày 11/12/2026 xử lý sáu lỗi trong đợt kiểm thử, bổ sung đọc/chưa đọc thông báo, phân trang, nhật ký thao tác và hàng đợi gửi lại thông báo. Xem [phạm vi, kết quả kiểm thử và hướng dẫn migration 008](docs/CORRECTNESS_CONTRACT_2026-12-11.md).

## Ba ứng dụng

| Thư mục | Chức năng | Lệnh từ thư mục gốc | Địa chỉ local |
|---|---|---|---|
| `frontend/` | Cổng sinh viên | `npm run dev:frontend` | `http://localhost:5173` |
| `admin/` | Cổng quản lý kho | `npm run dev:admin` | `http://localhost:5174` |
| `backend/` | API Express và PostgreSQL | `npm run dev:backend` | `http://127.0.0.1:3000/api/v1/health` |

Mỗi giao diện có bản build và cookie phiên riêng. Bạn có thể dùng tài khoản sinh viên và quản lý trong cùng một trình duyệt.

| Thư mục | Nội dung |
|---|---|
| `shared/` | Giao diện dùng chung trong `ui/`, API và tiện ích trong `lib/`, CSS trong `styles/` và cấu hình Vite trong `config/` |
| `backend/src/` | Phiên đăng nhập trong `auth/`, đặt mượn trong `borrowing/`, giao trả trong `loans/`, kết nối và lệnh database trong `db/` |
| `docs/` | Pipeline, proposal và tài liệu tuần 1 |

## Chạy phát triển

Dùng Node.js 22.12 trở lên và PostgreSQL. Từ thư mục gốc, chạy `npm ci`. Tạo database phát triển và database kiểm thử. Sao chép `backend/.env.example` thành `backend/.env` nếu chưa có, rồi điền `DATABASE_URL`, `TEST_DATABASE_URL` và mật khẩu demo riêng tối thiểu 12 ký tự.

```sh
npm run db:migrate
npm run db:seed
npm run db:seed:demo   # tùy chọn: dữ liệu demo tuần 5–8 và sinh viên C
```

Chạy từng lệnh trong bảng ở một terminal riêng. Vite chuyển tiếp `/student-api/v1/*` và `/admin-api/v1/*` từ từng cổng tương ứng sang Express. Nếu đổi cổng Express, đặt `VITE_API_TARGET` trong file `.env.local` của từng ứng dụng React, ví dụ `VITE_API_TARGET=http://127.0.0.1:3001`.

| Tài khoản demo | Mật khẩu |
|---|---|
| `quanly@campusshare.test` | Giá trị `DEMO_MANAGER_PASSWORD` đã dùng lúc seed |
| `sinhvien.a@campusshare.test`, `sinhvien.b@campusshare.test` | Giá trị `DEMO_STUDENT_PASSWORD` đã dùng lúc seed |

Sinh viên có thể tìm `A01`, xem phụ kiện và kiểm tra lịch theo giờ Việt Nam. Quản lý có thể quản lý kho và duyệt yêu cầu mượn. `npm run db:seed` nạp tài khoản mẫu và bộ Arduino `A01` từ seed của backend vào database dùng thử.

### Thử yêu cầu mượn

1. Đăng nhập bằng tài khoản sinh viên, mở **Bộ Arduino** và chọn giờ nhận, giờ trả trong tương lai. Quầy mở 09:00–18:00 từ thứ Hai đến thứ Sáu. Thời lượng mặc định tối đa 72 giờ; quản lý có thể đổi tại **Chính sách**.
2. Bấm **Kiểm tra lịch**, sau đó bấm **Gửi yêu cầu A01** nếu còn lịch. Mục **Đơn của tôi** hiển thị trạng thái **Chờ duyệt**.
3. Đăng nhập bằng tài khoản quản lý ở cổng `5174`, mở **Duyệt yêu cầu** và duyệt hoặc từ chối. Khi duyệt, hệ thống giữ lịch và gửi thông báo có địa điểm, giờ nhận và hạn trả. Đặt `PICKUP_LOCATION` trong `backend/.env` để điền tên phòng hoặc quầy thực tế.
4. Quay về cổng sinh viên `5173` để xem kết quả. Hủy một đơn đã duyệt sẽ giải phóng lịch. Lịch giữ của đơn chưa nhận được giải phóng khi có yêu cầu tra cứu hoặc xử lý tiếp theo sau hạn đến lấy.

Migration tuần 3 sử dụng extension PostgreSQL `btree_gist` để chặn giữ hai lịch trùng nhau cho cùng đơn vị. Nếu tài khoản chạy migration trên staging thiếu quyền, người quản trị PostgreSQL cần cài extension trong database đó trước.

### Thử giao và trả thiết bị

1. Dùng tài khoản sinh viên gửi đơn `A01`, rồi dùng tài khoản quản lý duyệt. Trong khung nhận đã duyệt, mở **Duyệt yêu cầu → Mở biên bản giao**, kiểm tra thiết bị và số lượng, rồi bấm **Xác nhận giao**. Nếu đã qua khung nhận, quản lý có thể lập đơn mới tại quầy khi thiết bị và lịch vẫn phù hợp.
2. Mở **Lượt mượn → Mở biên bản trả** để đối chiếu với checklist đã lưu lúc giao. Khi thiếu phụ kiện hoặc hư hỏng, đính kèm ảnh. Nếu mất cả bộ, chọn **Mất cả bộ** và ghi mô tả.
3. Sinh viên mở **Lịch sử mượn** để xem giờ giao, hạn trả, biên bản và khoản phạt. Quản lý xem số lượt đang mượn, sắp đến hạn, quá hạn và đã trả trong **Lượt mượn**.
4. Phí trả muộn áp dụng sau 30 phút miễn phạt. Khi có mất đồ, quản lý ghi giá thay thế và căn cứ. Dùng **Xác nhận đã thu** sau khi đã nhận tiền thực tế tại quầy.

Migration `003_loans.sql` tạo dữ liệu lượt mượn, biên bản, ảnh và khoản phạt. Ảnh giao nhận được lưu trong bảng riêng của PostgreSQL và truy cập qua API kiểm tra quyền. Mỗi ảnh JPEG, PNG tĩnh hoặc WebP tối đa 5 MiB, tối đa ba ảnh một biên bản; máy chủ giải mã đầy đủ và giới hạn 16 triệu điểm ảnh sau giải nén (cộng các khung hình WebP). API chạy tác vụ nhắc hạn, thông báo quá hạn, gửi lại thông báo lỗi và dọn ảnh tạm mỗi phút khi máy chủ hoạt động. Sinh viên đọc và đánh dấu thông báo trong **Đơn của tôi**.

### Tính năng sau MVP

Danh sách chờ, gia hạn, quy định mượn cấu hình được, quét QR, báo hỏng và sửa chữa, mượn theo bộ, gợi ý theo nhu cầu và thống kê nâng cao đã được triển khai. Xem [bàn giao tuần 5–8](docs/tuan-5-8/README.md) để biết quy tắc, API và kịch bản nghiệm thu.

Giao diện hai cổng có chế độ sáng và tối (theo hệ điều hành hoặc nút chuyển), thanh điều hướng bên trái trên máy tính và thanh tab trên điện thoại. Cảnh 3D ở trang đăng nhập và Tổng quan được dựng bằng three.js, chỉ tải khi hiển thị, tạm dừng khi khuất và vẽ tĩnh khi người dùng bật giảm chuyển động.

## Kiểm thử và CI

```sh
npm run lint
npm run build
npm test
```

Kiểm thử API dùng schema riêng trong database `TEST_DATABASE_URL`. Bộ kiểm thử bao gồm migration và seed lặp, xác thực phiên, phân quyền, cập nhật kho, lịch giáp ranh và hai lượt duyệt trùng chạy đồng thời. `backend/test/upgrades.test.js` kiểm thử báo hỏng, gợi ý và thống kê; `waitlist.test.js` và `upgrades-integration.test.js` kiểm thử hàng chờ. Các test bộ thiết bị và chuyển dữ liệu cũ được liệt kê trong [biên bản tích hợp](docs/PR_REVIEW_INTEGRATION_2026-12-11.md). [Workflow CI](.github/workflows/ci.yml) dựng PostgreSQL riêng trên GitHub Actions.

## Build và triển khai

Chạy `npm run build:frontend` hoặc `npm run build:admin` để tạo bản build độc lập. `npm run build` tạo cả `frontend/dist/` và `admin/dist/`.

1. Chạy backend bằng `npm start` sau khi áp dụng migration. Backend phục vụ API và health check `/api/v1/health`.
2. Phục vụ `frontend/dist/` và `admin/dist/` trên hostname HTTPS riêng. Đặt reverse proxy cùng origin với từng giao diện để chuyển tiếp nguyên đường dẫn `/student-api/v1/*` hoặc `/admin-api/v1/*` đến backend. Giữ header `Host` và `Origin` từ yêu cầu gốc.
3. Trên backend, đặt `NODE_ENV=production`, `COOKIE_SECURE=true`, `DATABASE_URL` của môi trường đó và các origin HTTPS qua `STUDENT_APP_ORIGIN`, `ADMIN_APP_ORIGIN`. Nếu dùng API trực tiếp `/api/v1`, cấu hình origin của nó qua `APP_ORIGIN`. Đặt `TRUST_PROXY_HOPS` theo số hop thực tế khi chạy sau reverse proxy.

Chỉ seed tài khoản demo trên staging dành riêng cho kiểm thử. Đặt `CAMPUSSHARE_ALLOW_DEMO_SEED=true` cho lệnh seed và dùng mật khẩu staging riêng.

### Staging local

Cluster trong `.local/postgres/` có database development, test và staging, chạy trên cổng 55432. Sau khi khởi động lại máy, dùng lệnh sau để khởi động cluster local.

```sh
pg_ctl -D .local/postgres -l .local/postgres.log -o '-h 127.0.0.1 -p 55432' -w start
```

Dùng cấu hình staging riêng để chạy backend trên cổng 3100. Chạy hai lệnh preview ở hai terminal khác.

```sh
npm run build
node --env-file=.local/staging.env backend/src/db/migrate.js
node --env-file=.local/staging.env backend/src/server.js
```

```sh
VITE_API_TARGET=http://127.0.0.1:3100 npm run preview --workspace frontend
```

```sh
VITE_API_TARGET=http://127.0.0.1:3100 npm run preview --workspace admin
```

Mở `http://localhost:4173` cho sinh viên và `http://localhost:4174` cho quản lý. Tài khoản staging dùng mật khẩu đã seed từ `.local/staging.env`.
