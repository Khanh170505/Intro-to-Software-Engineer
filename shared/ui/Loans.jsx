import { useEffect, useState } from 'react'
import { AlarmClock, CalendarClock, CheckCircle2, Image, PackageCheck, RefreshCw, TriangleAlert, User, Wrench } from 'lucide-react'
import { api, apiUrl } from '../lib/api.js'
import { extensionLabels, incidentLabels, localDateTime } from '../lib/borrowing-labels.js'
import { Empty, Loading, PageTitle, Pill, Stat } from './common.jsx'

const statusLabels = {
  OPEN: 'Đang mượn', DUE_SOON: 'Sắp đến hạn', OVERDUE: 'Quá hạn',
  RETURNED: 'Đã trả', LOST: 'Đã ghi mất',
}
const conditions = { GOOD: 'Tốt', WORN: 'Có dấu hiệu sử dụng', DAMAGED: 'Hư hỏng', LOST: 'Mất cả bộ' }
const money = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' })

function InspectionSummary({ inspection }) {
  return (
    <details className="inspection-summary">
      <summary>Biên bản {inspection.kind === 'CHECKOUT' ? 'giao' : 'trả'} · {localDateTime(inspection.recordedAt)}</summary>
      <p>{inspection.recordedBy} · {conditions[inspection.condition]}{inspection.functionalTest ? ' · Đã thử hoạt động' : ''}</p>
      {inspection.notes && <p>{inspection.notes}</p>}
      {!!inspection.lines.length && <ul className="accessories">
        {inspection.lines.map(line => <li key={line.accessoryId}>
          <span>{line.name}</span><span>{line.actualQuantity}/{line.expectedQuantity}{line.damaged ? ' · Hư hỏng' : ''}</span>
        </li>)}
      </ul>}
      {!!inspection.photoIds.length && <div className="photo-links">
        {inspection.photoIds.map((id, index) => (
          <a key={id} href={apiUrl('/inspection-photos/' + id)} target="_blank" rel="noreferrer"><Image size={15} /> Ảnh {index + 1}</a>
        ))}
      </div>}
    </details>
  )
}

function Fine({ loan, Actions, mutate }) {
  const { penalty } = loan
  if (!penalty) return null
  const replacementPending = penalty.replacementRequired && penalty.replacementAmountVnd === null

  return (
    <section className="fine">
      <h3>Khoản phạt</h3>
      <p>Trả muộn: {money.format(penalty.lateAmountVnd)} · Giá thay thế: {
        replacementPending ? 'Chờ quản lý ghi nhận' : money.format(penalty.replacementAmountVnd ?? 0)
      }</p>
      {!replacementPending && <p>
        Tổng {money.format(penalty.lateAmountVnd + (penalty.replacementAmountVnd ?? 0))} · {
          penalty.collectedAt ? 'Đã thu lúc ' + localDateTime(penalty.collectedAt) + ' · ' + penalty.collectedBy : 'Chưa thu'
        }
      </p>}
      {penalty.reason && <p>Căn cứ: {penalty.reason}</p>}
      {Actions && <Actions loan={loan} mutate={mutate} replacementPending={replacementPending} />}
    </section>
  )
}

function LoanCard({ loan, user, manager, onExpired, mutate, ReturnAction, FineActions, StudentActions, reload }) {
  return (
    <article className="panel request-card">
      <div className="section-title">
        <h2>#{loan.id} · {loan.itemName} · {loan.unitCode}</h2>
        <span className="pill" data-state={loan.status}>{statusLabels[loan.status]}</span>
      </div>
      <div className="meta">
        {manager && <span><User /> {loan.studentName}</span>}
        <span><PackageCheck /> Giao {localDateTime(loan.checkedOutAt)}</span>
        <span><CalendarClock /> Hạn trả {localDateTime(loan.dueAt)}</span>
        {loan.closedAt && <span><CheckCircle2 /> {loan.outcome === 'LOST' ? 'Đã báo mất' : 'Đã trả'} {localDateTime(loan.closedAt)}</span>}
      </div>
      {!!loan.extensions?.length && <ul className="list">
        {loan.extensions.map(item => <li key={item.id}>
          <AlarmClock size={16} /><span className="grow">Gia hạn đến {localDateTime(item.requestedDueAt)}
            {item.decisionReason && <small> · {item.decisionReason}</small>}</span>
          <Pill state={item.status}>{extensionLabels[item.status]}</Pill>
        </li>)}
      </ul>}
      {!!loan.incidents?.length && <ul className="list">
        {loan.incidents.map(item => <li key={item.id}>
          <TriangleAlert size={16} /><span className="grow">{item.description}</span>
          <Pill state={item.status === 'OPEN' ? 'NEEDS_INSPECTION' : item.status}>{incidentLabels[item.status]}</Pill>
        </li>)}
      </ul>}
      {loan.inspections.map(record => <InspectionSummary key={record.kind} inspection={record} />)}
      <Fine loan={loan} Actions={FineActions} mutate={mutate} />
      {ReturnAction && <ReturnAction loan={loan} user={user} onExpired={onExpired} mutate={mutate} />}
      {StudentActions && <StudentActions loan={loan} user={user} onExpired={onExpired} reload={reload} />}
    </article>
  )
}

export default function Loans({ user, onExpired, manager = false, path, FineActions, ReturnAction, StudentActions }) {
  const [data, setData] = useState(null)
  const [refresh, setRefresh] = useState(0)
  const [filter, setFilter] = useState('ALL')
  const [notice, setNotice] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    api(path, { signal: controller.signal }).then(setData).catch(failure => {
      if (failure.name === 'AbortError') return
      if (failure.status === 401) onExpired()
      else setData({ error: failure.message })
    })
    return () => controller.abort()
  }, [path, refresh, onExpired])

  async function mutate(endpoint, body) {
    setNotice('')
    try {
      const result = await api(endpoint, { method: 'POST', body, csrfToken: user.csrfToken })
      setData(current => current?.items ? ({
        ...current, items: current.items.map(item => item.id === result.id ? result : item),
      }) : current)
      setNotice(endpoint.endsWith('/return') ? 'Đã đóng lượt mượn #' + result.id + '.' :
        endpoint.endsWith('/collect') ? 'Đã ghi nhận thu tiền tại quầy.' : 'Đã lưu giá thay thế.')
      setRefresh(value => value + 1)
    } catch (failure) {
      if (failure.status === 401) onExpired()
      throw failure
    }
  }

  const roles = manager ? 'Theo dõi lượt mượn' : 'Lượt mượn của tôi'
  const rows = data?.items?.filter(loan => filter === 'ALL' || loan.status === filter)

  return (
    <>
      <PageTitle eyebrow={manager ? 'Vận hành' : 'Của tôi'} title={roles}
        description={manager ? 'Lượt đang mượn, sắp đến hạn, quá hạn và đã trả. Nhận trả và ghi khoản phạt tại quầy.' :
          'Giờ giao, hạn trả, biên bản, gia hạn, báo hỏng và khoản phạt của bạn.'}>
        <button type="button" className="secondary" onClick={() => setRefresh(value => value + 1)}><RefreshCw /> Tải lại</button>
      </PageTitle>
      {notice && <p className="notice" role="status">{notice}</p>}
      {data?.error && <p className="error" role="alert">{data.error}</p>}
      {!data && <Loading label="Đang tải lượt mượn" />}
      {data?.summary && <div className="loan-stats">
        <Stat icon={PackageCheck} label="Tổng lượt" value={data.summary.total} />
        <Stat icon={Wrench} label="Chưa đóng" value={data.summary.open} tone="info" />
        <Stat icon={AlarmClock} label="Sắp đến hạn" value={data.summary.dueSoon} tone="warn" />
        <Stat icon={TriangleAlert} label="Quá hạn" value={data.summary.overdue} tone="danger" />
        <Stat icon={CheckCircle2} label="Đã trả" value={data.summary.returned} />
      </div>}
      {rows && <>
        <div className="segmented" role="group" aria-label="Lọc theo trạng thái">
          {[['ALL', 'Tất cả'], ...Object.entries(statusLabels)].map(([value, label]) => (
            <button type="button" key={value} aria-pressed={filter === value} onClick={() => setFilter(value)}>{label}</button>
          ))}
        </div>
        <section className="request-list" aria-label={roles}>
          {rows.length ? rows.map(loan => <LoanCard key={loan.id} loan={loan} user={user} manager={manager}
            onExpired={onExpired} mutate={mutate} FineActions={FineActions} ReturnAction={ReturnAction}
            StudentActions={StudentActions} reload={() => setRefresh(value => value + 1)} />) :
            <Empty>Không có lượt mượn phù hợp.</Empty>}
        </section>
      </>}
    </>
  )
}
