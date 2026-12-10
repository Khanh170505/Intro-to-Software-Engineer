import { useEffect, useState } from 'react'
import { api, apiUrl } from '../lib/api.js'
import { localDateTime } from '../lib/borrowing-labels.js'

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
          <a key={id} href={apiUrl('/inspection-photos/' + id)} target="_blank" rel="noreferrer">Ảnh {index + 1}</a>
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

function LoanCard({ loan, user, manager, onExpired, mutate, ReturnAction, FineActions, RenewalAction }) {
  return (
    <article className="panel request-card">
      <div className="section-title">
        <h2>#{loan.id} · {loan.itemName} · {loan.unitCode}</h2>
        <span className="pill" data-state={loan.status}>{statusLabels[loan.status]}</span>
      </div>
      {manager && <p className="muted">Người mượn: {loan.studentName}</p>}
      <p>Đã giao {localDateTime(loan.checkedOutAt)} · Hạn trả {localDateTime(loan.dueAt)}</p>
      {loan.closedAt && <p>{loan.outcome === 'LOST' ? 'Đã báo mất' : 'Đã trả'} {localDateTime(loan.closedAt)}</p>}
      {loan.inspections.map(record => <InspectionSummary key={record.kind} inspection={record} />)}
      <Fine loan={loan} Actions={FineActions} mutate={mutate} />
      {ReturnAction && <ReturnAction loan={loan} user={user} onExpired={onExpired} mutate={mutate} />}
      {RenewalAction && <RenewalAction loan={loan} user={user} onExpired={onExpired} />}
    </article>
  )
}

export default function Loans({ user, onExpired, manager = false, path, FineActions, ReturnAction, RenewalAction }) {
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
      <div className="page-title">
        <h1>{roles}</h1>
        <button type="button" className="secondary" onClick={() => setRefresh(value => value + 1)}>Tải lại</button>
      </div>
      {notice && <p className="notice" role="status">{notice}</p>}
      {data?.error && <p className="error" role="alert">{data.error}</p>}
      {!data && <p role="status">Đang tải lượt mượn…</p>}
      {data?.summary && <dl className="loan-stats">
        {[['Tổng lượt', 'total'], ['Chưa đóng', 'open'], ['Sắp đến hạn', 'dueSoon'], ['Quá hạn', 'overdue'], ['Đã trả', 'returned']].map(([label, key]) => (
          <div className="panel" key={key}><dt>{label}</dt><dd>{data.summary[key]}</dd></div>
        ))}
      </dl>}
      {rows && <>
        <label className="loans-filter">Trạng thái<select value={filter} onChange={event => setFilter(event.target.value)}>
          <option value="ALL">Tất cả</option>
          {Object.entries(statusLabels).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
        </select></label>
        <section className="request-list" aria-label={roles}>
          {rows.length ? rows.map(loan => <LoanCard key={loan.id} loan={loan} user={user} manager={manager}
            onExpired={onExpired} mutate={mutate} FineActions={FineActions} ReturnAction={ReturnAction} RenewalAction={RenewalAction} />) :
            <p className="panel muted">Không có lượt mượn phù hợp.</p>}
        </section>
      </>}
    </>
  )
}
