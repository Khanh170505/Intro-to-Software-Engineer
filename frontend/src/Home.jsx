import { useState } from 'react'
import { ArrowRight, BellRing, CalendarClock, ClipboardList, Hourglass, PackageCheck, Search, Sparkles } from 'lucide-react'
import { localDateTime, notificationLabels, vnInput } from '../../shared/lib/borrowing-labels.js'
import { useResource } from '../../shared/lib/hooks.js'
import Hero3D from '../../shared/ui/Hero3D.jsx'
import { Empty, Stat } from '../../shared/ui/common.jsx'
import Pagination from '../../shared/ui/Pagination.jsx'

function Recommendations({ onExpired, goTo }) {
  const tagsResource = useResource('/tags', onExpired, 0, true)
  const tags = tagsResource.data
  const [query, setQuery] = useState(null)
  const [page, setPage] = useState(1)
  const resultResource = useResource(query ? '/recommendations?' + new URLSearchParams({ ...query, page, pageSize: 20 }) : null, onExpired)
  const { data: result, error, loading: busy } = resultResource

  function search(event) {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    setPage(1)
    setQuery({ tagId: values.get('tagId'), pickupAt: vnInput(values.get('pickupAt')), dueAt: vnInput(values.get('dueAt')) })
    resultResource.reload()
  }

  return (
    <section className="panel stack span-7">
      <div className="section-title"><div><span className="eyebrow">Gợi ý</span><h2 className="row"><Sparkles size={18} /> Tìm đồ theo nhu cầu học tập</h2></div></div>
      {tagsResource.error && <p className="error" role="alert">{tagsResource.error} <button type="button" className="secondary small" onClick={tagsResource.reload}>Thử lại</button></p>}
      {tagsResource.loading ? <p role="status">Đang tải nhãn nhu cầu…</p> : !tags?.items.length ? <p className="muted">Quản lý kho chưa gắn nhãn nhu cầu cho thiết bị.</p> :
        <form className="stack" onSubmit={search} onChange={() => setQuery(null)}>
          <label>Nhu cầu
            <select name="tagId" required defaultValue="">
              <option value="" disabled>Chọn nhu cầu, ví dụ quay thuyết trình</option>
              {tags.items.map(tag => <option key={tag.id} value={tag.id}>{tag.name} ({tag.itemCount} mẫu)</option>)}
            </select>
          </label>
          <div className="field-pair">
            <label>Giờ nhận<input type="datetime-local" name="pickupAt" required /></label>
            <label>Giờ trả<input type="datetime-local" name="dueAt" required /></label>
          </div>
          <button disabled={busy} style={{ justifySelf: 'start' }}><Search /> Gợi ý thiết bị còn lịch</button>
        </form>}
      {query && error && <p className="error" role="alert">{error}</p>}
      {query && busy && <p role="status">Đang tìm thiết bị còn lịch…</p>}
      {query && !busy && !error && result && <>{result.items.length ? <ul className="list">
        {result.items.map(item => <li key={item.id}>
          <span className="grow"><strong>{item.name}</strong><br /><small>{item.categoryName} · còn {item.units.map(unit => unit.code).join(', ')}</small></span>
          <button type="button" className="secondary small" onClick={() => goTo('catalog')}>Đặt mượn <ArrowRight /></button>
        </li>)}
      </ul> : <p className="muted">Không có thiết bị phù hợp còn lịch trong khoảng này. Thử khoảng giờ khác hoặc đăng ký chờ trong Danh mục.</p>}
      <Pagination page={page} pageSize={result.pageSize} total={result.total} onPage={setPage} /></>}
    </section>
  )
}

export default function Home({ user, onExpired, goTo }) {
  const requests = useResource('/requests/me', onExpired)
  const waitlist = useResource('/waitlist/me', onExpired)
  const loans = useResource('/loans/me', onExpired)
  const notes = useResource('/notifications?pageSize=5', onExpired)
  const policyResource = useResource('/policy', onExpired)
  const policy = policyResource.data
  const resources = [requests, waitlist, loans, notes, policyResource]
  const loanCounts = loans.data?.statusCounts
  const openCount = loanCounts ? ['OPEN', 'DUE_SOON', 'OVERDUE'].reduce((sum, status) => sum + (loanCounts[status] ?? 0), 0) : undefined
  const overdue = (loanCounts?.OVERDUE ?? 0) > 0

  return (
    <>
      <section className="hero">
        <Hero3D />
        <span className="eyebrow" style={{ color: '#9be8c7' }}>Xin chào, {user.displayName}</span>
        <h1>Mượn đồ học tập nhanh, rõ lịch, đúng hạn.</h1>
        <p>Tìm thiết bị, kiểm tra lịch theo giờ Việt Nam và theo dõi đơn, lượt mượn, lời mời từ danh sách chờ ở một nơi.</p>
        <div className="actions">
          <button type="button" onClick={() => goTo('catalog')}><Search /> Tìm thiết bị</button>
          <button type="button" className="secondary" onClick={() => goTo('requests')}><ClipboardList /> Đơn của tôi</button>
        </div>
      </section>
      {resources.some(resource => resource.error) && <div className="error flow-message" role="alert"><span>Chưa tải được một phần tổng quan: {resources.find(resource => resource.error).error}</span><button type="button" className="secondary small" onClick={() => resources.forEach(resource => resource.reload())}>Thử lại</button></div>}
      <div className="bento">
        <div className="span-3"><Stat icon={ClipboardList} tone="info" label="Đơn chờ duyệt" onClick={() => goTo('requests')}
          value={requests.data ? requests.data.statusCounts?.PENDING ?? 0 : undefined} /></div>
        <div className="span-3"><Stat icon={CalendarClock} label="Đã duyệt, chờ nhận" onClick={() => goTo('requests')}
          value={requests.data ? requests.data.statusCounts?.APPROVED ?? 0 : undefined} /></div>
        <div className="span-3"><Stat icon={PackageCheck} tone={overdue ? 'danger' : 'warn'} label="Đang mượn"
          onClick={() => goTo('loans')} value={openCount} hint={overdue ? 'Có lượt quá hạn' : undefined} /></div>
        <div className="span-3"><Stat icon={Hourglass} tone="violet" label="Lời mời chờ phản hồi" onClick={() => goTo('waitlist')} value={waitlist.data ? waitlist.data.statusCounts?.OFFERED ?? 0 : undefined} /></div>
        <Recommendations onExpired={onExpired} goTo={goTo} />
        <section className="panel stack span-5">
          <div className="section-title"><h2 className="row"><BellRing size={18} /> Thông báo mới{notes.data && <small>{notes.data.unreadCount} chưa đọc</small>}</h2>
            <button type="button" className="ghost small" onClick={() => goTo('requests')}>Xem tất cả</button></div>
          {!notes.data?.items.length ? <Empty icon={BellRing}>Chưa có thông báo.</Empty> :
            <ul className="list">{notes.data.items.map(item => <li key={item.id} data-unread={!item.readAt}>
              <span className="grow"><strong>{(item.requestId ? 'Đơn #' + item.requestId + ' · ' : item.loanId ? 'Lượt mượn #' + item.loanId + ' · ' : '') + (notificationLabels[item.type] ?? item.type)}</strong><br /><small>{item.unitCode} · {localDateTime(item.createdAt)} · {item.readAt ? 'Đã đọc' : 'Chưa đọc'}</small></span>
            </li>)}</ul>}
        </section>
        {policy && <section className="panel span-12">
          <div className="section-title"><h2>Quy định mượn hiện hành</h2></div>
          <div className="tags" style={{ marginTop: '.6rem' }}>
            <span className="tag">Quầy mở 09:00–18:00, thứ Hai đến thứ Sáu</span>
            <span className="tag">Tối đa {policy.maxActiveLoans} món đang giữ hoặc mượn</span>
            <span className="tag">Tối đa {policy.maxLoanHours} giờ mỗi lượt</span>
            <span className="tag">Gia hạn tối đa {policy.maxRenewals} lần trong tổng thời lượng {policy.maxLoanHours} giờ</span>
            <span className="tag">Đến lấy trong 30 phút (60 phút với lời mời chờ), trước giờ đóng quầy hoặc hạn trả</span>
            <span className="tag">Theo dõi hạn phản hồi riêng của mỗi lời mời ở Hàng chờ</span>
            <span className="tag">Trả muộn quá 30 phút: 5.000đ mỗi 24 giờ, tối đa 30.000đ</span>
            {policy.blockOverdue && <span className="tag">Còn đồ quá hạn thì tạm dừng mượn thêm</span>}
          </div>
        </section>}
      </div>
    </>
  )
}
