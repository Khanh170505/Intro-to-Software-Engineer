import { HttpError, notFound } from '../http.js'
import { dayMs } from './loan-policy.js'

const loanQuery = `SELECT l.id, l.request_id AS "requestId", l.student_id AS "studentId",
  l.checked_out_at AS "checkedOutAt", l.due_at AS "dueAt", l.returned_at AS "returnedAt",
  l.closed_at AS "closedAt", l.outcome, u.code AS "unitCode", m.name AS "itemName", s.display_name AS "studentName",
  CASE WHEN l.closed_at IS NOT NULL THEN l.outcome WHEN l.due_at < $1 THEN 'OVERDUE'
    WHEN l.due_at <= $1::timestamptz + interval '24 hours' THEN 'DUE_SOON' ELSE 'OPEN' END AS status,
  CASE WHEN p.loan_id IS NULL THEN NULL ELSE json_build_object(
    'lateAmountVnd', p.late_amount_vnd, 'replacementRequired', p.replacement_required,
    'replacementAmountVnd', p.replacement_amount_vnd, 'reason', p.reason,
    'collectedAt', p.collected_at, 'collectedBy', collector.display_name) END AS penalty,
  COALESCE((
    SELECT json_agg(json_build_object('kind', i.kind, 'condition', i.condition, 'notes', i.notes,
      'recordedAt', i.recorded_at, 'recordedBy', recorder.display_name, 'functionalTest', i.functional_test,
      'lines', COALESCE((SELECT json_agg(json_build_object('accessoryId', il.accessory_id, 'name', il.accessory_name,
         'expectedQuantity', il.expected_quantity, 'actualQuantity', il.actual_quantity, 'damaged', il.damaged)
         ORDER BY il.accessory_id) FROM inspection_lines il WHERE il.inspection_id = i.id), '[]'::json),
      'photoIds', COALESCE((SELECT json_agg(ph.id ORDER BY ph.id) FROM inspection_photos ph
        WHERE ph.inspection_id = i.id), '[]'::json)) ORDER BY i.recorded_at, i.id)
    FROM inspections i JOIN users recorder ON recorder.id = i.recorded_by WHERE i.loan_id = l.id
  ), '[]'::json) AS inspections,
  COALESCE((SELECT json_agg(json_build_object('id', x.id, 'requestedDueAt', x.requested_due_at,
    'previousDueAt', x.previous_due_at, 'status', x.status, 'decisionReason', x.decision_reason,
    'createdAt', x.created_at) ORDER BY x.id) FROM extension_requests x WHERE x.loan_id = l.id), '[]'::json) AS extensions,
  COALESCE((SELECT json_agg(json_build_object('id', d.id, 'description', d.description, 'status', d.status,
    'createdAt', d.created_at) ORDER BY d.id) FROM incidents d WHERE d.loan_id = l.id), '[]'::json) AS incidents
  FROM loans l JOIN inventory_units u ON u.id = l.unit_id JOIN item_models m ON m.id = u.item_model_id
  JOIN users s ON s.id = l.student_id
  LEFT JOIN penalties p ON p.loan_id = l.id LEFT JOIN users collector ON collector.id = p.collected_by`

export async function listLoans(client, now, studentId = null, overdueOnly = false) {
  const { rows } = await client.query(loanQuery +
    ` WHERE ($2::int IS NULL OR l.student_id = $2)
      AND (NOT $3::boolean OR (l.closed_at IS NULL AND l.due_at < $1))
      ORDER BY l.id DESC`, [new Date(now), studentId, overdueOnly])
  return rows
}

export async function getLoan(client, id, now) {
  const { rows: [loan] } = await client.query(loanQuery + ' WHERE l.id = $2', [new Date(now), id])
  return loan
}

export async function lockLoan(client, id) {
  const { rows: [loan] } = await client.query('SELECT * FROM loans WHERE id = $1 FOR UPDATE', [id])
  if (!loan) notFound('Không tìm thấy lượt mượn.')
  return loan
}

export async function requireNoOverdue(client, studentId, now) {
  const { rowCount } = await client.query(
    'SELECT 1 FROM loans WHERE student_id = $1 AND closed_at IS NULL AND due_at < $2 LIMIT 1',
    [studentId, new Date(now)],
  )
  if (rowCount) throw new HttpError(409, 'ACCOUNT_OVERDUE', 'Tài khoản đang có đồ quá hạn. Hoàn tất lượt quá hạn trước khi mượn thêm.')
}

export async function activeLoan(client, unitId) {
  // Tính cả lượt mượn của bộ chứa thiết bị này và lượt mượn của thành phần nếu thiết bị là một bộ.
  const { rows: [loan] } = await client.query(
    `SELECT due_at FROM loans WHERE closed_at IS NULL AND (unit_id = $1
       OR unit_id IN (SELECT kit_unit_id FROM kit_components WHERE component_unit_id = $1)
       OR unit_id IN (SELECT component_unit_id FROM kit_components WHERE kit_unit_id = $1))
     ORDER BY due_at LIMIT 1`, [unitId],
  )
  return loan
}

export async function loanSummary(client, now) {
  const { rows: [summary] } = await client.query(
    `SELECT count(*)::int AS total, count(*) FILTER (WHERE closed_at IS NULL)::int AS open,
      count(*) FILTER (WHERE closed_at IS NULL AND due_at < $1)::int AS overdue,
      count(*) FILTER (WHERE closed_at IS NULL AND due_at >= $1 AND due_at <= $2)::int AS "dueSoon",
      count(*) FILTER (WHERE outcome = 'RETURNED')::int AS returned,
      count(*) FILTER (WHERE outcome = 'LOST')::int AS lost FROM loans`, [new Date(now), new Date(now + dayMs)],
  )
  return summary
}
