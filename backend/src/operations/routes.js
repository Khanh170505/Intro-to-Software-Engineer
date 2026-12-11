import { Router } from 'express'
import { transaction } from '../db/db.js'
import { invalid, notFound, positiveInt, text } from '../http.js'
import { pagination, paginatedQuery } from '../pagination.js'
import { retryOutbox } from './outbox.js'

const outboxColumns = `e.id,e.event_type AS "eventType",e.dedupe_key AS "dedupeKey",
  e.created_at AS "createdAt",e.attempts,e.next_attempt_at AS "nextAttemptAt",
  e.processed_at AS "processedAt",e.last_error AS "lastError",
  e.payload->>'type' AS "notificationType",e.payload->>'requestId' AS "requestId",
  CASE WHEN e.processed_at IS NOT NULL THEN 'PROCESSED'
    WHEN e.attempts>0 THEN 'FAILED' ELSE 'PENDING' END AS status`

export function createOperations(pool, auth, options = {}) {
  const router = Router()
  const manager = [auth.requireSession, auth.requireManager]
  const clock = options.clock ?? Date.now

  router.get('/admin/audit-events', ...manager, async (request, response) => {
    const { entityType, entityId, action, actorId } = request.query
    if (action !== undefined && !['INSERT', 'UPDATE', 'DELETE', 'RETRY'].includes(action)) invalid('Thao tác nhật ký không hợp lệ.')
    const params = [entityType === undefined ? null : text(entityType, 'Loại hồ sơ', 80),
      entityId === undefined ? null : text(entityId, 'Mã hồ sơ', 80), action ?? null,
      actorId === undefined ? null : positiveInt(actorId)]
    response.json(await paginatedQuery(pool,
      `SELECT e.id,e.actor_id AS "actorId",COALESCE(u.display_name,'Hệ thống') AS "actorName",
        e.action,e.entity_type AS "entityType",e.entity_id AS "entityId",e.details,e.created_at AS "createdAt"
       FROM audit_events e LEFT JOIN users u ON u.id=e.actor_id
       WHERE ($1::text IS NULL OR e.entity_type=$1) AND ($2::text IS NULL OR e.entity_id=$2)
         AND ($3::text IS NULL OR e.action=$3) AND ($4::int IS NULL OR e.actor_id=$4)`,
      params, pagination(request.query)))
  })

  router.get('/admin/outbox-events', ...manager, async (request, response) => {
    const status = request.query.status
    if (status !== undefined && !['ALL', 'PENDING', 'FAILED', 'PROCESSED'].includes(status)) invalid('Trạng thái thông báo không hợp lệ.')
    response.json(await paginatedQuery(pool, 'SELECT ' + outboxColumns + ' FROM outbox_events e', [],
      pagination(request.query), { statuses: !status || status === 'ALL' ? null : [status] }))
  })

  router.post('/admin/outbox-events/:id/retry', ...manager, auth.requireCsrf, async (request, response) => {
    const id = positiveInt(request.params.id, 'Mã thông báo', Number.MAX_SAFE_INTEGER)
    const result = await transaction(pool, async client => {
      const event = await retryOutbox(client, id, clock())
      if (!event) notFound('Không tìm thấy thông báo đã xếp hàng.')
      await client.query(`INSERT INTO audit_events(actor_id,action,entity_type,entity_id,details)
        VALUES($1,'RETRY','outbox_events',$2,$3)`,
      [request.auth.id, String(id), { processed: Boolean(event.processed_at), attempts: event.attempts }])
      return (await client.query('SELECT ' + outboxColumns + ' FROM outbox_events e WHERE e.id=$1', [id])).rows[0]
    })
    response.json(result)
  })

  return router
}
