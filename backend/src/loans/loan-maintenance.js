import { expireReservations } from '../borrowing/borrowing.js'
import { transaction } from '../db/db.js'
import { dayMs } from './loan-policy.js'
import { reviewWaitlist } from '../waitlist/waitlist.js'

export async function runLoanMaintenance(pool, now = Date.now()) {
  // Hết hạn lời mời, giải phóng giữ chỗ và chuyển lượt cho người chờ kế tiếp.
  await reviewWaitlist(pool, now)
  return transaction(pool, async client => {
    await expireReservations(client, now)
    const result = await client.query(
      `WITH upcoming AS (
         SELECT request_id, student_id, due_at, CASE WHEN due_at < $1 THEN 'LOAN_OVERDUE' ELSE 'LOAN_DUE_SOON' END AS kind
         FROM loans WHERE closed_at IS NULL AND due_at <= $2
       ) INSERT INTO notifications (request_id, user_id, type, dedupe_key, created_at)
       SELECT request_id, student_id, kind, kind || ':' || request_id || ':' || extract(epoch FROM due_at), $1 FROM upcoming
       ON CONFLICT (dedupe_key) DO NOTHING`,
      [new Date(now), new Date(now + dayMs)],
    )
    await client.query('DELETE FROM inspection_photos WHERE inspection_id IS NULL AND incident_id IS NULL AND uploaded_at <= $1', [new Date(now - dayMs)])
    return result.rowCount
  })
}
