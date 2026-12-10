CREATE TABLE borrow_policies (
  id integer PRIMARY KEY CHECK (id = 1),
  max_active_loans integer NOT NULL DEFAULT 2 CHECK (max_active_loans BETWEEN 1 AND 20),
  max_loan_hours integer NOT NULL DEFAULT 72 CHECK (max_loan_hours BETWEEN 1 AND 720),
  max_renewals integer NOT NULL DEFAULT 1 CHECK (max_renewals BETWEEN 0 AND 10),
  block_overdue boolean NOT NULL DEFAULT true,
  pickup_location text CHECK (length(btrim(pickup_location)) BETWEEN 1 AND 200),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_by integer REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO borrow_policies (id) VALUES (1);

ALTER TABLE borrow_requests ADD COLUMN policy_snapshot jsonb;
ALTER TABLE borrow_requests DROP CONSTRAINT borrow_requests_check;
ALTER TABLE borrow_requests ADD CONSTRAINT borrow_requests_valid_range CHECK (due_at > pickup_at);
