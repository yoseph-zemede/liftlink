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
`;
