import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { randomBytes } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { z, ZodError } from 'zod';
import { config } from './config.ts';
import { pool, tx, type Db } from './db.ts';
import { notify } from './bot.ts';
import { validateInitData } from './telegram-auth.ts';
import { mimeFor, safeJoin } from './static.ts';
import { activeLink, assertCanView, HttpError, type Scope } from './access.ts';
import { registerLibraryRoutes } from './routes-library.ts';
import { registerPeopleRoutes } from './routes-people.ts';
import { registerAdminRoutes } from './routes-admin.ts';
import { loadBillingRuntime, registerBillingRoutes } from './routes-billing.ts';
import { recordTelemetry } from './admin.ts';
import { evaluateSubscriptionAccess, isSubscriptionBypassPath } from './subscription.ts';
import { canStopBeingTrainer, cleanGymName, cleanLocation, ProfileError } from './profile.ts';
import { decodeJpeg, MAX_IMAGE_BYTES, MAX_PHOTOS_PER_USER, MAX_THUMB_BYTES } from './photos.ts';
import { bestOf, detectPrs, progressByWorkout, workoutVolume, type ExerciseKind, type LoggedSet } from './training.ts';
import { computeWeekStreaks, RANGE_DAYS, summarizeMuscles, type MuscleRange, type MuscleSetRow } from './analytics.ts';
import { categoryFor, parseYouTubeId } from './exercise-import.ts';

interface User {
  id: string;
  telegram_id: number;
  first_name: string;
  username: string | null;
  language: string;
  unit: 'kg' | 'lb';
  week_start: number;
  is_trainer: boolean;
  gym_name: string | null;
  location: string | null;
  onboarded_at: string | null;
  discoverable: boolean;
  suspended?: boolean;
  has_photo: boolean;
  photo_updated_at: string | null;
  has_pin: boolean;
  trial_started_at?: string | null;
  created_at?: string | null;
  subscription_expires_at?: string | null;
  subscription_plan_name?: string | null;
}

const USER_COLUMNS = 'id, telegram_id, first_name, username, language, unit, week_start, is_trainer, gym_name, location, onboarded_at, discoverable, suspended, trial_started_at, subscription_expires_at, subscription_plan_name, created_at, (photo IS NOT NULL) AS has_photo, photo_updated_at, (pin_hash IS NOT NULL) AS has_pin';

/** Runs a profile check and turns its error into a 400 the app can show. */
function checked<T>(fn: () => T): T {
  try { return fn(); } catch (e) {
    if (e instanceof ProfileError) throw new HttpError(400, e.message);
    throw e;
  }
}

declare module 'fastify' {
  interface FastifyRequest {
    user: User;
    startParam?: string;
  }
}

// ---------- validation schemas ----------

const id = z.string().uuid();
const setType = z.enum(['warmup', 'normal', 'drop', 'rest_pause']);

const plannedSet = z.object({
  set_type: setType.default('normal'),
  target_reps: z.number().int().min(0).max(1000).nullish(),
  target_seconds: z.number().int().min(0).max(86400).nullish(),
  target_weight: z.number().min(0).max(5000).nullish(),
  target_rpe: z.number().min(1).max(10).nullish(),
});

const routineBody = z.object({
  name: z.string().trim().min(1).max(80),
  weekday: z.number().int().min(0).max(6).nullish(),
  notes: z.string().max(2000).nullish(),
  exercises: z
    .array(
      z.object({
        exercise_id: id,
        superset_group: z.number().int().nullish(),
        rest_seconds: z.number().int().min(0).max(900).nullish(),
        backup_exercise_id: id.nullish(),
        progression: z.enum(['linear', 'double', 'triple', 'time']).nullish(),
        progression_step: z.number().min(0).max(100).nullish(),
        rep_min: z.number().int().min(1).max(100).nullish(),
        sets: z.array(plannedSet).max(30).default([]),
      }),
    )
    .max(40),
});
type RoutineBody = z.infer<typeof routineBody>;

const loggedSet = z.object({
  set_type: setType.default('normal'),
  weight: z.number().min(0).max(5000).nullish(),
  reps: z.number().int().min(0).max(1000).nullish(),
  seconds: z.number().int().min(0).max(86400).nullish(),
  rpe: z.number().min(1).max(10).nullish(),
  completed: z.boolean().default(true),
});

const workoutBody = z.object({
  client_id: z.string().min(8).max(64), // generated on the device; makes offline retries idempotent
  routine_id: id.nullish(),
  name: z.string().trim().min(1).max(80),
  started_at: z.coerce.date(),
  ended_at: z.coerce.date(),
  notes: z.string().max(2000).nullish(),
  backfilled: z.boolean().default(false),
  deload: z.boolean().default(false), // a lighter session; the next one resumes from the last normal session
  exercises: z
    .array(
      z.object({
        exercise_id: id,
        swapped_from_exercise: id.nullish(),
        sets: z.array(loggedSet).min(1).max(50),
      }),
    )
    .min(1)
    .max(60),
});

// ---------- routines ----------

async function insertRoutineExercises(db: Db, routineId: string, exercises: RoutineBody['exercises']): Promise<void> {
  try {
    for (const [i, ex] of exercises.entries()) {
      const re = await db.query(
        `INSERT INTO routine_exercises (routine_id, exercise_id, position, superset_group, rest_seconds, backup_exercise_id, progression, progression_step, rep_min)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
        [routineId, ex.exercise_id, i + 1, ex.superset_group ?? null, ex.rest_seconds ?? null, ex.backup_exercise_id ?? null, ex.progression ?? null, ex.progression_step ?? null, ex.rep_min ?? null],
      );
      for (const [j, s] of ex.sets.entries()) {
        await db.query(
          `INSERT INTO planned_sets (routine_exercise_id, set_number, set_type, target_reps, target_seconds, target_weight, target_rpe)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [re.rows[0].id, j + 1, s.set_type, s.target_reps ?? null, s.target_seconds ?? null, s.target_weight ?? null, s.target_rpe ?? null],
        );
      }
    }
  } catch (e) {
    if ((e as { code?: string }).code === '23503') throw new HttpError(400, 'Unknown exercise');
    throw e;
  }
}

async function insertRoutine(
  db: Db,
  ownerId: string,
  body: RoutineBody,
  origin: { assignedBy?: string; sourceRoutineId?: string } = {},
): Promise<string> {
  const { rows } = await db.query(
    `INSERT INTO routines (owner_id, name, weekday, notes, assigned_by, source_routine_id)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [ownerId, body.name, body.weekday ?? null, body.notes ?? null, origin.assignedBy ?? null, origin.sourceRoutineId ?? null],
  );
  const routineId: string = rows[0].id;
  await insertRoutineExercises(db, routineId, body.exercises);
  return routineId;
}

const ROUTINES_SQL = `
  SELECT r.id, r.name, r.weekday, r.notes, r.assigned_by, r.source_routine_id,
    (SELECT u.first_name FROM users u WHERE u.id = r.assigned_by) AS assigned_by_name,
    COALESCE((
      SELECT json_agg(x ORDER BY x.position) FROM (
        SELECT re.id, re.exercise_id, e.name AS exercise_name, e.kind, re.position, re.superset_group,
               re.rest_seconds, re.backup_exercise_id, re.progression, re.progression_step, re.rep_min,
               COALESCE((SELECT json_agg(ps ORDER BY ps.set_number) FROM planned_sets ps WHERE ps.routine_exercise_id = re.id), '[]') AS sets
        FROM routine_exercises re JOIN exercises e ON e.id = re.exercise_id
        WHERE re.routine_id = r.id
      ) x
    ), '[]') AS exercises
  FROM routines r
  WHERE r.owner_id = $1`;

// ---------- progress readers (shared by the trainee and trainer views) ----------

async function recordsFor(uid: string) {
  const { rows } = await pool.query(
    `SELECT pr.exercise_id, e.name, pr.kind, max(pr.value) AS value, max(pr.achieved_at) AS achieved_at
     FROM personal_records pr JOIN exercises e ON e.id = pr.exercise_id
     WHERE pr.user_id = $1 GROUP BY pr.exercise_id, e.name, pr.kind ORDER BY e.name`,
    [uid],
  );
  return rows;
}

async function liftsFor(uid: string) {
  const { rows } = await pool.query(
    `SELECT e.id, e.name, e.kind, count(DISTINCT w.id)::int AS sessions, max(w.started_at) AS last_at
     FROM workout_exercises we JOIN workouts w ON w.id = we.workout_id JOIN exercises e ON e.id = we.exercise_id
     WHERE w.user_id = $1 AND e.kind IN ('weights', 'bodyweight')
     GROUP BY e.id, e.name, e.kind ORDER BY max(w.started_at) DESC LIMIT 50`,
    [uid],
  );
  return rows;
}

async function liftProgressFor(uid: string, exerciseId: string) {
  const { rows } = await pool.query(
    `SELECT w.id AS workout_id, w.started_at, s.set_type, s.weight, s.reps, s.seconds, s.completed
     FROM sets s JOIN workout_exercises we ON we.id = s.workout_exercise_id JOIN workouts w ON w.id = we.workout_id
     WHERE w.user_id = $1 AND we.exercise_id = $2 ORDER BY w.started_at, s.set_number`,
    [uid, exerciseId],
  );
  return progressByWorkout(rows);
}

async function statsFor(uid: string) {
  const [weeks, months, starts, totals] = await Promise.all([
    pool.query(
      `SELECT g::date AS week, COALESCE(c.n, 0)::int AS workouts
       FROM generate_series(date_trunc('week', now()) - interval '7 weeks', date_trunc('week', now()), interval '1 week') g
       LEFT JOIN (SELECT date_trunc('week', started_at) AS w, count(*) AS n FROM workouts WHERE user_id = $1 GROUP BY 1) c ON c.w = g
       ORDER BY g`,
      [uid],
    ),
    pool.query(
      `SELECT to_char(m, 'YYYY-MM') AS month,
              to_char(m, 'Mon') AS label,
              COALESCE(w.workouts, 0)::int AS workouts,
              COALESCE(w.minutes, 0)::int AS minutes,
              COALESCE(v.volume, 0) AS volume
       FROM generate_series(date_trunc('month', now()) - interval '11 months', date_trunc('month', now()), interval '1 month') m
       LEFT JOIN (
         SELECT date_trunc('month', started_at) AS mo,
                count(*)::int AS workouts,
                round(sum(GREATEST(0, EXTRACT(EPOCH FROM (ended_at - started_at)) / 60)))::int AS minutes
         FROM workouts WHERE user_id = $1 AND started_at >= date_trunc('month', now()) - interval '11 months'
         GROUP BY 1
       ) w ON w.mo = m
       LEFT JOIN (
         SELECT date_trunc('month', wk.started_at) AS mo,
                sum(s.weight * s.reps) AS volume
         FROM sets s
         JOIN workout_exercises we ON we.id = s.workout_exercise_id
         JOIN workouts wk ON wk.id = we.workout_id
         WHERE wk.user_id = $1 AND wk.started_at >= date_trunc('month', now()) - interval '11 months'
           AND s.completed AND s.set_type <> 'warmup'
         GROUP BY 1
       ) v ON v.mo = m
       ORDER BY m`,
      [uid],
    ),
    pool.query(`SELECT started_at FROM workouts WHERE user_id = $1`, [uid]),
    pool.query(
      `SELECT (SELECT count(*) FROM workouts WHERE user_id = $1)::int AS total_workouts,
              (SELECT count(*) FROM workouts WHERE user_id = $1 AND started_at > now() - interval '30 days')::int AS workouts_30d,
              COALESCE((SELECT round(sum(GREATEST(0, EXTRACT(EPOCH FROM (ended_at - started_at)) / 60)))::int FROM workouts WHERE user_id = $1), 0) AS total_minutes,
              COALESCE((SELECT sum(s.weight * s.reps) FROM sets s
                        JOIN workout_exercises we ON we.id = s.workout_exercise_id JOIN workouts w ON w.id = we.workout_id
                        WHERE w.user_id = $1 AND s.completed AND s.set_type <> 'warmup'), 0) AS total_volume,
              COALESCE((SELECT sum(s.weight * s.reps) FROM sets s
                        JOIN workout_exercises we ON we.id = s.workout_exercise_id JOIN workouts w ON w.id = we.workout_id
                        WHERE w.user_id = $1 AND w.started_at > now() - interval '30 days' AND s.completed AND s.set_type <> 'warmup'), 0) AS volume_30d,
              (SELECT count(*) FROM personal_records WHERE user_id = $1)::int AS pr_count`,
      [uid],
    ),
  ]);
  const streaks = computeWeekStreaks(starts.rows.map((r) => r.started_at as string | Date));
  return { weeks: weeks.rows, months: months.rows, week_streak: streaks.current, best_streak: streaks.best, ...totals.rows[0] };
}

async function musclesFor(uid: string, range: MuscleRange, includeGender: boolean) {
  const days = RANGE_DAYS[range];
  const windowDays = days == null ? null : Math.max(days, 7);
  const sql = `
    SELECT w.started_at, e.id AS exercise_id, e.name AS exercise_name,
           e.kind, e.category, e.primary_muscles, e.secondary_muscles,
           s.weight, s.reps, s.seconds
    FROM sets s
    JOIN workout_exercises we ON we.id = s.workout_exercise_id
    JOIN workouts w ON w.id = we.workout_id
    JOIN exercises e ON e.id = we.exercise_id
    WHERE w.user_id = $1 AND s.completed AND s.set_type <> 'warmup'
      ${windowDays == null ? '' : `AND w.started_at >= now() - ($2::int * interval '1 day')`}
    ORDER BY w.started_at DESC LIMIT 100000`;
  const [{ rows }, profileRow] = await Promise.all([
    pool.query(sql, windowDays == null ? [uid] : [uid, windowDays]),
    includeGender ? pool.query(`SELECT gender FROM member_profiles WHERE user_id = $1`, [uid]).then((r) => r.rows[0]) : Promise.resolve(null),
  ]);
  return { ...summarizeMuscles(rows as MuscleSetRow[], range), gender: (profileRow?.gender as string | null | undefined) ?? null };
}

// ---------- app ----------

export function buildApp(): FastifyInstance {
  const app = Fastify({ logger: true });

  // Allow empty bodies even when a client sends Content-Type: application/json (e.g. DELETE requests).
  const defaultJsonParser = app.getDefaultJsonParser('error', 'ignore');
  app.removeContentTypeParser('application/json');
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (req, body, done) => {
    const raw = typeof body === 'string' ? body : body.toString('utf8');
    if (raw.trim() === '') return done(null, undefined);
    return defaultJsonParser(req, raw, done);
  });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof ZodError) return reply.code(400).send({ error: 'Invalid input', issues: err.issues });
    if (err instanceof HttpError) return reply.code(err.status).send({ error: err.message });
    const status = (err as { statusCode?: number }).statusCode;
    if (typeof status === 'number' && status >= 400 && status < 500) {
      return reply.code(status).send({ error: err instanceof Error ? err.message : 'Request failed' });
    }
    app.log.error(err);
    return reply.code(500).send({ error: 'Something went wrong' });
  });

  app.get('/api/health', async () => ({ ok: true }));

  // Capture lightweight API latency/status telemetry for the Developer System Health view.
  app.addHook('onResponse', async (req, reply) => {
    if (req.url.startsWith('/api/')) {
      recordTelemetry(req.method, req.url, reply.statusCode, reply.elapsedTime);
    }
  });

  // Every user /api route requires a valid Telegram identity (admin and webhook routes handle their own verification).
  app.addHook('preHandler', async (req) => {
    if (
      !req.url.startsWith('/api/')
      || req.url === '/api/health'
      || req.url.startsWith('/api/admin/')
      || req.url === '/api/admin'
      || req.url.startsWith('/api/webhooks/')
    ) return;

    let tg: { id: number; first_name: string; username?: string; language_code?: string };
    const devUser = req.headers['x-dev-user'];
    // Requests that came through a tunnel or proxy carry forwarding headers. Never honour the dev
    // shortcut for them, even if ALLOW_DEV_AUTH was left on, or anyone with the ngrok URL could sign in as anyone.
    const viaProxy = Boolean(req.headers['x-forwarded-for'] || req.headers['x-forwarded-host']);
    if (config.allowDevAuth && !viaProxy && typeof devUser === 'string' && /^\d+$/.test(devUser)) {
      tg = { id: Number(devUser), first_name: `Dev ${devUser}` };
    } else {
      const header = req.headers.authorization ?? '';
      if (!header.startsWith('tma ')) throw new HttpError(401, 'Missing Telegram credentials');
      try {
        const v = validateInitData(header.slice(4), config.botToken);
        tg = v.user;
        req.startParam = v.startParam;
      } catch {
        throw new HttpError(401, 'Invalid Telegram credentials');
      }
    }

    const { rows } = await pool.query(
      `INSERT INTO users (telegram_id, first_name, username, language)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (telegram_id) DO UPDATE SET first_name = EXCLUDED.first_name, username = EXCLUDED.username
       RETURNING ${USER_COLUMNS}`,
      [tg.id, tg.first_name, tg.username ?? null, tg.language_code ?? 'en'],
    );
    req.user = rows[0];
    if (req.user.suspended) throw new HttpError(403, 'This account has been suspended. Contact support.');

    if (!isSubscriptionBypassPath(req.url)) {
      const rt = await loadBillingRuntime();
      const access = evaluateSubscriptionAccess(req.user, { trial_days: rt.trial_days, enforced: rt.enforced });
      if (!access.access_allowed) {
        throw new HttpError(402, `Your ${access.trial_days}-day free trial has ended. Subscribe to continue using LiftLink.`);
      }
    }
  });

  // ----- profile -----

  app.get('/api/me', async (req) => {
    const [{ rows }, rt] = await Promise.all([
      pool.query(
        `SELECT (SELECT count(*) FROM coach_links WHERE trainer_id = $1 AND status = 'active')::int AS clients,
                (SELECT count(*) FROM coach_links WHERE trainee_id = $1 AND status = 'active')::int AS trainers,
                (SELECT count(*) FROM coach_links WHERE trainee_id = $1 AND status = 'invited')::int AS invitations,
                (SELECT count(*) FROM coach_links WHERE trainer_id = $1 AND status = 'requested')::int AS coach_requests,
                EXISTS (SELECT 1 FROM member_profiles WHERE user_id = $1) AS has_profile`,
        [req.user.id],
      ),
      loadBillingRuntime(),
    ]);
    return {
      user: req.user,
      ...rows[0],
      startParam: req.startParam ?? null,
      support_telegram_username: rt.support_telegram_username || null,
      subscription: evaluateSubscriptionAccess(req.user, { trial_days: rt.trial_days, enforced: rt.enforced }),
    };
  });

  // In-app user feedback saved straight to the admin inbox (never forwarded to Telegram support).
  app.get('/api/feedback', async (req) => {
    const { rows } = await pool.query(
      `SELECT id, category, message, status, created_at
       FROM user_feedback WHERE user_id = $1 ORDER BY created_at DESC LIMIT 20`,
      [req.user.id],
    );
    return rows;
  });

  app.post('/api/feedback', async (req, reply) => {
    const b = z.object({
      category: z.enum(['general', 'bug', 'feature', 'billing']).default('general'),
      message: z.string().trim().min(3, 'Please write a short message first.').max(2000),
    }).parse(req.body);
    const { rows } = await pool.query(
      `INSERT INTO user_feedback (user_id, category, message)
       VALUES ($1, $2, $3)
       RETURNING id, category, message, status, created_at`,
      [req.user.id, b.category, b.message],
    );
    return reply.code(201).send(rows[0]);
  });

  // First-run setup: new users start as trainees (is_trainer defaults to false) and choose their weight unit.
  app.post('/api/onboarding', async (req) => {
    const b = z
      .object({
        is_trainer: z.boolean().default(false),
        gym_name: z.string().optional(),
        location: z.string().optional(),
        unit: z.enum(['kg', 'lb']).default('kg'),
      })
      .parse(req.body);
    const gym = b.gym_name?.trim() ? checked(() => cleanGymName(b.gym_name)) : null;
    const location = b.location?.trim() ? checked(() => cleanLocation(b.location)) : null;
    const { rows } = await pool.query(
      `UPDATE users SET is_trainer = $2, gym_name = COALESCE($3, gym_name), location = COALESCE($4, location),
              unit = $5, onboarded_at = COALESCE(onboarded_at, now()), trial_started_at = COALESCE(trial_started_at, now())
       WHERE id = $1 RETURNING ${USER_COLUMNS}`,
      [req.user.id, b.is_trainer, gym, location, b.unit],
    );
    return rows[0];
  });

  app.patch('/api/me', async (req) => {
    const body = z
      .object({
        unit: z.enum(['kg', 'lb']), week_start: z.union([z.literal(0), z.literal(1)]),
        gym_name: z.string(), location: z.string(), is_trainer: z.boolean(), discoverable: z.boolean(),
      })
      .partial()
      .parse(req.body);
    const gym = body.gym_name === undefined ? null : checked(() => cleanGymName(body.gym_name));
    const location = body.location === undefined ? null : checked(() => cleanLocation(body.location));
    if (body.is_trainer === false && req.user.is_trainer) {
      const n = (await pool.query(`SELECT count(*)::int AS n FROM coach_links WHERE trainer_id = $1 AND status = 'active'`, [req.user.id])).rows[0].n;
      if (!canStopBeingTrainer(n)) throw new HttpError(409, 'You still have clients. End your coaching links with them first, then you can switch back.');
    }
    const { rows } = await pool.query(
      `UPDATE users SET unit = COALESCE($2, unit), week_start = COALESCE($3, week_start),
              gym_name = COALESCE($4, gym_name), location = COALESCE($5, location), is_trainer = COALESCE($6, is_trainer),
              discoverable = COALESCE($7, discoverable)
       WHERE id = $1 RETURNING ${USER_COLUMNS}`,
      [req.user.id, body.unit ?? null, body.week_start ?? null, gym, location, body.is_trainer ?? null, body.discoverable ?? null],
    );
    return rows[0];
  });

  // Permanently deletes all training, profile and coaching data for the signed-in user and resets account settings.
  app.post('/api/me/reset', async (req) => {
    const uid = req.user.id;
    return tx(async (c) => {
      await c.query(`DELETE FROM comments WHERE author_id = $1`, [uid]);
      await c.query(`DELETE FROM personal_records WHERE user_id = $1`, [uid]);
      await c.query(`DELETE FROM workouts WHERE user_id = $1`, [uid]);
      await c.query(`UPDATE routines SET assigned_by = NULL WHERE assigned_by = $1`, [uid]);
      await c.query(`DELETE FROM routines WHERE owner_id = $1`, [uid]);
      await c.query(`DELETE FROM progress_photos WHERE user_id = $1`, [uid]);
      await c.query(`DELETE FROM body_metrics WHERE user_id = $1`, [uid]);
      await c.query(`DELETE FROM coach_links WHERE trainer_id = $1 OR trainee_id = $1`, [uid]);
      await c.query(`DELETE FROM coach_reviews WHERE coach_id = $1 OR client_id = $1`, [uid]);
      await c.query(`DELETE FROM member_profiles WHERE user_id = $1`, [uid]);
      await c.query(`DELETE FROM coach_profiles WHERE user_id = $1`, [uid]);
      await c.query(
        `DELETE FROM exercises WHERE owner_id = $1
           AND id NOT IN (
             SELECT exercise_id FROM routine_exercises
             UNION SELECT backup_exercise_id FROM routine_exercises WHERE backup_exercise_id IS NOT NULL
             UNION SELECT exercise_id FROM workout_exercises
             UNION SELECT swapped_from_exercise FROM workout_exercises WHERE swapped_from_exercise IS NOT NULL
             UNION SELECT exercise_id FROM personal_records
           )`,
        [uid],
      );
      const { rows } = await c.query(
        `UPDATE users
         SET unit = 'kg', week_start = 1, is_trainer = false, gym_name = NULL, location = NULL,
             onboarded_at = NULL, discoverable = true, photo = NULL, photo_updated_at = NULL,
             pin_hash = NULL, pin_failed_attempts = 0, pin_locked_until = NULL
         WHERE id = $1 RETURNING ${USER_COLUMNS}`,
        [uid],
      );
      return rows[0];
    });
  });

  // ----- exercises -----

  app.post('/api/exercises', async (req, reply) => {
    const b = z
      .object({
        name: z.string().trim().min(1).max(80),
        category: z.string().trim().max(40).nullish(),
        primary_muscles: z.array(z.string().max(40)).max(8).default([]),
        secondary_muscles: z.array(z.string().max(40)).max(8).default([]),
        equipment: z.string().trim().max(40).nullish(),
        kind: z.enum(['weights', 'bodyweight', 'timed', 'cardio']).default('weights'),
        per_side: z.boolean().default(false),
        instructions: z.string().trim().max(4000).nullish(),
        youtube_url: z.string().trim().max(500).nullish(),
      })
      .parse(req.body);
    let mediaUrlValue: string | null = null;
    if (b.youtube_url) {
      const yt = parseYouTubeId(b.youtube_url);
      if (!yt) throw new HttpError(400, 'Enter a valid YouTube video link (for example https://youtube.com/watch?v=...).');
      mediaUrlValue = `https://www.youtube.com/watch?v=${yt}`;
    }
    const category = b.category || categoryFor(null, b.primary_muscles);
    const { rows } = await pool.query(
      `INSERT INTO exercises (owner_id, name, category, primary_muscles, secondary_muscles, equipment, kind, per_side, instructions, media_url)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       RETURNING *, (media_path IS NOT NULL OR media_url IS NOT NULL) AS has_media`,
      [
        req.user.id,
        b.name,
        category,
        b.primary_muscles.map((m) => m.toLowerCase()),
        b.secondary_muscles.map((m) => m.toLowerCase()),
        b.equipment || null,
        b.kind,
        b.per_side,
        b.instructions || null,
        mediaUrlValue,
      ],
    );
    return reply.code(201).send(rows[0]);
  });

  // ----- routines -----

  app.get('/api/routines', async (req) => {
    const { rows } = await pool.query(`${ROUTINES_SQL} ORDER BY r.weekday NULLS LAST, r.created_at`, [req.user.id]);
    return rows;
  });

  app.post('/api/routines', async (req, reply) => {
    const body = routineBody.parse(req.body);
    const routineId = await tx((c) => insertRoutine(c, req.user.id, body));
    return reply.code(201).send({ id: routineId });
  });

  // Replaces a routine's contents in place, so its id (and workout history links) stay the same.
  app.put('/api/routines/:id', async (req) => {
    const { id: rid } = z.object({ id }).parse(req.params);
    const body = routineBody.parse(req.body);
    await tx(async (c) => {
      const r = await c.query(
        `UPDATE routines SET name = $3, weekday = $4, notes = $5 WHERE id = $1 AND owner_id = $2`,
        [rid, req.user.id, body.name, body.weekday ?? null, body.notes ?? null],
      );
      if (!r.rowCount) throw new HttpError(404, 'Routine not found');
      await c.query(`DELETE FROM routine_exercises WHERE routine_id = $1`, [rid]);
      await insertRoutineExercises(c, rid, body.exercises);
    });
    return { id: rid };
  });

  app.delete('/api/routines/:id', async (req, reply) => {
    const { id: rid } = z.object({ id }).parse(req.params);
    const r = await pool.query(`DELETE FROM routines WHERE id = $1 AND owner_id = $2`, [rid, req.user.id]);
    if (!r.rowCount) throw new HttpError(404, 'Routine not found');
    return reply.code(204).send();
  });

  // ----- workouts -----

  app.post('/api/workouts', async (req, reply) => {
    const body = workoutBody.parse(req.body);
    if (body.ended_at < body.started_at) throw new HttpError(400, 'Workout ends before it starts');

    type Pr = { exercise_id: string; kind: string; value: number };
    const result = await tx(async (c): Promise<{ id: string; duplicate: boolean; prs: Pr[]; volume: number }> => {
      const dup = await c.query(`SELECT id FROM workouts WHERE user_id = $1 AND client_id = $2`, [req.user.id, body.client_id]);
      if (dup.rows[0]) return { id: dup.rows[0].id as string, duplicate: true, prs: [], volume: 0 };

      const w = await c.query(
        `INSERT INTO workouts (user_id, routine_id, name, started_at, ended_at, notes, backfilled, client_id, deload)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
        [req.user.id, body.routine_id ?? null, body.name, body.started_at, body.ended_at, body.notes ?? null, body.backfilled, body.client_id, body.deload],
      );
      const workoutId: string = w.rows[0].id;
      const prs: Pr[] = [];
      const allSets: LoggedSet[] = [];

      for (const [i, ex] of body.exercises.entries()) {
        const kindRow = await c.query(`SELECT kind FROM exercises WHERE id = $1`, [ex.exercise_id]);
        if (!kindRow.rows[0]) throw new HttpError(400, 'Unknown exercise');
        const kind = kindRow.rows[0].kind as ExerciseKind;

        // History before inserting this workout's sets, so a session never competes with itself.
        const hist = await c.query(
          `SELECT s.set_type, s.weight, s.reps, s.seconds, s.completed
           FROM sets s JOIN workout_exercises we ON we.id = s.workout_exercise_id
           JOIN workouts w ON w.id = we.workout_id
           WHERE w.user_id = $1 AND we.exercise_id = $2`,
          [req.user.id, ex.exercise_id],
        );
        const prev = bestOf(hist.rows as LoggedSet[]);
        const hasHistory = prev.e1rm > 0 || prev.reps > 0 || prev.weight > 0;

        const we = await c.query(
          `INSERT INTO workout_exercises (workout_id, exercise_id, position, swapped_from_exercise)
           VALUES ($1, $2, $3, $4) RETURNING id`,
          [workoutId, ex.exercise_id, i + 1, ex.swapped_from_exercise ?? null],
        );
        for (const [j, s] of ex.sets.entries()) {
          await c.query(
            `INSERT INTO sets (workout_exercise_id, set_number, set_type, weight, reps, seconds, rpe, completed)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [we.rows[0].id, j + 1, s.set_type, s.weight ?? null, s.reps ?? null, s.seconds ?? null, s.rpe ?? null, s.completed],
          );
        }
        allSets.push(...ex.sets);

        for (const pr of detectPrs(kind, hasHistory ? prev : null, ex.sets, body.backfilled)) {
          await c.query(
            `INSERT INTO personal_records (user_id, exercise_id, kind, value, workout_id, achieved_at)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [req.user.id, ex.exercise_id, pr.kind, pr.value, workoutId, body.ended_at],
          );
          prs.push({ exercise_id: ex.exercise_id, ...pr });
        }
      }
      return { id: workoutId, duplicate: false, prs, volume: workoutVolume(allSets) };
    });

    if (!result.duplicate && !body.backfilled) {
      await notifyTrainers(req.user, body.name, new Set(result.prs.map((p) => p.exercise_id)).size);
    }
    return reply.code(result.duplicate ? 200 : 201).send(result);
  });

  const SUMMARY_SQL = `
    SELECT w.id, w.name, w.started_at, w.ended_at, w.backfilled, w.deload,
           (SELECT count(*) FROM workout_exercises we WHERE we.workout_id = w.id)::int AS exercise_count,
           COALESCE((SELECT sum(s.weight * s.reps) FROM sets s JOIN workout_exercises we ON we.id = s.workout_exercise_id
                     WHERE we.workout_id = w.id AND s.completed AND s.set_type <> 'warmup'), 0) AS volume,
           (SELECT count(*) FROM personal_records pr WHERE pr.workout_id = w.id)::int AS pr_count
    FROM workouts w WHERE w.user_id = $1
    ORDER BY w.started_at DESC LIMIT $2 OFFSET $3`;

  const pageQuery = z.object({
    limit: z.coerce.number().int().min(1).max(100).default(30),
    offset: z.coerce.number().int().min(0).default(0),
  });

  app.get('/api/workouts', async (req) => {
    const p = pageQuery.parse(req.query);
    return (await pool.query(SUMMARY_SQL, [req.user.id, p.limit, p.offset])).rows;
  });

  app.get('/api/workouts/:id', async (req) => {
    const { id: wid } = z.object({ id }).parse(req.params);
    const w = (await pool.query(`SELECT * FROM workouts WHERE id = $1`, [wid])).rows[0];
    if (!w) throw new HttpError(404, 'Workout not found');
    await assertCanView(pool, req.user.id, w.user_id, 'workouts');

    const exercises = (
      await pool.query(
        `SELECT we.id, we.exercise_id, e.name, e.kind, we.position,
                COALESCE((SELECT json_agg(s ORDER BY s.set_number) FROM sets s WHERE s.workout_exercise_id = we.id), '[]') AS sets
         FROM workout_exercises we JOIN exercises e ON e.id = we.exercise_id
         WHERE we.workout_id = $1 ORDER BY we.position`,
        [wid],
      )
    ).rows;
    const comments = (
      await pool.query(
        `SELECT c.id, c.body, c.created_at, c.author_id, u.first_name AS author_name
         FROM comments c JOIN users u ON u.id = c.author_id WHERE c.workout_id = $1 ORDER BY c.created_at`,
        [wid],
      )
    ).rows;
    return { ...w, exercises, comments };
  });

  app.delete('/api/workouts/:id', async (req, reply) => {
    const { id: wid } = z.object({ id }).parse(req.params);
    const r = await pool.query(`DELETE FROM workouts WHERE id = $1 AND user_id = $2`, [wid, req.user.id]);
    if (!r.rowCount) throw new HttpError(404, 'Workout not found');
    return reply.code(204).send();
  });

  app.post('/api/workouts/:id/comments', async (req, reply) => {
    const { id: wid } = z.object({ id }).parse(req.params);
    const { body } = z.object({ body: z.string().trim().min(1).max(2000) }).parse(req.body);
    const w = (await pool.query(`SELECT user_id, name FROM workouts WHERE id = $1`, [wid])).rows[0];
    if (!w) throw new HttpError(404, 'Workout not found');
    await assertCanView(pool, req.user.id, w.user_id, 'workouts');
    const { rows } = await pool.query(
      `INSERT INTO comments (workout_id, author_id, body) VALUES ($1, $2, $3) RETURNING id, body, created_at`,
      [wid, req.user.id, body],
    );
    if (w.user_id !== req.user.id) {
      const t = (await pool.query(`SELECT telegram_id FROM users WHERE id = $1`, [w.user_id])).rows[0];
      await notify(t.telegram_id, `${req.user.first_name} commented on "${w.name}": ${body.slice(0, 200)}`);
    }
    return reply.code(201).send(rows[0]);
  });

  // ----- previous performance -----

  // Working sets (no warm-ups) from the most recent session of each exercise, used to prefill a new workout.
  app.get('/api/last', async (req) => {
    const q = z.object({ ids: z.string().max(2000) }).parse(req.query);
    const list = z.array(id).max(40).parse(q.ids.split(',').filter(Boolean));
    if (list.length === 0) return {};
    const { rows } = await pool.query(
      `SELECT DISTINCT ON (we.exercise_id) we.exercise_id,
              (SELECT json_agg(json_build_object('weight', s.weight, 'reps', s.reps) ORDER BY s.set_number)
               FROM sets s WHERE s.workout_exercise_id = we.id AND s.completed AND s.set_type <> 'warmup') AS sets
       FROM workout_exercises we JOIN workouts w ON w.id = we.workout_id
       WHERE w.user_id = $1 AND we.exercise_id = ANY($2::uuid[]) AND NOT w.deload
         AND EXISTS (SELECT 1 FROM sets s2 WHERE s2.workout_exercise_id = we.id AND s2.completed AND s2.set_type <> 'warmup')
       ORDER BY we.exercise_id, w.started_at DESC`,
      [req.user.id, list],
    );
    return Object.fromEntries(rows.map((r) => [r.exercise_id, r.sets]));
  });

  // ----- progress -----
  // Each read is served twice: for the signed-in user, and for a trainer looking at a client
  // (same data, but only if the client allows it).

  const clientOf = async (req: FastifyRequest, scope: Scope): Promise<string> => {
    const { traineeId } = z.object({ traineeId: id }).parse(req.params);
    await assertCanView(pool, req.user.id, traineeId, scope);
    return traineeId;
  };
  const exerciseParam = (req: FastifyRequest) => z.object({ exerciseId: id }).parse(req.params).exerciseId;
  const CLIENT = '/api/coach/clients/:traineeId';

  app.get('/api/records', async (req) => recordsFor(req.user.id));
  app.get(`${CLIENT}/records`, async (req) => recordsFor(await clientOf(req, 'workouts')));

  // Exercises with history, most recently trained first, for the strength charts.
  app.get('/api/progress', async (req) => liftsFor(req.user.id));
  app.get(`${CLIENT}/progress`, async (req) => liftsFor(await clientOf(req, 'workouts')));

  app.get('/api/progress/:exerciseId', async (req) => liftProgressFor(req.user.id, exerciseParam(req)));
  app.get(`${CLIENT}/progress/:exerciseId`, async (req) => liftProgressFor(await clientOf(req, 'workouts'), exerciseParam(req)));

  // Last 12 months + 8 weeks of activity, week streaks, and headline totals.
  app.get('/api/stats', async (req) => statsFor(req.user.id));
  app.get(`${CLIENT}/stats`, async (req) => statsFor(await clientOf(req, 'workouts')));

  const muscleRangeQuery = (req: FastifyRequest) =>
    z.object({ range: z.enum(['week', '30d', '60d', '90d', 'all']).default('30d') }).parse(req.query).range;
  app.get('/api/muscles', async (req) => musclesFor(req.user.id, muscleRangeQuery(req), true));
  app.get(`${CLIENT}/muscles`, async (req) => {
    const traineeId = await clientOf(req, 'workouts');
    const link = await activeLink(pool, req.user.id, traineeId);
    return musclesFor(traineeId, muscleRangeQuery(req), Boolean(link?.can_view_profile));
  });

  app.put('/api/body', async (req) => {
    const b = z.object({ day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), weight_kg: z.number().min(20).max(500) }).parse(req.body);
    const { rows } = await pool.query(
      `INSERT INTO body_metrics (user_id, day, weight_kg) VALUES ($1, $2::date, $3)
       ON CONFLICT (user_id, day) DO UPDATE SET weight_kg = EXCLUDED.weight_kg RETURNING day, weight_kg`,
      [req.user.id, b.day, b.weight_kg],
    );
    return rows[0];
  });

  const bodyHistory = (uid: string) =>
    pool.query(`SELECT day, weight_kg FROM body_metrics WHERE user_id = $1 ORDER BY day DESC LIMIT 400`, [uid]);

  const bodyGoal = async (uid: string) => {
    const { rows } = await pool.query(`SELECT target_weight_kg FROM member_profiles WHERE user_id = $1`, [uid]);
    return { target_weight_kg: rows[0]?.target_weight_kg ?? null };
  };

  app.get('/api/body', async (req) => (await bodyHistory(req.user.id)).rows);
  app.get('/api/body/goal', async (req) => bodyGoal(req.user.id));
  app.get(`${CLIENT}/body/goal`, async (req) => bodyGoal(await clientOf(req, 'body')));
  app.put('/api/body/goal', async (req) => {
    const { target_weight_kg } = z.object({ target_weight_kg: z.number().min(25).max(400).nullable() }).parse(req.body);
    const val = target_weight_kg == null ? null : Math.round(target_weight_kg * 10) / 10;
    await pool.query(
      `INSERT INTO member_profiles (user_id, target_weight_kg, updated_at) VALUES ($1, $2, now())
       ON CONFLICT (user_id) DO UPDATE SET target_weight_kg = EXCLUDED.target_weight_kg, updated_at = now()`,
      [req.user.id, val],
    );
    return { target_weight_kg: val };
  });

  // ----- progress photos -----
  // Owners always see their own; a trainer needs the client's "photos" permission. Images are fetched with the
  // normal auth header (the app turns them into blob URLs), so a link to one cannot be opened by anyone else.

  const photoList = (uid: string) =>
    pool.query(`SELECT id, taken_on, note FROM progress_photos WHERE user_id = $1 ORDER BY taken_on DESC, created_at DESC LIMIT 150`, [uid]).then((r) => r.rows);

  const photoImage = async (uid: string, photoId: string, size: unknown, reply: import('fastify').FastifyReply) => {
    const column = size === 'thumb' ? 'thumb' : 'image';
    const { rows } = await pool.query(`SELECT ${column} AS bytes FROM progress_photos WHERE id = $1 AND user_id = $2`, [photoId, uid]);
    if (!rows[0]) throw new HttpError(404, 'Photo not found');
    return reply.header('content-type', 'image/jpeg').header('cache-control', 'private, max-age=86400').send(rows[0].bytes);
  };
  const photoParam = (req: FastifyRequest) => z.object({ photoId: id }).parse(req.params).photoId;
  const sizeQuery = (req: FastifyRequest) => z.object({ size: z.enum(['thumb', 'full']).optional() }).parse(req.query).size;

  app.get('/api/photos', async (req) => photoList(req.user.id));
  app.get(`${CLIENT}/photos`, async (req) => photoList(await clientOf(req, 'photos')));
  app.get('/api/photos/:photoId/image', async (req, reply) => photoImage(req.user.id, photoParam(req), sizeQuery(req), reply));
  app.get(`${CLIENT}/photos/:photoId/image`, async (req, reply) =>
    photoImage(await clientOf(req, 'photos'), photoParam(req), sizeQuery(req), reply));

  app.post('/api/photos', { bodyLimit: 2 * 1024 * 1024 }, async (req, reply) => {
    const b = z
      .object({
        taken_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        note: z.string().trim().max(200).nullish(),
        image_base64: z.string().min(8).max(1_800_000),
        thumb_base64: z.string().min(8).max(250_000),
      })
      .parse(req.body);
    let image: Buffer;
    let thumb: Buffer;
    try {
      image = decodeJpeg(b.image_base64, MAX_IMAGE_BYTES);
      thumb = decodeJpeg(b.thumb_base64, MAX_THUMB_BYTES);
    } catch (e) {
      throw new HttpError(400, (e as Error).message);
    }
    const count = (await pool.query(`SELECT count(*)::int AS n FROM progress_photos WHERE user_id = $1`, [req.user.id])).rows[0].n;
    if (count >= MAX_PHOTOS_PER_USER) throw new HttpError(409, `You have reached the limit of ${MAX_PHOTOS_PER_USER} photos. Delete some first.`);
    const { rows } = await pool.query(
      `INSERT INTO progress_photos (user_id, taken_on, note, image, thumb) VALUES ($1, $2::date, $3, $4, $5) RETURNING id, taken_on, note`,
      [req.user.id, b.taken_on, b.note || null, image, thumb],
    );
    return reply.code(201).send(rows[0]);
  });

  app.delete('/api/photos/:photoId', async (req, reply) => {
    const r = await pool.query(`DELETE FROM progress_photos WHERE id = $1 AND user_id = $2`, [photoParam(req), req.user.id]);
    if (!r.rowCount) throw new HttpError(404, 'Photo not found');
    return reply.code(204).send();
  });

  // ----- coaching -----

  const link = (token: string) => `https://t.me/${config.botUsername}/${config.miniAppShortName}?startapp=invite_${token}`;

  app.post('/api/coach/invites', async (req, reply) => {
    if (!req.user.is_trainer) throw new HttpError(403, 'Switch on trainer mode in Settings to invite clients.');
    const token = randomBytes(16).toString('base64url');
    await pool.query(`INSERT INTO coach_links (trainer_id, invite_token) VALUES ($1, $2)`, [req.user.id, token]);
    return reply.code(201).send({ token, link: link(token) });
  });

  app.post('/api/coach/invites/:token/accept', async (req) => {
    const { token } = z.object({ token: z.string().min(10).max(64) }).parse(req.params);
    try {
      const { rows } = await pool.query(
        `UPDATE coach_links SET trainee_id = $1, status = 'active', accepted_at = now()
         WHERE invite_token = $2 AND status = 'pending' AND trainee_id IS NULL AND trainer_id <> $1
         RETURNING id, trainer_id`,
        [req.user.id, token],
      );
      if (!rows[0]) throw new HttpError(404, 'This invite is no longer valid');
      const t = (await pool.query(`SELECT telegram_id, first_name FROM users WHERE id = $1`, [rows[0].trainer_id])).rows[0];
      await notify(t.telegram_id, `${req.user.first_name} accepted your invite and is now your client.`);
      return { link_id: rows[0].id, trainer: { id: rows[0].trainer_id, first_name: t.first_name } };
    } catch (e) {
      if ((e as { code?: string }).code === '23505') throw new HttpError(409, 'You are already linked to this trainer');
      throw e;
    }
  });

  app.get('/api/coach/clients', async (req) => {
    const { rows } = await pool.query(
      `SELECT cl.id AS link_id, u.id AS user_id, u.first_name, u.username, u.telegram_id, u.unit, u.gym_name, u.location,
              (u.photo IS NOT NULL) AS has_photo, u.photo_updated_at,
              cl.can_view_workouts, cl.can_view_body, cl.can_view_photos, cl.can_view_profile, cl.accepted_at,
              CASE WHEN cl.can_view_workouts THEN (SELECT max(started_at) FROM workouts w WHERE w.user_id = u.id) END AS last_workout,
              CASE WHEN cl.can_view_workouts THEN (SELECT count(*) FROM workouts w WHERE w.user_id = u.id AND w.started_at > now() - interval '7 days')::int END AS workouts_7d
       FROM coach_links cl JOIN users u ON u.id = cl.trainee_id
       WHERE cl.trainer_id = $1 AND cl.status = 'active' ORDER BY u.first_name`,
      [req.user.id],
    );
    return rows;
  });

  app.get('/api/coach/trainers', async (req) => {
    const { rows } = await pool.query(
      `SELECT cl.id AS link_id, u.id AS user_id, u.first_name, u.username, u.telegram_id, cp.gym_name, cp.location,
              (u.photo IS NOT NULL) AS has_photo, u.photo_updated_at,
              cl.can_view_workouts, cl.can_view_body, cl.can_view_photos, cl.can_view_profile,
              (SELECT round(avg(rating)::numeric, 1) FROM coach_reviews WHERE coach_id = u.id) AS rating_average,
              (SELECT count(*) FROM coach_reviews WHERE coach_id = u.id)::int AS rating_count
       FROM coach_links cl
       JOIN users u ON u.id = cl.trainer_id
       LEFT JOIN coach_profiles cp ON cp.user_id = u.id
       WHERE cl.trainee_id = $1 AND cl.status = 'active' ORDER BY u.first_name`,
      [req.user.id],
    );
    return rows;
  });

  // Only the trainee decides what their trainer can see.
  app.patch('/api/coach/links/:id/permissions', async (req) => {
    const { id: lid } = z.object({ id }).parse(req.params);
    const b = z
      .object({ can_view_workouts: z.boolean(), can_view_body: z.boolean(), can_view_photos: z.boolean(), can_view_profile: z.boolean() })
      .partial()
      .parse(req.body);
    const { rows } = await pool.query(
      `UPDATE coach_links SET
         can_view_workouts = COALESCE($3, can_view_workouts),
         can_view_body     = COALESCE($4, can_view_body),
         can_view_photos   = COALESCE($5, can_view_photos),
         can_view_profile  = COALESCE($6, can_view_profile)
       WHERE id = $1 AND trainee_id = $2 AND status = 'active'
       RETURNING id, can_view_workouts, can_view_body, can_view_photos, can_view_profile`,
      [lid, req.user.id, b.can_view_workouts ?? null, b.can_view_body ?? null, b.can_view_photos ?? null, b.can_view_profile ?? null],
    );
    if (!rows[0]) throw new HttpError(404, 'Link not found');
    return rows[0];
  });

  // Either side can end the relationship. Assigned routines stay with the trainee.
  app.delete('/api/coach/links/:id', async (req, reply) => {
    const { id: lid } = z.object({ id }).parse(req.params);
    const r = await pool.query(
      `UPDATE coach_links SET status = 'ended' WHERE id = $1 AND status = 'active' AND (trainer_id = $2 OR trainee_id = $2)`,
      [lid, req.user.id],
    );
    if (!r.rowCount) throw new HttpError(404, 'Link not found');
    return reply.code(204).send();
  });

  app.get('/api/coach/clients/:traineeId/workouts', async (req) => {
    const { traineeId } = z.object({ traineeId: id }).parse(req.params);
    await assertCanView(pool, req.user.id, traineeId, 'workouts');
    const p = pageQuery.parse(req.query);
    return (await pool.query(SUMMARY_SQL, [traineeId, p.limit, p.offset])).rows;
  });

  app.get('/api/coach/clients/:traineeId/body', async (req) => {
    const { traineeId } = z.object({ traineeId: id }).parse(req.params);
    await assertCanView(pool, req.user.id, traineeId, 'body');
    return (await bodyHistory(traineeId)).rows;
  });

  // Copy-on-assign: the trainee gets their own routine, so later trainer edits never rewrite history.
  app.post('/api/coach/clients/:traineeId/assign', async (req, reply) => {
    const { traineeId } = z.object({ traineeId: id }).parse(req.params);
    const { routine_id } = z.object({ routine_id: id }).parse(req.body);
    if (!(await activeLink(pool, req.user.id, traineeId))) throw new HttpError(403, 'Not your client');

    const src = (await pool.query(`${ROUTINES_SQL} AND r.id = $2`, [req.user.id, routine_id])).rows[0];
    if (!src) throw new HttpError(404, 'Routine not found');

    const copy: RoutineBody = routineBody.parse({
      name: src.name,
      weekday: src.weekday,
      notes: src.notes,
      exercises: src.exercises.map((e: Record<string, unknown> & { sets: Record<string, unknown>[] }) => ({
        exercise_id: e.exercise_id,
        superset_group: e.superset_group,
        rest_seconds: e.rest_seconds,
        backup_exercise_id: e.backup_exercise_id,
        progression: e.progression,
        progression_step: e.progression_step,
        rep_min: e.rep_min,
        sets: e.sets,
      })),
    });
    const newId = await tx((c) => insertRoutine(c, traineeId, copy, { assignedBy: req.user.id, sourceRoutineId: routine_id }));

    const t = (await pool.query(`SELECT telegram_id FROM users WHERE id = $1`, [traineeId])).rows[0];
    await notify(t.telegram_id, `${req.user.first_name} assigned you a new routine: ${src.name}`);
    return reply.code(201).send({ id: newId });
  });

  registerLibraryRoutes(app);
  registerPeopleRoutes(app);
  registerBillingRoutes(app);
  registerAdminRoutes(app);

  // ----- built web app (single origin, so one tunnel is enough) -----

  app.setNotFoundHandler(async (req, reply) => {
    if (req.method !== 'GET' || req.url.startsWith('/api/')) return reply.code(404).send({ error: 'Not found' });

    const pathname = req.url.split('?')[0];
    if (pathname === '/admin' || pathname.startsWith('/admin/')) {
      try {
        const body = await readFile(join(config.webDir, 'admin.html'));
        return reply.header('content-type', 'text/html; charset=utf-8').header('cache-control', 'no-cache').send(body);
      } catch {
        return reply.code(404).type('text/plain').send('Admin portal not built yet. Run "npm run build" and restart.');
      }
    }
    const file = safeJoin(config.webDir, pathname);
    if (!file) return reply.code(400).send({ error: 'Bad path' });

    let target = file;
    try {
      if ((await stat(file)).isDirectory()) target = join(file, 'index.html');
    } catch {
      target = join(config.webDir, 'index.html'); // unknown path: let the single-page app handle it
    }
    try {
      const body = await readFile(target);
      const hashed = target.includes(`${join(config.webDir, 'assets')}`);
      return reply
        .header('content-type', mimeFor(target))
        .header('cache-control', hashed ? 'public, max-age=31536000, immutable' : 'no-cache')
        .send(body);
    } catch {
      return reply.code(404).type('text/plain').send('The web app has not been built yet. Run "npm run build" in the project folder, then restart.');
    }
  });

  return app;
}

/** Tell each trainer who may see this trainee's workouts that a session was finished. */
async function notifyTrainers(trainee: User, workoutName: string, prExerciseCount: number) {
  const { rows } = await pool.query(
    `SELECT u.telegram_id FROM coach_links cl JOIN users u ON u.id = cl.trainer_id
     WHERE cl.trainee_id = $1 AND cl.status = 'active' AND cl.can_view_workouts`,
    [trainee.id],
  );
  const prs = prExerciseCount ? `, new records on ${prExerciseCount} exercise${prExerciseCount > 1 ? 's' : ''}` : '';
  await Promise.all(rows.map((r) => notify(r.telegram_id, `${trainee.first_name} finished ${workoutName}${prs}.`)));
}
