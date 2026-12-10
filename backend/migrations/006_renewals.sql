CREATE TABLE loan_renewals (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  loan_id integer NOT NULL REFERENCES loans(id),
  current_due_at timestamptz NOT NULL,
  due_at timestamptz NOT NULL CHECK (due_at > current_due_at),
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
  reason text,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  decided_at timestamptz,
  decided_by integer REFERENCES users(id),
  policy_snapshot jsonb,
  CHECK ((status = 'PENDING' AND decided_at IS NULL AND decided_by IS NULL)
    OR (status <> 'PENDING' AND decided_at IS NOT NULL AND decided_by IS NOT NULL)),
  CHECK (status <> 'REJECTED' OR length(btrim(reason)) > 0)
);

CREATE UNIQUE INDEX loan_renewals_one_pending_idx ON loan_renewals (loan_id) WHERE status = 'PENDING';
CREATE INDEX loan_renewals_loan_idx ON loan_renewals (loan_id, id DESC);
