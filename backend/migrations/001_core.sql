CREATE TABLE users (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email text NOT NULL UNIQUE CHECK (email = lower(email)),
  display_name text NOT NULL CHECK (length(btrim(display_name)) > 0),
  password_hash text NOT NULL,
  role text NOT NULL CHECK (role IN ('STUDENT', 'MANAGER')),
  active boolean NOT NULL DEFAULT true
);

CREATE TABLE sessions (
  token_hash text PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf_token text NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX sessions_expiry_idx ON sessions (expires_at);

CREATE TABLE categories (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  slug text NOT NULL UNIQUE,
  name text NOT NULL CHECK (length(btrim(name)) > 0)
);

CREATE TABLE item_models (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  category_id integer NOT NULL REFERENCES categories(id),
  name text NOT NULL CHECK (length(btrim(name)) > 0),
  guide text NOT NULL DEFAULT '',
  UNIQUE (category_id, name)
);

CREATE TABLE inventory_units (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  item_model_id integer NOT NULL REFERENCES item_models(id),
  code text NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9][A-Z0-9_-]{0,39}$'),
  condition text NOT NULL DEFAULT 'GOOD' CHECK (condition IN ('GOOD', 'WORN', 'DAMAGED', 'MISSING')),
  maintenance_status text NOT NULL DEFAULT 'READY'
    CHECK (maintenance_status IN ('READY', 'NEEDS_INSPECTION', 'IN_REPAIR', 'ARCHIVED'))
);

CREATE INDEX inventory_units_model_idx ON inventory_units (item_model_id);

CREATE TABLE unit_accessories (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  unit_id integer NOT NULL REFERENCES inventory_units(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(btrim(name)) > 0),
  expected_quantity integer NOT NULL CHECK (expected_quantity > 0),
  UNIQUE (unit_id, name)
);
