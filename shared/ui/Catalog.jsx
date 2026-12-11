import { useEffect, useState } from 'react'
import { Layers, PackageSearch, Plus, Search } from 'lucide-react'
import { api, apiAllPages } from '../lib/api.js'
import { conditionLabels, maintenanceLabels } from '../lib/inventory-labels.js'
import { Empty, PageTitle } from './common.jsx'

const pageSize = 12

function ItemDetail({ item, manager, user, onEdit, onAdd, onExpired, onRequests, onWaitlist, onChanged, Availability, inventory }) {
  const { ModelTools, UnitTools, UnitExtra } = inventory ?? {}
  return (
    <section className="panel details">
      <div className="section-title">
        <div><span className="eyebrow">{item.categoryName}</span><h2>{item.name}</h2></div>
        {manager && <button type="button" className="secondary" onClick={onAdd}><Plus /> Thêm đơn vị</button>}
      </div>
      {!!item.tags?.length && <div className="tags">{item.tags.map(tag => <span className="tag" key={tag.id}>#{tag.name}</span>)}</div>}
      {item.guide && <p className="guide">{item.guide}</p>}
      {ModelTools && <ModelTools item={item} user={user} onExpired={onExpired} onChanged={onChanged} />}
      {Availability && <Availability key={item.id} itemId={item.id} user={user}
        onExpired={onExpired} onRequests={onRequests} onWaitlist={onWaitlist} />}
      <h3>Đơn vị thiết bị</h3>
      {!item.units.length && <p className="muted">Mẫu này chưa có đơn vị thiết bị.</p>}
      <div className="units">
        {item.units.map(unit => (
          <article className="unit" key={unit.id}>
            <div className="section-title">
              <h3>{unit.code}</h3>
              <span className="pill" data-state={unit.maintenanceStatus}>{maintenanceLabels[unit.maintenanceStatus]}</span>
            </div>
            <p className="muted">Tình trạng: <strong>{conditionLabels[unit.condition]}</strong></p>
            {!!unit.components?.length && <p className="row"><span className="pill" data-state="KIT"><Layers size={12} /> Bộ</span>
              {unit.components.map(part => <span className="tag" key={part.id}>{part.code}</span>)}</p>}
            {!!unit.partOfKits?.length && <small>Thành phần của bộ {unit.partOfKits.join(', ')}</small>}
            {unit.accessories.length ? <ul className="accessories">
              {unit.accessories.map(accessory => (
                <li key={accessory.id}><span>{accessory.name}</span><span>× {accessory.expectedQuantity}</span></li>
              ))}
            </ul> : <small>Không có phụ kiện được khai báo.</small>}
            {manager && <button type="button" className="secondary small" onClick={() => onEdit(unit)}>Sửa {unit.code}</button>}
            {manager && UnitExtra && <UnitExtra code={unit.code} />}
            {UnitTools && <UnitTools unit={unit} user={user} onExpired={onExpired} onChanged={onChanged} />}
          </article>
        ))}
      </div>
    </section>
  )
}

export default function Catalog({ user, onExpired, onRequests, onWaitlist, Availability, inventory }) {
  const manager = Boolean(inventory)
  const { ModelForm, UnitForm } = inventory ?? {}
  const [categories, setCategories] = useState([])
  const [categoryError, setCategoryError] = useState('')
  const [filters, setFilters] = useState({ q: '', categoryId: '', condition: '' })
  const [page, setPage] = useState(1)
  const [list, setList] = useState(null)
  const [selectedId, setSelectedId] = useState(null)
  const [detail, setDetail] = useState(null)
  const [detailError, setDetailError] = useState('')
  const [editor, setEditor] = useState(null)
  const [refresh, setRefresh] = useState(0)
  const [notice, setNotice] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    apiAllPages('/categories', { signal: controller.signal }).then(data => setCategories(data.items)).catch(error => {
      if (error.name === 'AbortError') return
      if (error.status === 401) onExpired()
      else setCategoryError(error.message)
    })
    return () => controller.abort()
  }, [onExpired])

  const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) })
  for (const [key, value] of Object.entries(filters)) if (value) params.set(key, value)
  const catalogPath = '/items?' + params
  const loadKey = refresh + ':' + catalogPath
  const listBusy = list?.key !== loadKey
  const listError = listBusy ? '' : list.error
  const result = list?.result ?? { items: [], total: 0 }

  useEffect(() => {
    const controller = new AbortController()
    api(catalogPath, { signal: controller.signal }).then(data => {
      setList({ key: loadKey, result: data })
    }).catch(error => {
      if (error.name === 'AbortError') return
      if (error.status === 401) onExpired()
      else setList({ key: loadKey, error: error.message })
    })
    return () => controller.abort()
  }, [catalogPath, loadKey, onExpired])

  useEffect(() => {
    if (!selectedId) return
    const controller = new AbortController()
    api('/items/' + selectedId, { signal: controller.signal }).then(setDetail).catch(error => {
      if (error.name === 'AbortError') return
      if (error.status === 401) onExpired()
      else setDetailError(error.message)
    })
    return () => controller.abort()
  }, [selectedId, refresh, onExpired])

  function select(id) {
    if (id === selectedId) setRefresh(value => value + 1)
    setSelectedId(id)
    setDetailError('')
    setEditor(null)
    setNotice('')
  }

  async function save(action, body) {
    try {
      return await action(body, user.csrfToken)
    } catch (error) {
      if (error.status === 401) onExpired()
      throw error
    }
  }

  async function saveModel(body) {
    const added = await save(inventory.addModel, body)
    select(added.id)
    setNotice('Đã thêm mẫu ' + added.name + '.')
    setRefresh(value => value + 1)
  }

  async function saveUnit(body) {
    const unit = editor.unit
    const saved = await save(
      (values, token) => inventory.saveUnit(selectedId, unit?.id, values, token), body,
    )
    setEditor(null)
    setDetailError('')
    setNotice('Đã lưu đơn vị ' + saved.code + '.')
    setRefresh(value => value + 1)
  }

  const current = detail?.id === selectedId ? detail : null
  const totalPages = Math.max(1, Math.ceil(result.total / pageSize))

  return (
    <>
      <PageTitle eyebrow={manager ? 'Kho' : 'Khám phá'} title={manager ? 'Quản lý kho' : 'Danh mục thiết bị'}
        description="Tìm theo tên mẫu hoặc mã thiết bị, rồi chọn một mẫu để xem chi tiết.">
        {manager && <button type="button" disabled={!categories.length} onClick={() => {
          setEditor({ kind: 'model' })
          setNotice('')
        }}><Plus /> Thêm mẫu thiết bị</button>}
      </PageTitle>
      {categoryError && <p className="error" role="alert">{categoryError}</p>}
      {notice && <p className="notice" role="status">{notice}</p>}
      <div className="catalog-layout">
        <section className="panel catalog" aria-label="Tìm và chọn thiết bị">
          <form className="filters" onSubmit={event => {
            event.preventDefault()
            const values = Object.fromEntries(new FormData(event.currentTarget))
            setPage(1)
            setFilters(values)
          }}>
            <label>Tên hoặc mã thiết bị<input name="q" maxLength="100" placeholder="Ví dụ A01" /></label>
            <div className="field-pair">
              <label>Loại đồ
                <select name="categoryId"><option value="">Tất cả</option>
                  {categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
                </select>
              </label>
              <label>Tình trạng
                <select name="condition"><option value="">Tất cả</option>{Object.entries(conditionLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
              </label>
            </div>
            <button><Search /> Tìm đồ</button>
          </form>
          {listError ? <p className="error" role="alert">{listError}</p> : listBusy ?
            <p className="muted" role="status">Đang tải danh mục…</p> :
            !result.items.length ? <p className="muted">Không tìm thấy thiết bị phù hợp.</p> :
              <ul className="results">
                {result.items.map(item => (
                  <li key={item.id}>
                    <button type="button" className="result" aria-pressed={selectedId === item.id} onClick={() => select(item.id)}>
                      <strong>{item.name}</strong><small>{item.categoryName} · {item.unitCount} đơn vị</small>
                    </button>
                  </li>
                ))}
              </ul>}
          {!listBusy && totalPages > 1 && <div className="pagination">
            <button type="button" className="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Trước</button>
            <span>Trang {page}/{totalPages}</span>
            <button type="button" className="secondary" disabled={page >= totalPages} onClick={() => setPage(page + 1)}>Sau</button>
          </div>}
        </section>
        <div className="detail-area">
          {editor?.kind === 'model' ? <ModelForm categories={categories} save={saveModel} onCancel={() => setEditor(null)} /> :
            editor?.kind === 'unit' && current ? <UnitForm key={editor.unit?.id ?? 'new'} modelName={current.name} unit={editor.unit}
              save={saveUnit} onCancel={() => setEditor(null)} /> :
              detailError ? <div className="panel stack"><p className="error" role="alert">{detailError}</p><button type="button" className="secondary" onClick={() => { setDetailError(''); setRefresh(value => value + 1) }}>Thử lại</button></div> :
                current ? <ItemDetail item={current} manager={manager} user={user} inventory={inventory}
                  onChanged={() => setRefresh(value => value + 1)}
                  onExpired={onExpired} onRequests={onRequests} onWaitlist={onWaitlist} Availability={Availability}
                  onEdit={unit => setEditor({ kind: 'unit', unit })} onAdd={() => setEditor({ kind: 'unit' })} /> :
                  selectedId ? <div className="skeleton" role="status" aria-label="Đang tải chi tiết" style={{ minHeight: 320 }} /> :
                    <Empty icon={PackageSearch}>Chọn một mẫu ở danh mục để xem chi tiết, lịch và phụ kiện.</Empty>}
        </div>
      </div>
    </>
  )
}
