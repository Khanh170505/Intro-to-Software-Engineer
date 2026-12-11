import { useState } from 'react'
import { Image, RefreshCw, User, Wrench } from 'lucide-react'
import { apiUrl } from '../../shared/lib/api.js'
import { incidentLabels, localDateTime, repairActionLabels } from '../../shared/lib/borrowing-labels.js'
import { maintenanceLabels } from '../../shared/lib/inventory-labels.js'
import { useMutation, useResource } from '../../shared/lib/hooks.js'
import { Empty, Loading, PageTitle, Pill } from '../../shared/ui/common.jsx'
import Pagination from '../../shared/ui/Pagination.jsx'

function Actions({ incident, user, onExpired, done }) {
  const { run, busy, error } = useMutation(user, onExpired)
  async function submit(event) {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    const cost = values.get('cost')
    const result = await run('/admin/incidents/' + incident.id + '/actions', {
      body: { action: event.nativeEvent.submitter.value, notes: values.get('notes'), costVnd: cost ? Number(cost) : undefined },
    })
    if (result) {
      event.target.reset()
      done()
    }
  }
  return (
    <form className="subpanel" onSubmit={submit}>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="form-grid">
        <label>Ghi chú<input name="notes" maxLength="2000" placeholder="Ví dụ: thay cảm biến mới" /></label>
        <label>Chi phí (đồng, tùy chọn)<input name="cost" type="number" min="0" step="1000" /></label>
      </div>
      <div className="actions">
        {incident.status === 'OPEN' && <button name="action" value="START_REPAIR" disabled={busy}>Bắt đầu sửa</button>}
        <button name="action" value="COMPLETE" disabled={busy}>Sửa xong, mở lại lịch</button>
        <button name="action" value="NOTE" className="secondary" disabled={busy}>Thêm ghi chú</button>
        <button name="action" value="WRITE_OFF" className="danger" disabled={busy}>Ngừng sử dụng</button>
      </div>
      <small>Bắt đầu sửa, sửa xong và ngừng sử dụng chỉ thực hiện khi thiết bị đã về kho. Ghi chú bắt buộc khi ngừng sử dụng. Sửa xong sẽ xét danh sách chờ.</small>
    </form>
  )
}

export default function Repairs({ user, onExpired }) {
  const [openOnly, setOpenOnly] = useState(true)
  const [page, setPage] = useState(1)
  const { data, error, loading, reload } = useResource('/admin/incidents?' + new URLSearchParams({ open: openOnly, page, pageSize: 20 }), onExpired)
  return (
    <>
      <PageTitle eyebrow="Kho" title="Báo hỏng và sửa chữa" description="Báo hỏng từ sinh viên hoặc quản lý. Đồ hỏng bị loại khỏi kết quả đặt mới; lịch đã duyệt bị ảnh hưởng hiện cảnh báo ở mục Duyệt yêu cầu để đổi đồ hoặc hủy có thông báo.">
        <button type="button" className="secondary" onClick={reload}><RefreshCw /> Tải lại</button>
      </PageTitle>
      <div className="segmented" role="group">
        <button type="button" aria-pressed={openOnly} onClick={() => { setOpenOnly(true); setPage(1) }}>Đang xử lý</button>
        <button type="button" aria-pressed={!openOnly} onClick={() => { setOpenOnly(false); setPage(1) }}>Tất cả</button>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {loading ? <Loading /> : !data?.items.length ? <Empty icon={Wrench}>Không có báo hỏng cần xử lý.</Empty> :
        <section className="request-list">
          {data.items.map(incident => (
            <article className="panel request-card" key={incident.id}>
              <div className="section-title">
                <h2>#{incident.id} · {incident.itemName} · {incident.unitCode}</h2>
                <div className="row"><Pill state={incident.maintenanceStatus}>{maintenanceLabels[incident.maintenanceStatus]}</Pill>
                  <Pill state={incident.status === 'OPEN' ? 'NEEDS_INSPECTION' : incident.status}>{incidentLabels[incident.status]}</Pill></div>
              </div>
              <p>{incident.description}</p>
              <div className="meta">
                <span><User /> {incident.reportedBy}{incident.reportedByStudent ? ' (sinh viên)' : ''}</span>
                <span>{localDateTime(incident.createdAt)}</span>
                {incident.loanId && <span>Lượt #{incident.loanId}</span>}
              </div>
              {!!incident.photoIds.length && <div className="photo-links">{incident.photoIds.map((id, index) =>
                <a key={id} href={apiUrl('/inspection-photos/' + id)} target="_blank" rel="noreferrer"><Image size={15} /> Ảnh {index + 1}</a>)}</div>}
              <ol className="timeline">
                {incident.events.map(event => <li key={event.id}><strong>{repairActionLabels[event.action]}</strong>
                  <small>{localDateTime(event.recordedAt)} · {event.recordedBy}{event.costVnd != null ? ' · ' + event.costVnd.toLocaleString('vi-VN') + 'đ' : ''}</small>
                  {event.notes && <span>{event.notes}</span>}</li>)}
              </ol>
              {['OPEN', 'IN_REPAIR'].includes(incident.status) && <Actions incident={incident} user={user} onExpired={onExpired} done={reload} />}
            </article>
          ))}
        </section>}
      {!loading && !error && data && <Pagination page={page} pageSize={data.pageSize} total={data.total} onPage={setPage} />}
    </>
  )
}
