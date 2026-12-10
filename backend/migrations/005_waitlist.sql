CREATE TABLE waitlist_entries (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  student_id integer NOT NULL REFERENCES users(id),
  item_model_id integer NOT NULL REFERENCES item_models(id),
  pickup_at timestamptz NOT NULL,
  due_at timestamptz NOT NULL CHECK (due_at > pickup_at),
  status text NOT NULL DEFAULT 'WAITING'
    CHECK (status IN ('WAITING', 'OFFERED', 'ACCEPTED', 'DECLINED', 'CANCELLED', 'EXPIRED')),
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX waitlist_active_duplicate_idx
  ON waitlist_entries (student_id, item_model_id, pickup_at, due_at)
  WHERE status IN ('WAITING', 'OFFERED', 'ACCEPTED');
CREATE INDEX waitlist_fifo_idx ON waitlist_entries(created_at, id) WHERE status = 'WAITING';

CREATE TABLE waitlist_offers (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  entry_id integer NOT NULL REFERENCES waitlist_entries(id),
  reservation_id integer NOT NULL UNIQUE REFERENCES reservations(id),
  request_id integer UNIQUE REFERENCES borrow_requests(id),
  pickup_at timestamptz NOT NULL,
  due_at timestamptz NOT NULL CHECK (due_at > pickup_at),
  reply_by timestamptz NOT NULL CHECK (reply_by = pickup_at - interval '24 hours'),
  status text NOT NULL DEFAULT 'OFFERED'
    CHECK (status IN ('OFFERED', 'ACCEPTED', 'DECLINED', 'CANCELLED', 'EXPIRED', 'REVOKED')),
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX waitlist_one_live_offer_idx ON waitlist_offers(entry_id)
  WHERE status IN ('OFFERED', 'ACCEPTED');
CREATE INDEX waitlist_offer_expiry_idx ON waitlist_offers(reply_by) WHERE status = 'OFFERED';

ALTER TABLE notifications ALTER COLUMN request_id DROP NOT NULL;
ALTER TABLE notifications ADD COLUMN entry_id integer REFERENCES waitlist_entries(id);
ALTER TABLE notifications ADD COLUMN offer_id integer REFERENCES waitlist_offers(id);
ALTER TABLE notifications ADD COLUMN payload jsonb NOT NULL DEFAULT '{}'::jsonb;
