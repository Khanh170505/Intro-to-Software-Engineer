import { useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { localDateTime, notificationLabels } from '../../shared/lib/borrowing-labels.js'
import { useMutation, useResource } from '../../shared/lib/hooks.js'
import { Empty, Loading, PageTitle } from '../../shared/ui/common.jsx'
import Pagination from '../../shared/ui/Pagination.jsx'

const entities = {
  item_models: 'Mẫu thiết bị', inventory_units: 'Thiết bị', unit_accessories: 'Phụ kiện', kit_components: 'Thành phần bộ',
  borrow_requests: 'Đơn mượn', reservations: 'Lịch giữ', loans: 'Lượt mượn', inspections: 'Biên bản',
  penalties: 'Khoản phạt', incidents: 'Báo hỏng', repair_events: 'Sửa chữa', borrow_policies: 'Chính sách',
  loan_renewals: 'Gia hạn', waitlist_entries: 'Đăng ký chờ', waitlist_offers: 'Lời mời', task_tags: 'Nhãn nhu cầu',
  item_model_tags: 'Nhãn của mẫu thiết bị', outbox_events: 'Gửi thông báo',
}
const actions = { INSERT: 'Thêm', UPDATE: 'Cập nhật', DELETE: 'Bỏ', RETRY: 'Thử gửi lại' }
const fields = {
  code: 'Mã thiết bị', name: 'Tên', guide: 'Hướng dẫn', status: 'Trạng thái', condition: 'Tình trạng',
  maintenance_status: 'Trạng thái kho', pickup_at: 'Hẹn nhận', due_at: 'Hạn trả',
  decision_reason: 'Lý do quyết định', notes: 'Ghi chú', description: 'Mô tả', reason: 'Lý do',
  expected_quantity: 'Số lượng dự kiến', late_amount_vnd: 'Phạt trả muộn', replacement_amount_vnd: 'Giá thay thế',
  collected_at: 'Đã thu lúc', closed_at: 'Đóng hồ sơ', outcome: 'Kết quả', cost_vnd: 'Chi phí',
  max_active_loans: 'Số lượt tối đa', max_loan_hours: 'Thời lượng tối đa', max_renewals: 'Số lần gia hạn',
  block_overdue: 'Chặn khi quá hạn', pickup_location: 'Địa điểm nhận', version: 'Phiên bản',
}

function Changes({ details }) {
  const before = details?.before ?? {}, after = details?.after ?? {}
  const changed = Object.keys(fields).filter(key => JSON.stringify(before[key]) !== JSON.stringify(after[key]))
  if (!changed.length) return null
  const display = value => value === undefined || value === null ? '—' : typeof value === 'boolean' ? value ? 'Có' : 'Không' : String(value)
  return <details className="inspection-summary"><summary>Chi tiết thay đổi</summary>
    <ul className="list">{changed.map(key => <li key={key}><span className="grow"><strong>{fields[key]}</strong><br />
      {display(before[key])} → {display(after[key])}</span></li>)}</ul>
  </details>
}

export default function Operations({ user, onExpired, outbox = false }) {
  const [page, setPage] = useState(1)
  const [filter, setFilter] = useState('')
  const [action, setAction] = useState('')
  const [notice, setNotice] = useState('')
  const query = new URLSearchParams({ page, pageSize: 20 })
  if (filter) query.set(outbox ? 'status' : 'entityType', filter)
  if (action && !outbox) query.set('action', action)
  const { data, error, loading, reload } = useResource('/admin/' + (outbox ? 'outbox-events?' : 'audit-events?') + query, onExpired)
  const mutation = useMutation(user, onExpired)
  async function retry(id) {
    setNotice('')
    const result = await mutation.run('/admin/outbox-events/' + id + '/retry')
    if (result) {
      setNotice(result.processedAt ? 'Đã gửi thông báo trong ứng dụng.' : 'Chưa gửi được. Thông báo vẫn được lưu để thử lại.')
      reload()
    }
  }
  return <>
    <PageTitle eyebrow="Quản trị" title={outbox ? 'Theo dõi gửi thông báo' : 'Nhật ký thao tác'}
      description={outbox ? 'Thông báo trong ứng dụng được lưu cùng quyết định. Khi gửi lỗi, hệ thống giữ lại và tự thử lại; quản lý cũng có thể yêu cầu thử ngay.' :
        'Tra cứu ai đã thay đổi hồ sơ hoặc tình trạng kho. Thay đổi bị hủy trong giao dịch không xuất hiện trong nhật ký.'}>
      <button type="button" className="secondary" onClick={reload}><RefreshCw /> Tải lại</button>
    </PageTitle>
    <div className="field-pair">
      <label>{outbox ? 'Trạng thái gửi' : 'Loại hồ sơ'}<select value={filter} onChange={event => { setFilter(event.target.value); setPage(1) }}>
        <option value="">Tất cả</option>
        {Object.entries(outbox ? { PENDING: 'Chờ gửi', FAILED: 'Cần thử lại', PROCESSED: 'Đã gửi' } : entities).map(([value, label]) =>
          <option key={value} value={value}>{label}</option>)}
      </select></label>
      {!outbox && <label>Thao tác<select value={action} onChange={event => { setAction(event.target.value); setPage(1) }}>
        <option value="">Tất cả</option>{Object.entries(actions).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>}
    </div>
    {(error || mutation.error) && <p className="error" role="alert">{error || mutation.error}</p>}
    {notice && <p className="notice" role="status">{notice}</p>}
    {loading ? <Loading /> : !data?.items.length ? <Empty>Chưa có bản ghi phù hợp.</Empty> :
      <section className="request-list" aria-label={outbox ? 'Lịch sử gửi thông báo' : 'Lịch sử thao tác'}>
        {data.items.map(row => <article className="panel stack" key={row.id}>
          <h2>{outbox ? notificationLabels[row.notificationType] ?? 'Thông báo' : actions[row.action] + ' · ' + (entities[row.entityType] ?? 'Hồ sơ') + ' #' + row.entityId}</h2>
          <small>{localDateTime(row.createdAt)}{!outbox && ' · ' + row.actorName}</small>
          {outbox ? <>
            <p>{row.processedAt ? 'Đã gửi lúc ' + localDateTime(row.processedAt) : row.attempts ? 'Chưa gửi được; sẽ thử lại.' : 'Đang chờ gửi.'}
              {' · ' + row.attempts + ' lần xử lý'}{row.requestId && ' · Đơn #' + row.requestId}</p>
            {!row.processedAt && <><p className="muted">Lần thử tiếp: {localDateTime(row.nextAttemptAt)}</p>
              <button type="button" className="secondary" disabled={mutation.busy} onClick={() => retry(row.id)}>Thử gửi lại</button></>}
          </> : <Changes details={row.details} />}
        </article>)}
      </section>}
    {data && <Pagination page={page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
  </>
}
