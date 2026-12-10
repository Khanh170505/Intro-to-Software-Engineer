# CampusShare borrowing upgrades implementation plan

> **For agentic workers:** Use superpowers:executing-plans task-by-task, with independent modules delegated per superpowers:dispatching-parallel-agents and a final code review.

**Goal:** Sửa xử lý ngoại lệ và hoàn thành tính năng tuần 5–6 đã được yêu cầu.
**Architecture:** Mở rộng backend giao dịch PostgreSQL hiện có; module policy/renewals, waitlist và QR; UI chia sẻ theo vai trò.
**Tech Stack:** Node >=22.12, Express, PostgreSQL, React/Vite.
**Spec:** ../specs/2026-12-10-borrowing-upgrades-design.md

## Global Constraints

- Giữ hai portal và phân quyền/CSRF; không push/commit tự động.
- Dùng database/schema tạm; giữ nguyên credential người dùng.
- Mọi thay đổi lịch nhiều bản ghi trong transaction; constraints chống trùng vẫn có hiệu lực.
- Test hành vi trước code, chạy fail đúng nguyên nhân rồi chạy pass.

## Review Focus

- Hai người nhận lời mời hoặc hai tác vụ xét hàng chờ đồng thời chỉ tạo một lịch giữ.
- Policy đổi trong khi hồ sơ đang mở không làm mất snapshot/hạn trả trước đó.
- Gia hạn xung đột với đơn hoặc HELD offer phải bị từ chối và không đổi một phần dữ liệu.
- Khung 24 giờ/cuối tuần/đúng mốc hết hạn không giữ chỗ vĩnh viễn.
- QR nhập mã hoặc camera chỉ chọn hồ sơ, không bỏ qua quyền hoặc checklist.

## Tasks

- [x] T1: Test tái hiện FIX-01, sửa hết hạn trước resolve; tích hợp chính sách vào luồng cũ. Files: pickup-recovery.js, borrowing.js, loans.js; tests: recovery.test.js.
- [x] T2: Migration 004 policies và 006 renewals, module policy + renewals và test PostgreSQL. Interfaces: getPolicy(db), createPolicy(pool,auth), createRenewals(pool,auth,options); policy shape theo spec.
- [x] T3: Migration 005 waitlist, scheduler + routes + tests. Interfaces: runWaitlistMaintenance(pool,now), createWaitlist(pool,auth,options); entry shape theo spec. Hướng dẫn parent các điểm gắn vào approve/reject/cancel và maintenance.
- [x] T4: UI waitlist, renewals, policy editor; tích hợp portal và thông báo. Files: frontend/admin/shared; API contract theo spec.
- [x] T5: QR lookup backend và UI mã/scan/in QR; test quyền và không ghi thay đổi khi lookup.
- [x] T6: Tích hợp scheduler/release hooks, snapshot và kiểm tra chéo; chạy toàn bộ API suite, build/lint; browser walkthrough và reviewer độc lập. Lưu kết quả/truy vết trong docs.

Mỗi task: viết test hành vi → chạy fail → implementation → test pass → kiểm tra ảnh hưởng. Không sửa các lỗi audit ngoài phạm vi trừ khi cản trở trực tiếp tính năng đang làm.
