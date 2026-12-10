import { useState } from 'react'
import { Save, Scale } from 'lucide-react'
import { localDateTime } from '../../shared/lib/borrowing-labels.js'
import { useMutation, useResource } from '../../shared/lib/hooks.js'
import { Loading, PageTitle } from '../../shared/ui/common.jsx'

const fields = [
  ['maxActiveItems', 'Số món tối đa mỗi sinh viên', 'Tính gộp đơn đã duyệt và lượt đang mượn', 1, 20],
  ['maxLoanHours', 'Thời lượng tối đa mỗi lượt (giờ)', 'Áp dụng khi gửi yêu cầu, đăng ký chờ và lập đơn tại quầy', 1, 720],
  ['maxExtensions', 'Số lần gia hạn mỗi lượt', '0 để tắt gia hạn', 0, 5],
  ['maxExtensionHours', 'Số giờ tối đa mỗi lần gia hạn', 'Tính từ hạn trả hiện tại', 1, 720],
  ['pickupWindowMinutes', 'Khung đến lấy của đơn thường (phút)', 'Giới hạn thêm bởi giờ đóng quầy và hạn trả', 5, 240],
  ['offerPickupWindowMinutes', 'Khung đến lấy của đơn từ lời mời chờ (phút)', 'Thường dài hơn đơn thường', 5, 240],
  ['offerResponseHours', 'Hạn phản hồi lời mời trước giờ nhận (giờ)', 'Ví dụ 24 giờ trước giờ nhận', 1, 168],
]

export default function Policy({ user, onExpired }) {
  const { data, error: loadError, reload } = useResource('/policy', onExpired)
  const { run, busy, error } = useMutation(user, onExpired)
  const [notice, setNotice] = useState('')

  async function save(event) {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    const body = Object.fromEntries(fields.map(([key]) => [key, Number(values.get(key))]))
    body.blockWhenOverdue = values.has('blockWhenOverdue')
    if (await run('/admin/policy', { method: 'PATCH', body })) {
      setNotice('Đã lưu quy định. Quy định mới áp dụng cho các quyết định từ bây giờ; đơn đã duyệt giữ bản ghi quy định lúc duyệt.')
      reload()
    }
  }

  return (
    <>
      <PageTitle eyebrow="Quản trị" title="Quy định mượn" description="Quy định hiển thị cho sinh viên và được dùng để chặn thao tác kèm thông báo rõ ràng. Giờ quầy và mức phạt trả muộn theo quy định đã duyệt và không đổi ở đây." />
      {(loadError || error) && <p className="error" role="alert">{loadError || error}</p>}
      {notice && <p className="notice" role="status">{notice}</p>}
      {!data ? <Loading /> : <form className="panel stack" onSubmit={save} key={data.updatedAt ?? 'initial'}>
        <h2 className="row"><Scale size={18} /> Thông số</h2>
        <div className="form-grid">
          {fields.map(([key, label, hint, min, max]) => (
            <label key={key}>{label}
              <input type="number" name={key} min={min} max={max} step="1" required defaultValue={data[key]} />
              <small>{hint}</small>
            </label>
          ))}
        </div>
        <label className="check"><input type="checkbox" name="blockWhenOverdue" defaultChecked={data.blockWhenOverdue} />
          Tạm dừng tạo và duyệt đơn mới khi sinh viên còn đồ quá hạn</label>
        {data.updatedAt && <small>Cập nhật lần cuối {localDateTime(data.updatedAt)}</small>}
        <button disabled={busy} style={{ justifySelf: 'start' }}><Save /> Lưu quy định</button>
      </form>}
    </>
  )
}
