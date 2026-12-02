ALTER TABLE borrow_requests
  ADD COLUMN replaces_request_id integer UNIQUE REFERENCES borrow_requests(id),
  ADD COLUMN previous_unit_id integer REFERENCES inventory_units(id),
  ADD COLUMN original_pickup_at timestamptz;

CREATE TABLE loans (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  request_id integer NOT NULL UNIQUE REFERENCES borrow_requests(id),
  unit_id integer NOT NULL REFERENCES inventory_units(id),
  student_id integer NOT NULL REFERENCES users(id),
  checked_out_at timestamptz NOT NULL,
  due_at timestamptz NOT NULL CHECK (due_at > checked_out_at),
  returned_at timestamptz,
  closed_at timestamptz,
  outcome text CHECK (outcome IN ('RETURNED', 'LOST')),
  CHECK ((closed_at IS NULL AND outcome IS NULL AND returned_at IS NULL)
    OR (closed_at IS NOT NULL AND closed_at >= checked_out_at AND outcome IS NOT NULL AND (
      (outcome = 'RETURNED' AND returned_at IS NOT NULL AND returned_at = closed_at)
      OR (outcome = 'LOST' AND returned_at IS NULL)
    )))
);

CREATE UNIQUE INDEX loans_one_open_per_unit_idx ON loans (unit_id) WHERE closed_at IS NULL;
CREATE INDEX loans_student_idx ON loans (student_id, id DESC);
CREATE INDEX loans_open_due_idx ON loans (due_at) WHERE closed_at IS NULL;

CREATE TABLE inspections (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  loan_id integer NOT NULL REFERENCES loans(id),
  kind text NOT NULL CHECK (kind IN ('CHECKOUT', 'RETURN')),
  recorded_by integer NOT NULL REFERENCES users(id),
  recorded_at timestamptz NOT NULL,
  condition text NOT NULL CHECK (condition IN ('GOOD', 'WORN', 'DAMAGED', 'LOST')),
  notes text NOT NULL DEFAULT '',
  functional_test boolean NOT NULL DEFAULT false,
  UNIQUE (loan_id, kind)
);

CREATE TABLE inspection_lines (
  inspection_id integer NOT NULL REFERENCES inspections(id),
  accessory_id integer NOT NULL,
  accessory_name text NOT NULL,
  expected_quantity integer NOT NULL CHECK (expected_quantity >= 0),
  actual_quantity integer NOT NULL CHECK (actual_quantity BETWEEN 0 AND expected_quantity),
  damaged boolean NOT NULL,
  PRIMARY KEY (inspection_id, accessory_id)
);

CREATE TABLE inspection_photos (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  uploaded_by integer NOT NULL REFERENCES users(id),
  inspection_id integer REFERENCES inspections(id),
  media_type text NOT NULL CHECK (media_type IN ('image/jpeg', 'image/png', 'image/webp')),
  content bytea NOT NULL CHECK (octet_length(content) BETWEEN 1 AND 5242880),
  uploaded_at timestamptz NOT NULL
);

CREATE INDEX inspection_photos_inspection_idx ON inspection_photos (inspection_id);
CREATE INDEX inspection_photos_expiry_idx ON inspection_photos (uploaded_at) WHERE inspection_id IS NULL;

CREATE TABLE penalties (
  loan_id integer PRIMARY KEY REFERENCES loans(id),
  late_amount_vnd integer NOT NULL CHECK (late_amount_vnd BETWEEN 0 AND 30000),
  replacement_required boolean NOT NULL DEFAULT false,
  replacement_amount_vnd integer CHECK (replacement_amount_vnd > 0),
  reason text,
  recorded_by integer NOT NULL REFERENCES users(id),
  recorded_at timestamptz NOT NULL,
  collected_by integer REFERENCES users(id),
  collected_at timestamptz,
  CHECK ((collected_at IS NULL) = (collected_by IS NULL))
);
