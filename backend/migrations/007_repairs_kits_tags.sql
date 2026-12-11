-- Tuần 7: báo hỏng và sửa chữa, mượn theo bộ, gợi ý theo nhu cầu.
CREATE TABLE IF NOT EXISTS incidents (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  unit_id integer NOT NULL REFERENCES inventory_units(id),
  loan_id integer REFERENCES loans(id),
  reported_by integer NOT NULL REFERENCES users(id),
  description text NOT NULL CHECK (length(btrim(description)) > 0),
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'IN_REPAIR', 'RESOLVED', 'WRITTEN_OFF')),
  created_at timestamptz NOT NULL,
  closed_at timestamptz
);
CREATE INDEX IF NOT EXISTS incidents_unit_idx ON incidents (unit_id, id DESC);
CREATE INDEX IF NOT EXISTS incidents_open_idx ON incidents (status) WHERE status IN ('OPEN', 'IN_REPAIR');

CREATE TABLE IF NOT EXISTS repair_events (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  incident_id integer REFERENCES incidents(id),
  unit_id integer NOT NULL REFERENCES inventory_units(id),
  action text NOT NULL CHECK (action IN ('REPORTED', 'START_REPAIR', 'NOTE', 'COMPLETE', 'WRITE_OFF')),
  notes text NOT NULL DEFAULT '',
  cost_vnd integer CHECK (cost_vnd >= 0),
  recorded_by integer NOT NULL REFERENCES users(id),
  recorded_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS repair_events_unit_idx ON repair_events (unit_id, id DESC);

ALTER TABLE inspection_photos ADD COLUMN IF NOT EXISTS incident_id integer REFERENCES incidents(id);
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'inspection_photos'::regclass
      AND conname = 'inspection_photos_single_owner') THEN
    ALTER TABLE inspection_photos ADD CONSTRAINT inspection_photos_single_owner
      CHECK (inspection_id IS NULL OR incident_id IS NULL);
  END IF;
END $$;
DROP INDEX IF EXISTS inspection_photos_expiry_idx;
CREATE INDEX IF NOT EXISTS inspection_photos_expiry_idx ON inspection_photos (uploaded_at)
  WHERE inspection_id IS NULL AND incident_id IS NULL;

CREATE TABLE IF NOT EXISTS kit_components (
  kit_unit_id integer NOT NULL REFERENCES inventory_units(id) ON DELETE CASCADE,
  component_unit_id integer NOT NULL REFERENCES inventory_units(id),
  PRIMARY KEY (kit_unit_id, component_unit_id),
  CHECK (kit_unit_id <> component_unit_id)
);
CREATE INDEX IF NOT EXISTS kit_components_component_idx ON kit_components (component_unit_id);

-- Lịch giữ của một bộ tự sinh lịch giữ con cho từng thành phần. Ràng buộc chống chồng lịch
-- áp dụng cho cả lịch con nên duyệt bộ sẽ thất bại nếu một thành phần đã bị giữ.
ALTER TABLE reservations ADD COLUMN IF NOT EXISTS parent_reservation_id integer REFERENCES reservations(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS reservations_parent_idx ON reservations (parent_reservation_id) WHERE parent_reservation_id IS NOT NULL;

CREATE OR REPLACE FUNCTION sync_kit_reservations() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.parent_reservation_id IS NOT NULL THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.unit_id IS DISTINCT FROM OLD.unit_id THEN
    DELETE FROM reservations WHERE parent_reservation_id = NEW.id;
  END IF;
  IF TG_OP = 'INSERT' OR NEW.unit_id IS DISTINCT FROM OLD.unit_id THEN
    INSERT INTO reservations (unit_id, slot, status, expires_at, parent_reservation_id)
    SELECT k.component_unit_id, NEW.slot, NEW.status, NEW.expires_at, NEW.id
    FROM kit_components k WHERE k.kit_unit_id = NEW.unit_id ORDER BY k.component_unit_id;
  ELSE
    UPDATE reservations SET slot = NEW.slot, status = NEW.status, expires_at = NEW.expires_at
    WHERE parent_reservation_id = NEW.id;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS reservations_kit_sync ON reservations;
CREATE TRIGGER reservations_kit_sync AFTER INSERT OR UPDATE ON reservations
  FOR EACH ROW EXECUTE FUNCTION sync_kit_reservations();

CREATE TABLE IF NOT EXISTS task_tags (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL UNIQUE CHECK (length(btrim(name)) > 0)
);

CREATE TABLE IF NOT EXISTS item_model_tags (
  item_model_id integer NOT NULL REFERENCES item_models(id) ON DELETE CASCADE,
  tag_id integer NOT NULL REFERENCES task_tags(id) ON DELETE CASCADE,
  PRIMARY KEY (item_model_id, tag_id)
);

-- Preserve the checklist ownership and component snapshots for kit returns.
ALTER TABLE inspection_lines ADD COLUMN IF NOT EXISTS source_unit_id integer REFERENCES inventory_units(id);
ALTER TABLE inspection_lines ADD COLUMN IF NOT EXISTS component_unit_id integer REFERENCES inventory_units(id);

-- Older kit snapshots encoded the component ID in the synthetic checklist ID.
-- Recover ownership from the saved snapshot, even if the live accessory or its
-- name has since been removed/changed. New snapshots already carry these IDs.
UPDATE inspection_lines line SET component_unit_id=unit.id,source_unit_id=unit.id
FROM inventory_units unit
WHERE line.component_unit_id IS NULL AND line.accessory_id::bigint=1000000000::bigint+unit.id
  AND left(line.accessory_name,char_length('Thành phần '))='Thành phần ';
UPDATE inspection_lines line SET source_unit_id=presence.component_unit_id
FROM inspection_lines presence
WHERE line.source_unit_id IS NULL AND line.component_unit_id IS NULL
  AND line.inspection_id=presence.inspection_id AND presence.component_unit_id IS NOT NULL
  AND strpos(line.accessory_name,substring(presence.accessory_name FROM char_length('Thành phần ')+1)||' · ')=1;
UPDATE inspection_lines line SET source_unit_id=accessory.unit_id
FROM unit_accessories accessory WHERE line.source_unit_id IS NULL AND line.accessory_id=accessory.id;
UPDATE inspection_lines line SET source_unit_id=loan.unit_id
FROM inspections inspection JOIN loans loan ON loan.id=inspection.loan_id
WHERE line.source_unit_id IS NULL AND line.inspection_id=inspection.id;

-- A fulfilled legacy entry is history, not a new live offer. Older deployments
-- permitted several fulfilled records for the same student and time interval.
DO $$
DECLARE status_check record;
BEGIN
  FOR status_check IN SELECT conname FROM pg_constraint
    WHERE conrelid='waitlist_entries'::regclass AND contype='c'
      AND position('status' IN pg_get_constraintdef(oid))>0
  LOOP
    EXECUTE format('ALTER TABLE waitlist_entries DROP CONSTRAINT %I',status_check.conname);
  END LOOP;
END $$;
ALTER TABLE waitlist_entries ADD CONSTRAINT waitlist_entries_status_check
  CHECK (status IN ('WAITING','OFFERED','ACCEPTED','DECLINED','CANCELLED','EXPIRED','FULFILLED'));
