import { useEffect } from 'react'

export default function Pagination({ page, pageSize = 20, total = 0, onPage }) {
  const pages = Math.max(1, Math.ceil(total / pageSize))
  useEffect(() => {
    if (page > pages) onPage(pages)
  }, [page, pages, onPage])
  if (!total) return null
  return <nav className="pagination" aria-label="Phân trang">
    <button type="button" className="secondary" aria-label="Trang trước" disabled={page <= 1} onClick={() => onPage(page - 1)}>Trước</button>
    <span role="status" aria-live="polite">Trang {Math.min(page, pages)}/{pages} · {total} kết quả</span>
    <button type="button" className="secondary" aria-label="Trang sau" disabled={page >= pages} onClick={() => onPage(page + 1)}>Sau</button>
  </nav>
}
