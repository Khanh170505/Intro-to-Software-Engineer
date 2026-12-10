import { useState } from 'react'
import { api } from '../lib/api.js'
import { useResource } from '../lib/use-resource.js'

export default function Policy({ user, onExpired, manager = false }) {
  const { data: policy, error, loading, reload } = useResource('/policy', onExpired)
  const [saving, setSaving] = useState(false)
  const [failure, setFailure] = useState('')
  const [notice, setNotice] = useState('')
  async function save(event) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    setSaving(true)
    setFailure('')
    setNotice('')
    try {
      await api('/admin/policy', { method: 'PATCH', csrfToken: user.csrfToken, body: {
        maxActiveLoans: Number(fields.get('maxActiveLoans')),
        maxLoanHours: Number(fields.get('maxLoanHours')),
        maxRenewals: Number(fields.get('maxRenewals')),
        blockOverdue: fields.has('blockOverdue'), pickupLocation: fields.get('pickupLocation'),
      } })
      setNotice('Đã lưu chính sách. Các quyết định mới sẽ dùng cấu hình này.')
      reload()
    } catch (cause) {
      if (cause.status === 401) onExpired()
      else setFailure(cause.message)
    } finally { setSaving(false) }
  }
  return <>
    <div className="page-title"><h1>Chính sách mượn đồ</h1><button type="button" className="secondary" onClick={reload} disabled={saving || loading}>Tải lại</button></div>
    {(error || failure) && <p className="error" role="alert">{error || failure}</p>}
    {notice && <p className="notice" role="status">{notice}</p>}
    {loading && <p role="status">Đang tải chính sách…</p>}
    {policy && <section className="panel policy-panel">
      <p className="muted">Phiên bản {policy.version} · Giờ quầy: 09:00–18:00, thứ Hai đến thứ Sáu (giờ Việt Nam).</p>
      {manager ? <form className="editor" key={policy.version} onSubmit={save}>
        <fieldset disabled={saving || loading}><legend>Giới hạn áp dụng cho quyết định mới</legend>
          <label>Số lượt mượn đồng thời tối đa<input name="maxActiveLoans" type="number" min="1" max="20" step="1" defaultValue={policy.maxActiveLoans} required /></label>
          <label>Tổng thời lượng mượn tối đa (giờ)<input name="maxLoanHours" type="number" min="1" max="720" step="1" defaultValue={policy.maxLoanHours} required /></label>
          <label>Số lần gia hạn tối đa<input name="maxRenewals" type="number" min="0" max="10" step="1" defaultValue={policy.maxRenewals} required /></label>
          <label className="check"><input name="blockOverdue" type="checkbox" defaultChecked={policy.blockOverdue} /> Chặn mượn khi có lượt quá hạn</label>
          <label>Địa điểm nhận đồ<input name="pickupLocation" maxLength="200" defaultValue={policy.pickupLocation} required /></label>
        </fieldset>
        <p className="muted">Thay đổi không sửa hạn trả và chính sách đã lưu trong hồ sơ cũ.</p>
        <button disabled={saving || loading}>{saving ? 'Đang lưu…' : 'Lưu chính sách'}</button>
      </form> : <dl className="policy-values">
        <div><dt>Lượt mượn đồng thời tối đa</dt><dd>{policy.maxActiveLoans}</dd></div>
        <div><dt>Tổng thời lượng mượn tối đa</dt><dd>{policy.maxLoanHours} giờ</dd></div>
        <div><dt>Số lần gia hạn tối đa</dt><dd>{policy.maxRenewals}</dd></div>
        <div><dt>Khi có lượt quá hạn</dt><dd>{policy.blockOverdue ? 'Tạm chặn mượn mới' : 'Không chặn theo điều kiện quá hạn'}</dd></div>
        <div><dt>Địa điểm nhận đồ</dt><dd>{policy.pickupLocation}</dd></div>
      </dl>}
    </section>}
  </>
}
