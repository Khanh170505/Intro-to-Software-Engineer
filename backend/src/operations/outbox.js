import { transaction } from '../db/db.js'
import { lockWaitlistScheduler } from '../waitlist/waitlist.js'

async function deliver(client, event, now) {
  await client.query('SAVEPOINT deliver_notification')
  try {
    const data = event.payload
    await client.query(`INSERT INTO notifications(user_id,request_id,entry_id,offer_id,type,dedupe_key,payload,created_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(dedupe_key) DO NOTHING`,
    [data.userId, data.requestId ?? null, data.entryId ?? null, data.offerId ?? null,
      data.type, event.dedupe_key, data.payload ?? {}, data.createdAt ?? event.created_at])
    await client.query(`UPDATE outbox_events SET attempts=attempts+1,processed_at=$2,next_attempt_at=NULL,last_error=NULL
      WHERE id=$1`, [event.id, new Date(now)])
    await client.query('RELEASE SAVEPOINT deliver_notification')
    return true
  } catch (error) {
    await client.query('ROLLBACK TO SAVEPOINT deliver_notification')
    const delay = Math.min(3600000, 60000 * 2 ** Math.min(event.attempts, 6))
    await client.query(`UPDATE outbox_events SET attempts=attempts+1,last_error=$2,next_attempt_at=$3 WHERE id=$1`,
      [event.id, String(error.code ?? error.name).slice(0, 100), new Date(now + delay)])
    await client.query('RELEASE SAVEPOINT deliver_notification')
    return false
  }
}

// Call within the transaction that commits the business decision. A savepoint
// keeps failed delivery retryable without losing the decision or queued event.
export async function queueNotification(client, data) {
  const { rows: [event] } = await client.query(`INSERT INTO outbox_events(dedupe_key,payload,created_at,next_attempt_at)
    VALUES($1,$2,$3,$3) ON CONFLICT(dedupe_key) DO NOTHING RETURNING *`,
  [data.dedupeKey, data, data.createdAt ? new Date(data.createdAt) : new Date()])
  if (event) await deliver(client, event, Date.now())
  return Boolean(event)
}

export async function runOutbox(pool, now = Date.now()) {
  return transaction(pool, async client => {
    // Same order as notification-producing borrowing/return/waitlist actions.
    await lockWaitlistScheduler(client)
    const { rows } = await client.query(`SELECT * FROM outbox_events
      WHERE processed_at IS NULL AND next_attempt_at<=$1 ORDER BY id LIMIT 100 FOR UPDATE SKIP LOCKED`, [new Date(now)])
    let processed = 0
    for (const event of rows) if (await deliver(client, event, now)) processed++
    return { attempted: rows.length, processed }
  })
}

export async function retryOutbox(client, id, now = Date.now()) {
  await lockWaitlistScheduler(client)
  const { rows: [event] } = await client.query('SELECT * FROM outbox_events WHERE id=$1 FOR UPDATE', [id])
  if (!event) return null
  if (!event.processed_at) await deliver(client, event, now)
  return (await client.query('SELECT * FROM outbox_events WHERE id=$1', [id])).rows[0]
}
