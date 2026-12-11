// The two PR branches implemented weeks 5–6 independently. Keep the target's
// canonical schema while preserving incoming deployments' records in archives.
export async function prepareLegacyUpgrades(client, done) {
  if (!done.has('004_waitlist_policy.sql') || done.has('004_policies.sql')) return false
  await client.query(`ALTER TABLE waitlist_offers RENAME TO legacy_waitlist_offers;
    ALTER TABLE waitlist_entries RENAME TO legacy_waitlist_entries;
    ALTER TABLE borrow_requests RENAME COLUMN policy_snapshot TO legacy_policy_snapshot;
    ALTER TABLE borrow_requests RENAME COLUMN waitlist_offer_id TO legacy_waitlist_offer_id;
    ALTER TABLE borrow_requests RENAME CONSTRAINT borrow_requests_range_check TO borrow_requests_check;
    ALTER TABLE notifications DROP CONSTRAINT notifications_subject_check;
    ALTER TABLE notifications RENAME COLUMN waitlist_offer_id TO legacy_waitlist_offer_id`)
  return true
}

export async function restoreLegacyUpgrades(client) {
  await client.query(`UPDATE borrow_policies p SET
      max_active_loans=l.max_active_items, max_loan_hours=l.max_loan_hours,
      max_renewals=l.max_extensions, block_overdue=l.block_when_overdue,
      updated_by=l.updated_by, updated_at=COALESCE(l.updated_at,p.updated_at)
    FROM lending_policy l WHERE p.id=1;
    UPDATE borrow_requests SET policy_snapshot=legacy_policy_snapshot || jsonb_build_object(
      'maxActiveLoans',legacy_policy_snapshot->'maxActiveItems',
      'maxRenewals',legacy_policy_snapshot->'maxExtensions',
      'blockOverdue',legacy_policy_snapshot->'blockWhenOverdue','version',1)
    WHERE legacy_policy_snapshot IS NOT NULL;
    WITH mapped AS (
      SELECT e.*, CASE e.status WHEN 'ACTIVE' THEN 'WAITING' WHEN 'FULFILLED' THEN
        CASE WHEN EXISTS (SELECT 1 FROM legacy_waitlist_offers o JOIN borrow_requests r ON r.id=o.request_id
          WHERE o.entry_id=e.id AND o.status='ACCEPTED' AND r.status='PENDING')
        THEN 'ACCEPTED' ELSE 'FULFILLED' END ELSE e.status END AS canonical_status
      FROM legacy_waitlist_entries e
    ), ranked AS (
      SELECT *, row_number() OVER (PARTITION BY student_id,item_model_id,pickup_at,due_at
        ORDER BY CASE WHEN canonical_status IN ('WAITING','OFFERED') THEN 0
          WHEN canonical_status='ACCEPTED' THEN 1 ELSE 2 END,created_at DESC,id DESC) AS live_rank
      FROM mapped
    ) INSERT INTO waitlist_entries(id,student_id,item_model_id,pickup_at,due_at,status,created_at)
      OVERRIDING SYSTEM VALUE
      SELECT id,student_id,item_model_id,pickup_at,due_at,
        CASE WHEN canonical_status='ACCEPTED' AND live_rank>1 THEN 'FULFILLED' ELSE canonical_status END,created_at
      FROM ranked ORDER BY id;
    INSERT INTO waitlist_offers(id,entry_id,reservation_id,request_id,pickup_at,due_at,reply_by,status,created_at)
      OVERRIDING SYSTEM VALUE
      SELECT id,entry_id,reservation_id,request_id,pickup_at,due_at,pickup_at-interval '24 hours',status,created_at
      FROM legacy_waitlist_offers ORDER BY id;
    UPDATE reservations s SET expires_at=o.reply_by FROM waitlist_offers o
      WHERE o.reservation_id=s.id AND o.status='OFFERED' AND s.status='HELD';
    UPDATE notifications n SET offer_id=o.id,entry_id=o.entry_id,
      payload=jsonb_build_object('pickupAt',o.pickup_at,'dueAt',o.due_at,'replyBy',o.reply_by,
        'unitCode',u.code,'itemName',m.name)
      FROM waitlist_offers o JOIN reservations s ON s.id=o.reservation_id
      JOIN inventory_units u ON u.id=s.unit_id JOIN item_models m ON m.id=u.item_model_id
      WHERE n.legacy_waitlist_offer_id=o.id;
    INSERT INTO loan_renewals(id,loan_id,current_due_at,due_at,status,reason,created_at,decided_at,decided_by)
      OVERRIDING SYSTEM VALUE
      SELECT id,loan_id,previous_due_at,requested_due_at,status,decision_reason,created_at,decided_at,decided_by
      FROM extension_requests WHERE status<>'CANCELLED' ORDER BY id`)
  // Cancelled legacy extension records stay in extension_requests verbatim;
  // the canonical model deliberately has no fabricated decision or actor.
  for (const table of ['waitlist_entries', 'waitlist_offers', 'loan_renewals']) {
    await client.query(`SELECT setval(pg_get_serial_sequence($1,'id'),COALESCE(max(id),1),count(*)>0) FROM ${table}`, [table])
  }
}
