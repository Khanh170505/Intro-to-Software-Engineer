export function apiUrl(path) {
  return import.meta.env.CAMPUSSHARE_API_BASE + path
}

export async function api(path, { method = 'GET', body, csrfToken, signal } = {}) {
  const headers = { Accept: 'application/json' }
  const multipart = body instanceof FormData
  if (body !== undefined && !multipart) headers['Content-Type'] = 'application/json'
  if (csrfToken) headers['X-CSRF-Token'] = csrfToken
  let response
  try {
    response = await fetch(apiUrl(path), { method, headers, signal, body: multipart ? body : JSON.stringify(body) })
  } catch (error) {
    if (error.name === 'AbortError') throw error
    throw new Error('Không thể kết nối với API CampusShare.')
  }
  if (response.status === 204) return
  const data = await response.json().catch(() => null)
  if (!response.ok || !data) {
    const error = new Error(data?.error?.message ?? 'Máy chủ chưa sẵn sàng. Vui lòng thử lại.')
    error.status = response.status
    throw error
  }
  return data
}
