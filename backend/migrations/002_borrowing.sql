CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA public;

CREATE TABLE borrow_requests (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  student_id integer NOT NULL REFERENCES users(id),
  unit_id integer NOT NULL REFERENCES inventory_units(id),
  pickup_at timestamptz NOT NULL,
  due_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', 'EXPIRED', 'CHECKED_OUT', 'RETURNED')),
  pickup_location text,
  decision_reason text,
  decided_by integer REFERENCES users(id),
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (due_at > pickup_at AND due_at - pickup_at <= interval '72 hours')
);

CREATE INDEX borrow_requests_student_idx ON borrow_requests (student_id, id DESC);
CREATE INDEX borrow_requests_status_idx ON borrow_requests (status, id DESC);
CREATE UNIQUE INDEX borrow_requests_active_duplicate_idx
  ON borrow_requests (student_id, unit_id, pickup_at, due_at)
  WHERE status IN ('PENDING', 'APPROVED', 'CHECKED_OUT');

CREATE TABLE reservations (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  unit_id integer NOT NULL REFERENCES inventory_units(id),
  request_id integer UNIQUE REFERENCES borrow_requests(id),
  slot tstzrange NOT NULL,
  status text NOT NULL CHECK (status IN ('CONFIRMED', 'HELD', 'RELEASED')),
  expires_at timestamptz,
  CHECK (NOT isempty(slot) AND lower(slot) IS NOT NULL AND upper(slot) IS NOT NULL
    AND lower_inc(slot) AND NOT upper_inc(slot)),
  CONSTRAINT reservations_no_overlap EXCLUDE USING gist
    (unit_id public.gist_int4_ops WITH =, slot WITH &&)
    WHERE (status IN ('CONFIRMED', 'HELD'))
);

CREATE INDEX reservations_expiry_idx ON reservations (expires_at)
  WHERE status = 'CONFIRMED' AND expires_at IS NOT NULL;

CREATE TABLE notifications (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users(id),
  request_id integer NOT NULL REFERENCES borrow_requests(id),
  type text NOT NULL,
  dedupe_key text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX notifications_user_idx ON notifications (user_id, id DESC);
