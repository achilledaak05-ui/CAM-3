CREATE TABLE IF NOT EXISTS app_users (
  id text PRIMARY KEY,
  username text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  role text NOT NULL CHECK (role IN ('admin_general', 'pasteur', 'assistante', 'tresorier', 'responsable', 'resp_financier', 'auditeur')),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS app_users_username_lower_unique
  ON app_users (lower(username));

CREATE TABLE IF NOT EXISTS members (
  id text PRIMARY KEY,
  last_name text NOT NULL,
  first_names text NOT NULL,
  phone text NOT NULL DEFAULT '',
  email text NOT NULL DEFAULT '',
  address text NOT NULL DEFAULT '',
  department text NOT NULL DEFAULT '',
  birth_date date,
  notes text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'actif',
  created_at timestamptz NOT NULL DEFAULT now()
);


CREATE TABLE IF NOT EXISTS member_accounts (
  id text PRIMARY KEY,
  member_id text NOT NULL UNIQUE
    REFERENCES members(id) ON DELETE CASCADE,
  username text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  last_login timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS member_accounts_username_lower_unique
  ON member_accounts (lower(username));


CREATE TABLE IF NOT EXISTS membership_requests (
  id text PRIMARY KEY,
  last_name text NOT NULL,
  first_names text NOT NULL,
  phone text NOT NULL,
  email text NOT NULL DEFAULT '',
  address text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'en attente' CHECK (status IN ('en attente', 'acceptée', 'refusée')),
  member_id text REFERENCES members(id),
  reviewed_by text REFERENCES app_users(id),
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS membership_requests_status_created_idx
  ON membership_requests (status, created_at DESC);

CREATE TABLE IF NOT EXISTS events (
  id text PRIMARY KEY,
  title text NOT NULL,
  event_type text NOT NULL DEFAULT '',
  event_date date NOT NULL,
  event_time text NOT NULL DEFAULT '',
  venue text NOT NULL DEFAULT '',
  description text NOT NULL DEFAULT '',
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS attendance (
  id text PRIMARY KEY,
  event_id text NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  member_id text REFERENCES members(id) ON DELETE SET NULL,
  category text NOT NULL CHECK (category IN ('Membre', 'Invité(e)')),
  guest_last_name text NOT NULL DEFAULT '',
  guest_first_names text NOT NULL DEFAULT '',
  phone text NOT NULL DEFAULT '',
  email text NOT NULL DEFAULT '',
  address text NOT NULL DEFAULT '',
  checked_in_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((category = 'Membre' AND member_id IS NOT NULL) OR
         (category = 'Invité(e)' AND member_id IS NULL AND guest_last_name <> '' AND guest_first_names <> '' AND phone <> ''))
);

CREATE UNIQUE INDEX IF NOT EXISTS attendance_member_event_unique
  ON attendance (event_id, member_id) WHERE member_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS attendance_guest_event_phone_unique
  ON attendance (event_id, regexp_replace(phone, '[^0-9]', '', 'g'))
  WHERE member_id IS NULL;

CREATE TABLE IF NOT EXISTS event_registrations (
  id text PRIMARY KEY,
  event_id text NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  member_id text NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  registered_at timestamptz NOT NULL DEFAULT now(),
  present_at timestamptz,
  UNIQUE (event_id, member_id)
);

CREATE TABLE IF NOT EXISTS audit_log (
  id bigserial PRIMARY KEY,
  actor_id text REFERENCES app_users(id),
  action text NOT NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
