-- Tuần 7: báo hỏng và sửa chữa, mượn theo bộ, gợi ý theo nhu cầu.
CREATE TABLE incidents (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  unit_id integer NOT NULL REFERENCES inventory_units(id),
  loan_id integer REFERENCES loans(id),
  reported_by integer NOT NULL REFERENCES users(id),
  description text NOT NULL CHECK (length(btrim(description)) > 0),
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'IN_REPAIR', 'RESOLVED', 'WRITTEN_OFF')),
  created_at timestamptz NOT NULL,
  closed_at timestamptz
);
CREATE INDEX incidents_unit_idx ON incidents (unit_id, id DESC);
CREATE INDEX incidents_open_idx ON incidents (status) WHERE status IN ('OPEN', 'IN_REPAIR');

CREATE TABLE repair_events (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  incident_id integer REFERENCES incidents(id),
  unit_id integer NOT NULL REFERENCES inventory_units(id),
  action text NOT NULL CHECK (action IN ('REPORTED', 'START_REPAIR', 'NOTE', 'COMPLETE', 'WRITE_OFF')),
  notes text NOT NULL DEFAULT '',
  cost_vnd integer CHECK (cost_vnd >= 0),
  recorded_by integer NOT NULL REFERENCES users(id),
  recorded_at timestamptz NOT NULL
);
CREATE INDEX repair_events_unit_idx ON repair_events (unit_id, id DESC);

ALTER TABLE inspection_photos ADD COLUMN incident_id integer REFERENCES incidents(id);
ALTER TABLE inspection_photos ADD CONSTRAINT inspection_photos_single_owner
  CHECK (inspection_id IS NULL OR incident_id IS NULL);
DROP INDEX inspection_photos_expiry_idx;
CREATE INDEX inspection_photos_expiry_idx ON inspection_photos (uploaded_at)
  WHERE inspection_id IS NULL AND incident_id IS NULL;

CREATE TABLE kit_components (
  kit_unit_id integer NOT NULL REFERENCES inventory_units(id) ON DELETE CASCADE,
  component_unit_id integer NOT NULL REFERENCES inventory_units(id),
  PRIMARY KEY (kit_unit_id, component_unit_id),
  CHECK (kit_unit_id <> component_unit_id)
);
CREATE INDEX kit_components_component_idx ON kit_components (component_unit_id);

-- Lịch giữ của một bộ tự sinh lịch giữ con cho từng thành phần. Ràng buộc chống chồng lịch
-- áp dụng cho cả lịch con nên duyệt bộ sẽ thất bại nếu một thành phần đã bị giữ.
ALTER TABLE reservations ADD COLUMN parent_reservation_id integer REFERENCES reservations(id) ON DELETE CASCADE;
CREATE INDEX reservations_parent_idx ON reservations (parent_reservation_id) WHERE parent_reservation_id IS NOT NULL;

CREATE FUNCTION sync_kit_reservations() RETURNS trigger LANGUAGE plpgsql AS $$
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

CREATE TRIGGER reservations_kit_sync AFTER INSERT OR UPDATE ON reservations
  FOR EACH ROW EXECUTE FUNCTION sync_kit_reservations();

CREATE TABLE task_tags (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL UNIQUE CHECK (length(btrim(name)) > 0)
);

CREATE TABLE item_model_tags (
  item_model_id integer NOT NULL REFERENCES item_models(id) ON DELETE CASCADE,
  tag_id integer NOT NULL REFERENCES task_tags(id) ON DELETE CASCADE,
  PRIMARY KEY (item_model_id, tag_id)
);
