import { Router } from 'express'
import { componentsUnreadySql, overdueSql, reservedSql } from './kits.js'
import { borrowingRange } from './borrowing/borrowing-policy.js'
import { expireReservations } from './borrowing/borrowing.js'
import { transaction } from './db/db.js'
import { invalid, notFound, object, positiveInt, text } from './http.js'
import { getPolicy } from './policy/policy.js'
import { runWaitlistMaintenance } from './waitlist/waitlist.js'
import { paginatedQuery, pagination } from './pagination.js'

export function createRecommendations(pool, auth, options = {}) {
  const router = Router()
  const clock = options.clock ?? Date.now
  const manager = [auth.requireSession, auth.requireManager, auth.requireCsrf]

  router.get('/tags', auth.requireSession, async (request, response) => {
    response.json(await paginatedQuery(pool,
      `SELECT t.id, t.name, (SELECT count(*)::int FROM item_model_tags mt WHERE mt.tag_id = t.id) AS "itemCount"
       FROM task_tags t`, [], pagination(request.query), { orderBy: 'name ASC,id ASC' },
    ))
  })

  router.post('/admin/tags', ...manager, async (request, response) => {
    const name = text(object(request.body).name, 'Tên nhu cầu', 60)
    const tag = await transaction(pool, async client => {
      const { rows: [created] } = await client.query('INSERT INTO task_tags (name) VALUES ($1) RETURNING id, name', [name])
      return created
    })
    response.status(201).json(tag)
  })

  router.put('/admin/items/:id/tags', ...manager, async (request, response) => {
    const modelId = positiveInt(request.params.id)
    const { tagIds } = object(request.body)
    if (!Array.isArray(tagIds) || tagIds.length > 20) invalid('Danh sách nhu cầu không hợp lệ.')
    const ids = [...new Set(tagIds.map(id => positiveInt(id, 'Nhu cầu')))]
    const tags = await transaction(pool, async client => {
      const { rows: [model] } = await client.query('SELECT id FROM item_models WHERE id = $1 FOR UPDATE', [modelId])
      if (!model) notFound('Không tìm thấy mẫu đồ.')
      await client.query('DELETE FROM item_model_tags WHERE item_model_id = $1', [modelId])
      if (ids.length) {
        await client.query(
          'INSERT INTO item_model_tags (item_model_id, tag_id) SELECT $1, unnest($2::int[])', [modelId, ids],
        )
      }
      const { rows } = await client.query(
        `SELECT t.id, t.name FROM item_model_tags mt JOIN task_tags t ON t.id = mt.tag_id
         WHERE mt.item_model_id = $1 ORDER BY t.name`, [modelId],
      )
      return rows
    })
    response.json({ itemId: modelId, tags })
  })

  // Gợi ý mẫu đồ theo nhu cầu, chỉ liệt kê các đơn vị còn lịch trong khoảng sinh viên đã chọn.
  router.get('/recommendations', auth.requireSession, async (request, response) => {
    const paging = pagination(request.query)
    const tagId = positiveInt(request.query.tagId, 'Nhu cầu')
    const now = clock()
    const { pickup, due } = borrowingRange(request.query, now, await getPolicy(pool, options))
    if (options.afterRelease) await options.afterRelease()
    else {
      await expireReservations(pool, clock())
      await runWaitlistMaintenance(pool, clock)
    }
    const page = await paginatedQuery(pool,
      `SELECT m.id, m.name, m.guide, c.name AS "categoryName",
         json_agg(json_build_object('id', u.id, 'code', u.code) ORDER BY u.code) AS units
       FROM item_model_tags mt JOIN item_models m ON m.id = mt.item_model_id
       JOIN categories c ON c.id = m.category_id JOIN inventory_units u ON u.item_model_id = m.id
       WHERE mt.tag_id = $1 AND u.maintenance_status = 'READY' AND u.condition IN ('GOOD', 'WORN')
         AND NOT ${componentsUnreadySql('u.id')} AND NOT ${overdueSql('u.id', '$4')} AND NOT ${reservedSql('u.id', '$2', '$3')}
       GROUP BY m.id, c.name`, [tagId, pickup, due, new Date(now)], paging, { orderBy: 'name ASC,id ASC' },
    )
    response.json({ tagId, pickupAt: pickup, dueAt: due, ...page })
  })

  return router
}
