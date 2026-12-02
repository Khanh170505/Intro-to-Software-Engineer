import { useRef, useState } from 'react'

import { conditionLabels, maintenanceLabels } from '../../shared/lib/inventory-labels.js'

export function Options({ values }) {
  return Object.entries(values).map(([value, label]) => <option key={value} value={value}>{label}</option>)
}

export function ModelForm({ categories, save, onCancel }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(event) {
    event.preventDefault()
    const { name, categoryId, guide } = Object.fromEntries(new FormData(event.currentTarget))
    setBusy(true)
    setError('')
    try {
      await save({ name, categoryId: Number(categoryId), guide })
    } catch (failure) {
      setError(failure.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="panel editor" onSubmit={submit}>
      <h2>Thêm mẫu thiết bị</h2>
      {error && <p className="error" role="alert">{error}</p>}
      <label>Tên mẫu<input name="name" maxLength="120" required /></label>
      <label>Loại đồ
        <select name="categoryId" defaultValue="" required>
          <option value="" disabled>Chọn loại đồ</option>
          {categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
        </select>
      </label>
      <label>Hướng dẫn sử dụng<textarea name="guide" rows="3" maxLength="2000" /></label>
      <div className="actions">
        <button disabled={busy}>{busy ? 'Đang lưu…' : 'Lưu mẫu'}</button>
        <button type="button" className="secondary" onClick={onCancel} disabled={busy}>Hủy</button>
      </div>
    </form>
  )
}

export function UnitForm({ modelName, unit, save, onCancel }) {
  const [rows, setRows] = useState(() => (unit?.accessories ?? []).map(entry => ({
    key: 'saved-' + entry.id, name: entry.name, expectedQuantity: String(entry.expectedQuantity),
  })))
  const next = useRef(0)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  function changeRow(key, field, value) {
    setRows(current => current.map(entry => entry.key === key ? { ...entry, [field]: value } : entry))
  }

  async function submit(event) {
    event.preventDefault()
    const { code, condition, maintenanceStatus } = Object.fromEntries(new FormData(event.currentTarget))
    setBusy(true)
    setError('')
    try {
      await save({
        code, condition, maintenanceStatus,
        accessories: rows.map(({ name, expectedQuantity }) => ({ name, expectedQuantity: Number(expectedQuantity) })),
      })
    } catch (failure) {
      setError(failure.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="panel editor" onSubmit={submit}>
      <h2>{unit ? 'Sửa đơn vị ' + unit.code : 'Thêm đơn vị'}</h2>
      <p className="muted">{modelName}</p>
      {error && <p className="error" role="alert">{error}</p>}
      <label>Mã thiết bị<input name="code" maxLength="40" defaultValue={unit?.code ?? ''} required /></label>
      <div className="field-pair">
        <label>Tình trạng
          <select name="condition" defaultValue={unit?.condition ?? 'GOOD'}><Options values={conditionLabels} /></select>
        </label>
        <label>Trạng thái bảo trì
          <select name="maintenanceStatus" defaultValue={unit?.maintenanceStatus ?? 'READY'}>
            <Options values={maintenanceLabels} />
          </select>
        </label>
      </div>
      <fieldset>
        <legend>Phụ kiện đi kèm</legend>
        {rows.map((entry, index) => (
          <div className="accessory-edit" key={entry.key}>
            <label>Tên phụ kiện {index + 1}
              <input value={entry.name} maxLength="100" required onChange={event => changeRow(entry.key, 'name', event.target.value)} />
            </label>
            <label>Số lượng
              <input type="number" min="1" max="10000" step="1" value={entry.expectedQuantity} required onChange={event => changeRow(entry.key, 'expectedQuantity', event.target.value)} />
            </label>
            <button type="button" className="secondary" aria-label={'Xóa phụ kiện ' + (index + 1)}
              onClick={() => setRows(current => current.filter(row => row.key !== entry.key))}>Xóa</button>
          </div>
        ))}
        <button type="button" className="secondary" disabled={rows.length >= 100} onClick={() => {
          const key = 'new-' + next.current++
          setRows(current => [...current, { key, name: '', expectedQuantity: '1' }])
        }}>Thêm phụ kiện</button>
      </fieldset>
      <div className="actions">
        <button disabled={busy}>{busy ? 'Đang lưu…' : 'Lưu đơn vị'}</button>
        <button type="button" className="secondary" onClick={onCancel} disabled={busy}>Hủy</button>
      </div>
    </form>
  )
}
