import { expireReservationsInTransaction } from '../borrowing/borrowing.js'
import { transaction } from '../db/db.js'
import { dayMs } from './loan-policy.js'
import { runWaitlistMaintenance } from '../waitlist/waitlist.js'
import { queueNotification, runOutbox } from '../operations/outbox.js'
import { asSystem } from '../operations/context.js'

export async function runLoanMaintenance(pool, now = Date.now()) {
  return asSystem(async () => {
    const count = await transaction(pool, async client => {
      await expireReservationsInTransaction(client, now)
      const { rows } = await client.query(
        `SELECT request_id,student_id,due_at,
           CASE WHEN due_at<$1 THEN 'LOAN_OVERDUE' ELSE 'LOAN_DUE_SOON' END AS kind,
           extract(epoch FROM due_at)::text AS due_epoch
         FROM loans WHERE closed_at IS NULL AND due_at<=$2`,
        [new Date(now), new Date(now + dayMs)],
      )
      let queued = 0
      for (const row of rows) if (await queueNotification(client, {
        userId: row.student_id, requestId: row.request_id, type: row.kind,
        dedupeKey: row.kind + ':' + row.request_id + ':' + row.due_epoch, createdAt: new Date(now).toISOString(),
      })) queued++
      await client.query('DELETE FROM inspection_photos WHERE inspection_id IS NULL AND incident_id IS NULL AND uploaded_at <= $1', [new Date(now - dayMs)])
      return queued
    })
    await runWaitlistMaintenance(pool, now)
    await runOutbox(pool, now)
    return count
  })
}
