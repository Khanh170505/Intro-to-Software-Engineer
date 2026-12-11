import { invalid, positiveInt } from './http.js'

export function pagination(query = {}, defaultSize = 20) {
  const page = query.page === undefined ? 1 : positiveInt(query.page, 'Trang', 100000)
  const pageSize = query.pageSize === undefined ? defaultSize : positiveInt(query.pageSize, 'Kích thước trang', 100)
  return { page, pageSize, limit: pageSize, offset: (page - 1) * pageSize }
}

export function statusFilter(query, allowed, groups = {}) {
  const status = query.status
  if (status === undefined || status === 'ALL') return null
  if (typeof status !== 'string') invalid('Trạng thái không hợp lệ.')
  if (Object.hasOwn(groups, status)) return groups[status]
  if (!allowed.includes(status)) invalid('Trạng thái không hợp lệ.')
  return [status]
}

// The base query scopes ownership and search first. Status filters apply only to
// the page and total, so badges continue to describe the complete scoped list.
export async function paginatedQuery(db, sql, params, paging, options = {}) {
  const { orderBy = 'id DESC', statuses = null } = options
  const statusParam = '$' + (params.length + 1)
  const limitParam = '$' + (params.length + 2)
  const offsetParam = '$' + (params.length + 3)
  const { rows: [result] } = await db.query(`WITH all_rows AS MATERIALIZED (${sql}),
    matched AS (SELECT * FROM all_rows WHERE ${statusParam}::text[] IS NULL
      OR to_jsonb(all_rows)->>'status'=ANY(${statusParam}::text[])),
    page_rows AS (SELECT * FROM matched ORDER BY ${orderBy} LIMIT ${limitParam} OFFSET ${offsetParam}),
    status_counts AS (SELECT to_jsonb(all_rows)->>'status' AS status,count(*)::int AS count
      FROM all_rows WHERE to_jsonb(all_rows)->>'status' IS NOT NULL GROUP BY 1)
    SELECT COALESCE((SELECT json_agg(page_rows ORDER BY ${orderBy}) FROM page_rows),'[]'::json) AS items,
      (SELECT count(*)::int FROM matched) AS total,
      COALESCE((SELECT json_object_agg(status,count) FROM status_counts),'{}'::json) AS "statusCounts",
      (SELECT count(*)::int FROM all_rows WHERE to_jsonb(all_rows) ? 'readAt'
        AND to_jsonb(all_rows)->>'readAt' IS NULL) AS "unreadCount",
      (SELECT count(*)::int FROM all_rows WHERE to_jsonb(all_rows)->>'affected'='true') AS "affectedCount"`,
  [...params, statuses, paging.limit, paging.offset])
  return { ...result, page: paging.page, pageSize: paging.pageSize }
}
