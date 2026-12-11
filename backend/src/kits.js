// Kits contain physical units, never other kits. Reservations are expanded by
// the database trigger; these predicates apply the same resource set to reads.
export function resourceIdsSql(unit) {
  return `SELECT (${unit})::int UNION SELECT component_unit_id FROM kit_components WHERE kit_unit_id=(${unit})`
}

export function componentsUnreadySql(unit) {
  return `EXISTS (SELECT 1 FROM kit_components kc JOIN inventory_units component ON component.id=kc.component_unit_id
    WHERE kc.kit_unit_id=(${unit}) AND (component.maintenance_status<>'READY' OR component.condition NOT IN ('GOOD','WORN')))`
}

export function loanResourcesSql(unit) {
  return `l.unit_id IN (${resourceIdsSql(unit)}) OR EXISTS (SELECT 1 FROM kit_components lc
    WHERE lc.kit_unit_id=l.unit_id AND lc.component_unit_id IN (${resourceIdsSql(unit)}))`
}

export function overdueSql(unit, now) {
  return `EXISTS (SELECT 1 FROM loans l WHERE l.closed_at IS NULL AND l.due_at<${now} AND (${loanResourcesSql(unit)}))`
}

export function loanConflictSql(unit, now, pickup = now) {
  return `EXISTS (SELECT 1 FROM loans l WHERE l.closed_at IS NULL AND (l.due_at<${now} OR l.due_at>${pickup})
    AND (${loanResourcesSql(unit)}))`
}

export function reservedSql(unit, from, to, excludeReservation = 'NULL') {
  return `EXISTS (SELECT 1 FROM reservations s WHERE s.unit_id IN (${resourceIdsSql(unit)})
    AND s.status IN ('CONFIRMED','HELD') AND s.slot && tstzrange(${from},${to},'[)')
    AND (${excludeReservation}::int IS NULL OR (s.id<>${excludeReservation} AND s.parent_reservation_id IS DISTINCT FROM ${excludeReservation}::int)))`
}

export async function lockResources(client, unit) {
  return (await client.query(`SELECT id, condition, maintenance_status FROM inventory_units
    WHERE id IN (${resourceIdsSql('$1')}) ORDER BY id FOR NO KEY UPDATE`, [unit])).rows
}
