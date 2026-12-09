// Idempotent PostgreSQL schema, applied on start (and on each cold start on Vercel).
export const SCHEMA_SQL = `
-- LiftLink schema (PostgreSQL 13+). Idempotent: safe to run on every start.

CREATE TABLE IF NOT EXISTS users (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  telegram_id  bigint UNIQUE NOT NULL,
  first_name   text NOT NULL,
  username     text,
  language     text NOT NULL DEFAULT 'en',
  unit         text NOT NULL DEFAULT 'kg' CHECK (unit IN ('kg', 'lb')),
  week_start   smallint NOT NULL DEFAULT 1 CHECK (week_start IN (0, 1)),
  created_at   timestamptz NOT NULL DEFAULT now()
);

-- A trainer creates a link with an invite token; the trainee fills trainee_id on accept.
CREATE TABLE IF NOT EXISTS coach_links (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trainer_id         uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  trainee_id         uuid REFERENCES users(id) ON DELETE CASCADE,
  invite_token       text UNIQUE NOT NULL,
  status             text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'ended')),
  can_view_workouts  boolean NOT NULL DEFAULT true,
  can_view_body      boolean NOT NULL DEFAULT false,
  can_view_photos    boolean NOT NULL DEFAULT false,
  created_at         timestamptz NOT NULL DEFAULT now(),
  accepted_at        timestamptz,
  UNIQUE (trainer_id, trainee_id),
  CHECK (trainee_id IS NULL OR trainee_id <> trainer_id)
);
CREATE INDEX IF NOT EXISTS coach_links_trainee_idx ON coach_links (trainee_id) WHERE status = 'active';

-- owner_id NULL = global catalogue entry; otherwise a custom exercise.
CREATE TABLE IF NOT EXISTS exercises (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id           uuid REFERENCES users(id) ON DELETE CASCADE,
  name               text NOT NULL,
  primary_muscles    text[] NOT NULL DEFAULT '{}',
  secondary_muscles  text[] NOT NULL DEFAULT '{}',
  equipment          text,
  kind               text NOT NULL DEFAULT 'weights' CHECK (kind IN ('weights', 'bodyweight', 'timed', 'cardio')),
  per_side           boolean NOT NULL DEFAULT false,
  media_url          text,
  instructions       text,
  created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS exercises_name_idx ON exercises (lower(name));

CREATE TABLE IF NOT EXISTS routines (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id           uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name               text NOT NULL,
  weekday            smallint CHECK (weekday BETWEEN 0 AND 6),   -- NULL when on a rotation or unscheduled
  rotation_order     smallint,
  assigned_by        uuid REFERENCES users(id) ON DELETE SET NULL,
  source_routine_id  uuid REFERENCES routines(id) ON DELETE SET NULL,
  notes              text,
  created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS routines_owner_idx ON routines (owner_id);

CREATE TABLE IF NOT EXISTS routine_exercises (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  routine_id          uuid NOT NULL REFERENCES routines(id) ON DELETE CASCADE,
  exercise_id         uuid NOT NULL REFERENCES exercises(id),
  position            smallint NOT NULL,
  superset_group      smallint,
  rest_seconds        integer,
  backup_exercise_id  uuid REFERENCES exercises(id),
  progression         text CHECK (progression IN ('linear', 'double', 'triple', 'time')),
  UNIQUE (routine_id, position)
);

-- Added after launch: how much weight to add when a progression rule fires.
ALTER TABLE routine_exercises ADD COLUMN IF NOT EXISTS progression_step numeric(6,2);

CREATE TABLE IF NOT EXISTS planned_sets (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  routine_exercise_id  uuid NOT NULL REFERENCES routine_exercises(id) ON DELETE CASCADE,
  set_number           smallint NOT NULL,
  set_type             text NOT NULL DEFAULT 'normal' CHECK (set_type IN ('warmup', 'normal', 'drop', 'rest_pause')),
  target_reps          smallint,
  target_seconds       integer,
  target_weight        numeric(7,2),
  target_rpe           numeric(3,1),
  UNIQUE (routine_exercise_id, set_number)
);

CREATE TABLE IF NOT EXISTS workouts (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  routine_id  uuid REFERENCES routines(id) ON DELETE SET NULL,
  name        text NOT NULL,
  started_at  timestamptz NOT NULL,
  ended_at    timestamptz NOT NULL,
  notes       text,
  backfilled  boolean NOT NULL DEFAULT false,
  client_id   text,   -- idempotency key generated on the device, so offline retries never duplicate
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, client_id)
);
CREATE INDEX IF NOT EXISTS workouts_user_started_idx ON workouts (user_id, started_at DESC);

CREATE TABLE IF NOT EXISTS workout_exercises (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workout_id            uuid NOT NULL REFERENCES workouts(id) ON DELETE CASCADE,
  exercise_id           uuid NOT NULL REFERENCES exercises(id),
  position              smallint NOT NULL,
  swapped_from_exercise uuid REFERENCES exercises(id)
);
CREATE INDEX IF NOT EXISTS workout_exercises_workout_idx ON workout_exercises (workout_id);
CREATE INDEX IF NOT EXISTS workout_exercises_exercise_idx ON workout_exercises (exercise_id);

CREATE TABLE IF NOT EXISTS sets (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workout_exercise_id  uuid NOT NULL REFERENCES workout_exercises(id) ON DELETE CASCADE,
  set_number           smallint NOT NULL,
  set_type             text NOT NULL DEFAULT 'normal' CHECK (set_type IN ('warmup', 'normal', 'drop', 'rest_pause')),
  weight               numeric(7,2),
  reps                 smallint,
  seconds              integer,
  rpe                  numeric(3,1),
  completed            boolean NOT NULL DEFAULT true
);
CREATE INDEX IF NOT EXISTS sets_we_idx ON sets (workout_exercise_id);

CREATE TABLE IF NOT EXISTS personal_records (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  exercise_id  uuid NOT NULL REFERENCES exercises(id),
  kind         text NOT NULL CHECK (kind IN ('e1rm', 'weight', 'reps', 'volume')),
  value        numeric(9,2) NOT NULL,
  workout_id   uuid NOT NULL REFERENCES workouts(id) ON DELETE CASCADE,
  achieved_at  timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS prs_user_exercise_idx ON personal_records (user_id, exercise_id, kind);

CREATE TABLE IF NOT EXISTS body_metrics (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day        date NOT NULL,
  weight_kg  numeric(5,2) NOT NULL,
  UNIQUE (user_id, day)
);

CREATE TABLE IF NOT EXISTS comments (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workout_id  uuid NOT NULL REFERENCES workouts(id) ON DELETE CASCADE,
  author_id   uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body        text NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS comments_workout_idx ON comments (workout_id, created_at);

-- Progress photos live in the database (small, resized JPEGs) because free hosts have no persistent disk.
CREATE TABLE IF NOT EXISTS progress_photos (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  taken_on    date NOT NULL,
  note        text CHECK (note IS NULL OR length(note) <= 200),
  image       bytea NOT NULL,
  thumb       bytea NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS progress_photos_user_idx ON progress_photos (user_id, taken_on DESC);

-- Rep-range progression and deload sessions.
ALTER TABLE routine_exercises ADD COLUMN IF NOT EXISTS rep_min smallint;
ALTER TABLE workouts ADD COLUMN IF NOT EXISTS deload boolean NOT NULL DEFAULT false;

-- Who a person is: member or trainer, and where they train. Everyone signs up through onboarding.
ALTER TABLE users ADD COLUMN IF NOT EXISTS is_trainer boolean NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN IF NOT EXISTS gym_name text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS location text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS onboarded_at timestamptz;
-- Anyone who already coaches people is a trainer, so earlier invites keep working.
UPDATE users SET is_trainer = true WHERE NOT is_trainer AND id IN (SELECT trainer_id FROM coach_links);

-- Exercise library: categories, descriptions, step-by-step instructions and a media file per exercise.
ALTER TABLE exercises ADD COLUMN IF NOT EXISTS category text;
ALTER TABLE exercises ADD COLUMN IF NOT EXISTS description text;
ALTER TABLE exercises ADD COLUMN IF NOT EXISTS steps text[] NOT NULL DEFAULT '{}';
ALTER TABLE exercises ADD COLUMN IF NOT EXISTS media_path text;
ALTER TABLE exercises ADD COLUMN IF NOT EXISTS source text;
ALTER TABLE exercises ADD COLUMN IF NOT EXISTS source_id text;
CREATE UNIQUE INDEX IF NOT EXISTS exercises_source_idx ON exercises (source, source_id) WHERE source IS NOT NULL;
CREATE INDEX IF NOT EXISTS exercises_category_idx ON exercises (category);

-- A member's physical profile and goals, which coaches use to plan.
CREATE TABLE IF NOT EXISTS member_profiles (
  user_id           uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  birth_date        date,
  gender            text CHECK (gender IN ('female', 'male', 'other', 'prefer_not')),
  height_cm         numeric(5,1),
  target_weight_kg  numeric(5,1),
  waist_cm          numeric(5,1),
  chest_cm          numeric(5,1),
  hips_cm           numeric(5,1),
  arm_cm            numeric(5,1),
  thigh_cm          numeric(5,1),
  body_fat_pct      numeric(4,1),
  goals             text[] NOT NULL DEFAULT '{}',
  goal_notes        text,
  experience        text CHECK (experience IN ('beginner', 'intermediate', 'advanced')),
  days_per_week     smallint CHECK (days_per_week BETWEEN 1 AND 7),
  limitations       text,
  updated_at        timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE coach_links ADD COLUMN IF NOT EXISTS can_view_profile boolean NOT NULL DEFAULT true;
ALTER TABLE users ADD COLUMN IF NOT EXISTS discoverable boolean NOT NULL DEFAULT true;

-- Direct invitations from a coach or coaching requests from a trainee on the coach_links table.
ALTER TABLE coach_links ADD COLUMN IF NOT EXISTS invited_at timestamptz;
ALTER TABLE coach_links ADD COLUMN IF NOT EXISTS responded_at timestamptz;
ALTER TABLE coach_links DROP CONSTRAINT IF EXISTS coach_links_status_check;
ALTER TABLE coach_links ADD CONSTRAINT coach_links_status_check CHECK (status IN ('pending', 'invited', 'requested', 'active', 'declined', 'ended'));

-- Coach profiles and client reviews. One review per client per coach; the server checks they were a real client.
CREATE TABLE IF NOT EXISTS coach_profiles (
  user_id            uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  full_name          text,
  bio                text,
  specializations    text[] NOT NULL DEFAULT '{}',
  expertise          text[] NOT NULL DEFAULT '{}',
  qualifications     jsonb NOT NULL DEFAULT '[]',
  years_experience   smallint,
  approach           text,
  languages          text[] NOT NULL DEFAULT '{}',
  formats            text[] NOT NULL DEFAULT '{}',
  availability       text,
  photo              bytea,
  photo_updated_at   timestamptz,
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS coach_reviews (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  coach_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client_id   uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  rating      smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
  body        text CHECK (body IS NULL OR length(body) <= 1000),
  anonymous   boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (coach_id, client_id),
  CHECK (coach_id <> client_id)
);
CREATE INDEX IF NOT EXISTS coach_reviews_coach_idx ON coach_reviews (coach_id, created_at DESC);

-- Unified profile picture on users (shared across trainer and trainee views).
ALTER TABLE users ADD COLUMN IF NOT EXISTS photo bytea;
ALTER TABLE users ADD COLUMN IF NOT EXISTS photo_updated_at timestamptz;
UPDATE users u
SET photo = cp.photo, photo_updated_at = COALESCE(cp.photo_updated_at, now())
FROM coach_profiles cp
WHERE cp.user_id = u.id AND u.photo IS NULL AND cp.photo IS NOT NULL;

-- Optional 4-digit app lock PIN (salted scrypt hash + lockout state).
ALTER TABLE users ADD COLUMN IF NOT EXISTS pin_hash text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS pin_failed_attempts integer NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS pin_locked_until timestamptz;

-- Gym name and location belong on coach_profiles rather than required for all users.
ALTER TABLE coach_profiles ADD COLUMN IF NOT EXISTS gym_name text;
ALTER TABLE coach_profiles ADD COLUMN IF NOT EXISTS location text;

-- User suspension & Admin Portal accounts + immutable audit trail.
ALTER TABLE users ADD COLUMN IF NOT EXISTS suspended boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS admin_users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL UNIQUE,
  name          text NOT NULL,
  role          text NOT NULL CHECK (role IN ('owner', 'sysadmin', 'support', 'developer')),
  password_hash text NOT NULL,
  active        boolean NOT NULL DEFAULT true,
  last_login_at timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS admin_audit_logs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id    uuid REFERENCES admin_users(id) ON DELETE SET NULL,
  admin_email text NOT NULL,
  admin_role  text NOT NULL,
  action      text NOT NULL,
  target_type text,
  target_id   text,
  details     jsonb NOT NULL DEFAULT '{}',
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS admin_audit_created_idx ON admin_audit_logs (created_at DESC);

-- Two-week free trial, paid subscriptions, admin-configurable plans, and Chapa billing.
ALTER TABLE users ADD COLUMN IF NOT EXISTS trial_started_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE users ADD COLUMN IF NOT EXISTS subscription_expires_at timestamptz;
ALTER TABLE users ADD COLUMN IF NOT EXISTS subscription_plan_name text;

CREATE TABLE IF NOT EXISTS billing_settings (
  id                       integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  trial_days               smallint NOT NULL DEFAULT 14 CHECK (trial_days BETWEEN 0 AND 365),
  enforced                 boolean NOT NULL DEFAULT true,
  chapa_mode               text NOT NULL DEFAULT 'test' CHECK (chapa_mode IN ('test', 'live')),
  chapa_public_key         text,
  chapa_secret_enc         text,
  chapa_encryption_enc     text,
  chapa_webhook_secret_enc text,
  updated_at               timestamptz NOT NULL DEFAULT now()
);
INSERT INTO billing_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS subscription_plans (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name           text NOT NULL,
  description    text,
  price          numeric(10,2) NOT NULL CHECK (price > 0),
  currency       text NOT NULL DEFAULT 'ETB',
  interval_unit  text NOT NULL CHECK (interval_unit IN ('day', 'month', 'year')),
  interval_count smallint NOT NULL DEFAULT 1 CHECK (interval_count BETWEEN 1 AND 36),
  badge          text,
  features       text[] NOT NULL DEFAULT '{}',
  active         boolean NOT NULL DEFAULT true,
  sort_order     integer NOT NULL DEFAULT 0,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

INSERT INTO subscription_plans (name, description, price, currency, interval_unit, interval_count, badge, features, sort_order)
SELECT 'Monthly Pro', 'Full access to workouts, video guides, muscle diagrams & coaching', 299.00, 'ETB', 'month', 1, NULL,
       ARRAY['Unlimited workouts & custom exercises', '18-muscle balance, fatigue & strength analytics', 'Coach sharing & routines'], 1
WHERE NOT EXISTS (SELECT 1 FROM subscription_plans);

INSERT INTO subscription_plans (name, description, price, currency, interval_unit, interval_count, badge, features, sort_order)
SELECT 'Annual Pro', 'Best value for year-round training', 2499.00, 'ETB', 'year', 1, 'Save 30%',
       ARRAY['Everything in Monthly Pro', '12 full months of access', 'Priority support'], 2
WHERE NOT EXISTS (SELECT 1 FROM subscription_plans WHERE interval_unit = 'year');

CREATE TABLE IF NOT EXISTS payments (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plan_id         uuid REFERENCES subscription_plans(id) ON DELETE SET NULL,
  plan_name       text NOT NULL,
  tx_ref          text NOT NULL UNIQUE,
  chapa_ref       text,
  amount          numeric(10,2) NOT NULL,
  currency        text NOT NULL,
  interval_unit   text NOT NULL CHECK (interval_unit IN ('day', 'month', 'year')),
  interval_count  smallint NOT NULL DEFAULT 1,
  status          text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'failed')),
  customer_email  text,
  checkout_url    text,
  payment_method  text,
  verified_at     timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS payments_user_idx ON payments (user_id, created_at DESC);

-- Verify.et support + toggleable payment gateways (Verify.et and/or Chapa).
ALTER TABLE billing_settings ADD COLUMN IF NOT EXISTS chapa_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE billing_settings ADD COLUMN IF NOT EXISTS verify_et_enabled boolean NOT NULL DEFAULT true;
ALTER TABLE billing_settings ADD COLUMN IF NOT EXISTS verify_et_api_key_enc text;
ALTER TABLE billing_settings ADD COLUMN IF NOT EXISTS verify_et_webhook_secret_enc text;
ALTER TABLE billing_settings ADD COLUMN IF NOT EXISTS verify_et_telebirr text;
ALTER TABLE billing_settings ADD COLUMN IF NOT EXISTS verify_et_cbe_account text;
ALTER TABLE billing_settings ADD COLUMN IF NOT EXISTS verify_et_account_name text;
ALTER TABLE billing_settings ADD COLUMN IF NOT EXISTS verify_et_instructions text;

ALTER TABLE payments ADD COLUMN IF NOT EXISTS provider text NOT NULL DEFAULT 'chapa';
ALTER TABLE payments ADD COLUMN IF NOT EXISTS bank text;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS external_ref text;
CREATE UNIQUE INDEX IF NOT EXISTS payments_bank_ref_paid_idx
  ON payments (lower(bank), lower(external_ref))
  WHERE status = 'paid' AND bank IS NOT NULL AND external_ref IS NOT NULL;

-- Manual payment verification queue (approve or reject when Verify.et fails).
ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_status_check;
ALTER TABLE payments ADD CONSTRAINT payments_status_check
  CHECK (status IN ('pending', 'pending_review', 'paid', 'failed', 'rejected'));
ALTER TABLE payments ADD COLUMN IF NOT EXISTS failure_reason text;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS review_note text;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS reviewed_by uuid REFERENCES admin_users(id) ON DELETE SET NULL;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS reviewed_at timestamptz;

-- Per-bank/wallet account numbers & distinct holder names for Verify.et.
ALTER TABLE billing_settings ADD COLUMN IF NOT EXISTS verify_et_accounts jsonb NOT NULL DEFAULT '[]';

-- Customer support Telegram handle and in-app feedback inbox.
ALTER TABLE billing_settings ADD COLUMN IF NOT EXISTS support_telegram_username text;

CREATE TABLE IF NOT EXISTS user_feedback (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category   text NOT NULL DEFAULT 'general' CHECK (category IN ('general', 'bug', 'feature', 'billing')),
  message    text NOT NULL,
  status     text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'read')),
  read_by    uuid REFERENCES admin_users(id) ON DELETE SET NULL,
  read_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS user_feedback_status_created_idx ON user_feedback (status, created_at DESC);
`;
