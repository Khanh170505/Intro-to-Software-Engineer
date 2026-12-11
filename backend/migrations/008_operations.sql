ALTER TABLE notifications ADD COLUMN IF NOT EXISTS read_at timestamptz;
CREATE INDEX IF NOT EXISTS notifications_unread_idx ON notifications(user_id,id DESC) WHERE read_at IS NULL;

CREATE TABLE IF NOT EXISTS audit_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_id integer REFERENCES users(id),
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id text NOT NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS audit_events_entity_idx ON audit_events(entity_type,entity_id,id DESC);

CREATE OR REPLACE FUNCTION record_business_audit() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE previous_row jsonb; next_row jsonb; identifier text;
BEGIN
  IF TG_OP<>'INSERT' THEN previous_row=to_jsonb(OLD); END IF;
  IF TG_OP<>'DELETE' THEN next_row=to_jsonb(NEW); END IF;
  IF TG_OP='UPDATE' AND previous_row=next_row THEN RETURN NEW; END IF;
  identifier=COALESCE(next_row->>'id',previous_row->>'id',next_row->>'loan_id',previous_row->>'loan_id',
    COALESCE(next_row->>'kit_unit_id',previous_row->>'kit_unit_id')||':'||
    COALESCE(next_row->>'component_unit_id',previous_row->>'component_unit_id'),
    COALESCE(next_row->>'item_model_id',previous_row->>'item_model_id')||':'||
    COALESCE(next_row->>'tag_id',previous_row->>'tag_id'));
  INSERT INTO audit_events(actor_id,action,entity_type,entity_id,details)
    VALUES(NULLIF(current_setting('campusshare.actor_id',true),'')::int,TG_OP,TG_TABLE_NAME,identifier,
      jsonb_build_object('before',previous_row,'after',next_row));
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;

DO $$
DECLARE name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['item_models','inventory_units','unit_accessories','kit_components',
    'borrow_requests','reservations','loans','inspections','penalties','incidents','repair_events',
    'borrow_policies','loan_renewals','waitlist_entries','waitlist_offers','task_tags','item_model_tags']
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS business_audit ON %I',name);
    EXECUTE format('CREATE TRIGGER business_audit AFTER INSERT OR UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION record_business_audit()',name);
  END LOOP;
END $$;

CREATE TABLE IF NOT EXISTS outbox_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_type text NOT NULL DEFAULT 'IN_APP_NOTIFICATION' CHECK(event_type='IN_APP_NOTIFICATION'),
  dedupe_key text NOT NULL UNIQUE,
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  attempts integer NOT NULL DEFAULT 0 CHECK(attempts>=0),
  next_attempt_at timestamptz DEFAULT CURRENT_TIMESTAMP,
  processed_at timestamptz,
  last_error text
);
CREATE INDEX IF NOT EXISTS outbox_pending_idx ON outbox_events(next_attempt_at,id) WHERE processed_at IS NULL;
