# Bàn giao tuần 1 CampusShare

Tuần 1 chuẩn bị quy trình và hợp đồng kỹ thuật để nhóm bắt đầu xây dựng tuần 2. Phạm vi thử nghiệm là một CLB, một điểm giao nhận, hai vai trò và mượn miễn phí. Xem [pipeline dự án](../CampusShare-pipeline.md) và [proposal](../proposal.txt).

| Công việc | Tài liệu và tình trạng |
|---|---|
| Khảo sát nghiệp vụ | [Phiếu khảo sát và quyết định](khao-sat.md) đã chuẩn bị. Đã áp dụng các câu trả lời và chính sách được duyệt ngày 28/11/2026. |
| Phạm vi, quyền, lịch và trạng thái | [Hợp đồng kỹ thuật](hop-dong.md) đã có mô hình dữ liệu, phân quyền, trạng thái và API. Các quy tắc vận hành đã duyệt nằm trong phiếu khảo sát. |
| Chạy thử và tuần 2 | [Kịch bản nghiệm thu và mẫu issue](nghiem-thu.md) có kết quả mong đợi và tiêu chí giao việc. Cần đội dự án chạy thử với người dùng và gán tên thật cho các vai trò. |

## Chạy thử ứng dụng

Dùng các tài khoản mẫu và thiết bị A01 được nạp từ seed của backend. Xem [hướng dẫn chạy CampusShare](../../README.md) để mở cổng sinh viên và quản lý, hoặc chạy `npm test` để kiểm thử API với PostgreSQL. [Kịch bản nghiệm thu](nghiem-thu.md) ghi các trường hợp nghiệp vụ cần đối chiếu.
