-- Tuần 5–6: quy định mượn cấu hình được, danh sách chờ, lời mời giữ chỗ tạm và gia hạn.
CREATE TABLE lending_policy (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  max_active_items integer NOT NULL DEFAULT 2 CHECK (max_active_items BETWEEN 1 AND 20),
  max_loan_hours integer NOT NULL DEFAULT 72 CHECK (max_loan_hours BETWEEN 1 AND 720),
  max_extensions integer NOT NULL DEFAULT 1 CHECK (max_extensions BETWEEN 0 AND 5),
  max_extension_hours integer NOT NULL DEFAULT 48 CHECK (max_extension_hours BETWEEN 1 AND 720),
  block_when_overdue boolean NOT NULL DEFAULT true,
  pickup_window_minutes integer NOT NULL DEFAULT 30 CHECK (pickup_window_minutes BETWEEN 5 AND 240),
  offer_pickup_window_minutes integer NOT NULL DEFAULT 60 CHECK (offer_pickup_window_minutes BETWEEN 5 AND 240),
  offer_response_hours integer NOT NULL DEFAULT 24 CHECK (offer_response_hours BETWEEN 1 AND 168),
  updated_by integer REFERENCES users(id),
  updated_at timestamptz
);
INSERT INTO lending_policy DEFAULT VALUES;

-- Thời lượng tối đa giờ do lending_policy quyết định thay cho hằng số 72 giờ.
ALTER TABLE borrow_requests DROP CONSTRAINT borrow_requests_check;
ALTER TABLE borrow_requests ADD CONSTRAINT borrow_requests_range_check CHECK (due_at > pickup_at);
ALTER TABLE borrow_requests ADD COLUMN policy_snapshot jsonb;

CREATE TABLE waitlist_entries (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  student_id integer NOT NULL REFERENCES users(id),
  item_model_id integer NOT NULL REFERENCES item_models(id),
  pickup_at timestamptz NOT NULL,
  due_at timestamptz NOT NULL CHECK (due_at > pickup_at),
  status text NOT NULL DEFAULT 'ACTIVE'
    CHECK (status IN ('ACTIVE', 'OFFERED', 'FULFILLED', 'CANCELLED', 'DECLINED', 'EXPIRED')),
  created_at timestamptz NOT NULL,
  closed_at timestamptz
);
CREATE UNIQUE INDEX waitlist_entries_active_idx ON waitlist_entries (student_id, item_model_id, pickup_at, due_at)
  WHERE status IN ('ACTIVE', 'OFFERED');
CREATE INDEX waitlist_entries_queue_idx ON waitlist_entries (item_model_id, created_at, id) WHERE status = 'ACTIVE';

CREATE TABLE waitlist_offers (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  entry_id integer NOT NULL REFERENCES waitlist_entries(id),
  unit_id integer NOT NULL REFERENCES inventory_units(id),
  reservation_id integer NOT NULL UNIQUE REFERENCES reservations(id),
  pickup_at timestamptz NOT NULL,
  due_at timestamptz NOT NULL CHECK (due_at > pickup_at),
  shifted boolean NOT NULL DEFAULT false,
  respond_by timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'OFFERED' CHECK (status IN ('OFFERED', 'ACCEPTED', 'DECLINED', 'EXPIRED', 'REVOKED')),
  request_id integer UNIQUE REFERENCES borrow_requests(id),
  created_at timestamptz NOT NULL,
  responded_at timestamptz
);
-- Mỗi mục chờ chỉ có một lời mời còn hiệu lực, chặn xử lý lặp khi tác vụ chạy chồng.
CREATE UNIQUE INDEX waitlist_offers_open_idx ON waitlist_offers (entry_id) WHERE status IN ('OFFERED', 'ACCEPTED');

ALTER TABLE borrow_requests ADD COLUMN waitlist_offer_id integer UNIQUE REFERENCES waitlist_offers(id);

ALTER TABLE notifications ALTER COLUMN request_id DROP NOT NULL;
ALTER TABLE notifications ADD COLUMN waitlist_offer_id integer REFERENCES waitlist_offers(id);
ALTER TABLE notifications ADD CONSTRAINT notifications_subject_check
  CHECK (request_id IS NOT NULL OR waitlist_offer_id IS NOT NULL);

CREATE TABLE extension_requests (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  loan_id integer NOT NULL REFERENCES loans(id),
  student_id integer NOT NULL REFERENCES users(id),
  previous_due_at timestamptz NOT NULL,
  requested_due_at timestamptz NOT NULL CHECK (requested_due_at > previous_due_at),
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED')),
  decision_reason text,
  decided_by integer REFERENCES users(id),
  decided_at timestamptz,
  created_at timestamptz NOT NULL
);
CREATE UNIQUE INDEX extension_requests_pending_idx ON extension_requests (loan_id) WHERE status = 'PENDING';
CREATE INDEX extension_requests_status_idx ON extension_requests (status, id DESC);
