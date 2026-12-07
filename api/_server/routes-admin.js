import { z } from 'zod';
import { HttpError } from "./access.js";
import { ADMIN_ROLES, deriveSigningSecret, hashPassword, hasPermission, ROLE_META, signAdminToken, telemetrySnapshot, verifyAdminToken, verifyPassword, verifySetupSecret, } from "./admin.js";
import { config } from "./config.js";
import { pool } from "./db.js";
import { encryptSecret } from "./chapa.js";
import { categoryFor, mediaKind, mediaUrl, parseYouTubeId } from "./exercise-import.js";
import { grantSubscriptionInTx, loadBillingRuntime, sanitizeBillingSettings, verifyAndFulfillPayment } from "./routes-billing.js";
import { computeExtendedExpiry, evaluateSubscriptionAccess } from "./subscription.js";
import { resolveVerifyEtAccounts, VERIFY_ET_BANKS } from "./verify-et.js";
const uuid = z.string().uuid();
const likeEscape = (s) => s.replace(/[\\%_]/g, '\\$&');
const emailSchema = z.string().trim().toLowerCase().email().max(120);
export function registerAdminRoutes(app) {
    const secret = deriveSigningSecret(config.adminSessionSecret, config.botToken, config.databaseUrl);
    async function requireAdmin(req, perm) {
        const auth = req.headers.authorization ?? '';
        if (!auth.startsWith('Bearer '))
            throw new HttpError(401, 'Admin sign-in required.');
        const parsed = verifyAdminToken(auth.slice(7).trim(), secret);
        if (!parsed)
            throw new HttpError(401, 'Session expired or invalid. Please sign in again.');
        const { rows } = await pool.query(`SELECT id, email, name, role, active FROM admin_users WHERE id = $1`, [parsed.sub]);
        const admin = rows[0];
        if (!admin || !admin.active)
            throw new HttpError(401, 'Admin account is disabled or missing.');
        if (perm && !hasPermission(admin.role, perm)) {
            throw new HttpError(403, `Your role (${ROLE_META[admin.role].label}) does not allow this action.`);
        }
        return admin;
    }
    async function audit(admin, action, targetType, targetId, details = {}) {
        await pool.query(`INSERT INTO admin_audit_logs (admin_id, admin_email, admin_role, action, target_type, target_id, details)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`, [admin.id, admin.email, admin.role, action, targetType ?? null, targetId ?? null, JSON.stringify(details)]).catch(() => undefined);
    }
    // ---------- auth & bootstrap ----------
    app.get('/api/admin/status', async () => {
        const count = (await pool.query(`SELECT count(*)::int AS n FROM admin_users`)).rows[0].n;
        return {
            initialized: count > 0,
            setupHint: config.adminKey ? 'admin_key' : 'bot_token',
            roles: ROLE_META,
        };
    });
    app.post('/api/admin/bootstrap', async (req, reply) => {
        const b = z.object({
            email: emailSchema,
            name: z.string().trim().min(2).max(80),
            password: z.string().min(8).max(128),
            setup_key: z.string().min(1),
        }).parse(req.body);
        const existing = (await pool.query(`SELECT count(*)::int AS n FROM admin_users`)).rows[0].n;
        if (existing > 0)
            throw new HttpError(409, 'Admin portal is already initialized. Sign in with an existing account.');
        const expectedKey = config.adminKey || config.botToken;
        if (!verifySetupSecret(b.setup_key.trim(), expectedKey)) {
            throw new HttpError(401, config.adminKey ? 'Invalid ADMIN_KEY.' : 'Invalid setup verification token.');
        }
        const { rows } = await pool.query(`INSERT INTO admin_users (email, name, role, password_hash, last_login_at)
       VALUES ($1, $2, 'owner', $3, now())
       RETURNING id, email, name, role, active`, [b.email, b.name, hashPassword(b.password)]);
        const admin = rows[0];
        await audit(admin, 'bootstrap_owner', 'admin_user', admin.id, { email: admin.email });
        const token = signAdminToken({ sub: admin.id, email: admin.email, role: admin.role }, secret);
        return reply.code(201).send({
            token,
            admin: { ...admin, permissions: ROLE_META[admin.role].permissions },
        });
    });
    app.post('/api/admin/login', async (req) => {
        const b = z.object({ email: emailSchema, password: z.string().min(1).max(128) }).parse(req.body);
        const { rows } = await pool.query(`SELECT id, email, name, role, password_hash, active FROM admin_users WHERE email = $1`, [b.email]);
        const row = rows[0];
        if (!row || !verifyPassword(b.password, row.password_hash)) {
            throw new HttpError(401, 'Invalid email or password.');
        }
        if (!row.active)
            throw new HttpError(403, 'This admin account is deactivated.');
        await pool.query(`UPDATE admin_users SET last_login_at = now() WHERE id = $1`, [row.id]);
        const admin = { id: row.id, email: row.email, name: row.name, role: row.role, active: row.active };
        await audit(admin, 'login');
        const token = signAdminToken({ sub: admin.id, email: admin.email, role: admin.role }, secret);
        return { token, admin: { ...admin, permissions: ROLE_META[admin.role].permissions } };
    });
    app.get('/api/admin/me', async (req) => {
        const admin = await requireAdmin(req);
        return { admin: { ...admin, permissions: ROLE_META[admin.role].permissions }, roles: ROLE_META };
    });
    app.get('/api/admin/notifications', async (req) => {
        const admin = await requireAdmin(req);
        const canBilling = hasPermission(admin.role, 'view_billing');
        const canFeedback = hasPermission(admin.role, 'view_users');
        const { rows } = await pool.query(`SELECT
         CASE WHEN $1 THEN (SELECT count(*)::int FROM payments WHERE status = 'pending_review') ELSE 0 END AS pending_reviews,
         CASE WHEN $2 THEN (SELECT count(*)::int FROM user_feedback WHERE status = 'new') ELSE 0 END AS unread_feedback`, [canBilling, canFeedback]);
        return rows[0] ?? { pending_reviews: 0, unread_feedback: 0 };
    });
    // ---------- overview & platform metrics ----------
    app.get('/api/admin/overview', async (req) => {
        await requireAdmin(req, 'view_overview');
        const [kpis, growth, workoutDays, topEx] = await Promise.all([
            pool.query(`
        SELECT
          (SELECT count(*)::int FROM users) AS total_users,
          (SELECT count(*)::int FROM users WHERE onboarded_at IS NOT NULL) AS onboarded_users,
          (SELECT count(*)::int FROM users WHERE is_trainer) AS trainers,
          (SELECT count(*)::int FROM users WHERE suspended) AS suspended_users,
          (SELECT count(*)::int FROM users WHERE pin_hash IS NOT NULL) AS pin_users,
          (SELECT count(DISTINCT user_id)::int FROM workouts WHERE started_at >= now() - interval '7 days') AS active_7d,
          (SELECT count(DISTINCT user_id)::int FROM workouts WHERE started_at >= now() - interval '30 days') AS active_30d,
          (SELECT count(*)::int FROM workouts) AS total_workouts,
          (SELECT count(*)::int FROM workouts WHERE started_at >= now() - interval '7 days') AS workouts_7d,
          (SELECT count(*)::int FROM sets WHERE completed) AS total_sets,
          (SELECT count(*)::int FROM coach_links WHERE status = 'active') AS active_coach_links,
          (SELECT count(*)::int FROM exercises WHERE owner_id IS NOT NULL) AS custom_exercises,
          (SELECT count(*)::int FROM exercises WHERE owner_id IS NULL) AS catalog_exercises,
          (SELECT count(*)::int FROM payments WHERE status = 'pending_review') AS pending_reviews,
          (SELECT count(*)::int FROM user_feedback WHERE status = 'new') AS unread_feedback
      `),
            pool.query(`
        SELECT to_char(d::date, 'MM-DD') AS label,
               (SELECT count(*)::int FROM users u WHERE u.created_at::date = d::date) AS value
        FROM generate_series((now() - interval '29 days')::date, now()::date, '1 day') AS d
        ORDER BY d
      `),
            pool.query(`
        SELECT to_char(d::date, 'MM-DD') AS label,
               (SELECT count(*)::int FROM workouts w WHERE w.started_at::date = d::date) AS value
        FROM generate_series((now() - interval '29 days')::date, now()::date, '1 day') AS d
        ORDER BY d
      `),
            pool.query(`
        SELECT e.id, e.name, e.category, count(*)::int AS uses, (e.owner_id IS NOT NULL) AS is_custom
        FROM workout_exercises we
        JOIN exercises e ON e.id = we.exercise_id
        GROUP BY e.id, e.name, e.category, e.owner_id
        ORDER BY uses DESC
        LIMIT 8
      `),
        ]);
        return {
            kpis: kpis.rows[0],
            signups_30d: growth.rows,
            workouts_30d: workoutDays.rows,
            top_exercises: topEx.rows,
        };
    });
    // ---------- user lookup & customer support ----------
    app.get('/api/admin/users', async (req) => {
        await requireAdmin(req, 'view_users');
        const q = z.object({
            q: z.string().trim().max(80).optional(),
            filter: z.enum(['all', 'trainers', 'members', 'suspended', 'pin_locked']).default('all'),
            limit: z.coerce.number().int().min(1).max(100).default(30),
            offset: z.coerce.number().int().min(0).default(0),
        }).parse(req.query);
        const needle = q.q ? `%${likeEscape(q.q.replace(/^@/, ''))}%` : null;
        const { rows } = await pool.query(`SELECT u.id, u.telegram_id, u.first_name, u.username, u.unit, u.is_trainer,
              u.onboarded_at, u.discoverable, u.suspended, u.created_at,
              u.trial_started_at, u.subscription_expires_at, u.subscription_plan_name,
              (u.pin_hash IS NOT NULL) AS has_pin,
              u.pin_failed_attempts, u.pin_locked_until,
              (u.photo IS NOT NULL) AS has_photo, u.photo_updated_at,
              (SELECT count(*)::int FROM workouts w WHERE w.user_id = u.id) AS workout_count,
              (SELECT max(started_at) FROM workouts w WHERE w.user_id = u.id) AS last_workout_at,
              (SELECT count(*)::int FROM coach_links cl WHERE cl.trainer_id = u.id AND cl.status = 'active') AS client_count
       FROM users u
       WHERE ($1::text IS NULL OR u.first_name ILIKE $1 OR u.username ILIKE $1
              OR u.telegram_id::text ILIKE $1 OR u.id::text = $2)
         AND (
           $3 = 'all'
           OR ($3 = 'trainers' AND u.is_trainer)
           OR ($3 = 'members' AND NOT u.is_trainer)
           OR ($3 = 'suspended' AND u.suspended)
           OR ($3 = 'pin_locked' AND u.pin_locked_until IS NOT NULL AND u.pin_locked_until > now())
         )
       ORDER BY u.created_at DESC
       LIMIT $4 OFFSET $5`, [needle, q.q ?? '', q.filter, q.limit, q.offset]);
        return rows;
    });
    app.get('/api/admin/users/:id', async (req) => {
        await requireAdmin(req, 'view_users');
        const { id } = z.object({ id: uuid }).parse(req.params);
        const [rt, userQuery] = await Promise.all([
            loadBillingRuntime(),
            pool.query(`SELECT id, telegram_id, first_name, username, language, unit, week_start, is_trainer,
                onboarded_at, discoverable, suspended, created_at,
                trial_started_at, subscription_expires_at, subscription_plan_name,
                (pin_hash IS NOT NULL) AS has_pin, pin_failed_attempts, pin_locked_until,
                (photo IS NOT NULL) AS has_photo, photo_updated_at
         FROM users WHERE id = $1`, [id]),
        ]);
        const userRow = userQuery.rows[0];
        if (!userRow)
            throw new HttpError(404, 'User not found');
        const [memberProfile, coachProfile, workouts, links, customExercises, notes] = await Promise.all([
            pool.query(`SELECT birth_date, gender, height_cm, target_weight_kg, goals, experience, days_per_week FROM member_profiles WHERE user_id = $1`, [id]),
            pool.query(`SELECT full_name, gym_name, location, years_experience, specializations FROM coach_profiles WHERE user_id = $1`, [id]),
            pool.query(`SELECT id, name, started_at, ended_at, deload FROM workouts WHERE user_id = $1 ORDER BY started_at DESC LIMIT 10`, [id]),
            pool.query(`SELECT cl.id, cl.status, cl.trainer_id, ut.first_name AS trainer_name,
                cl.trainee_id, ue.first_name AS trainee_name, cl.accepted_at, cl.created_at
         FROM coach_links cl
         JOIN users ut ON ut.id = cl.trainer_id
         LEFT JOIN users ue ON ue.id = cl.trainee_id
         WHERE cl.trainer_id = $1 OR cl.trainee_id = $1
         ORDER BY cl.created_at DESC LIMIT 20`, [id]),
            pool.query(`SELECT id, name, category, kind, (media_url IS NOT NULL OR media_path IS NOT NULL) AS has_media FROM exercises WHERE owner_id = $1 ORDER BY name`, [id]),
            pool.query(`SELECT id, admin_email, admin_role, action, details, created_at FROM admin_audit_logs WHERE target_id = $1 ORDER BY created_at DESC LIMIT 15`, [id]),
        ]);
        return {
            user: userRow,
            subscription: evaluateSubscriptionAccess(userRow, { trial_days: rt.trial_days, enforced: rt.enforced }),
            member_profile: memberProfile.rows[0] ?? null,
            coach_profile: coachProfile.rows[0] ?? null,
            recent_workouts: workouts.rows,
            coach_links: links.rows,
            custom_exercises: customExercises.rows,
            audit_history: notes.rows,
        };
    });
    app.post('/api/admin/users/:id/support', async (req) => {
        const { id } = z.object({ id: uuid }).parse(req.params);
        const b = z.object({
            action: z.enum(['unlock_pin', 'clear_pin', 'suspend', 'unsuspend', 'set_trainer', 'set_discoverable', 'grant_days', 'revoke_subscription', 'note']),
            value: z.boolean().optional(),
            days: z.number().int().min(1).max(1825).optional(),
            note: z.string().trim().max(500).optional(),
        }).parse(req.body);
        const perm = b.action === 'suspend' || b.action === 'unsuspend' || b.action === 'set_trainer'
            ? 'suspend_users'
            : b.action === 'grant_days' || b.action === 'revoke_subscription'
                ? 'manage_billing'
                : 'support_actions';
        const admin = await requireAdmin(req, perm);
        const target = (await pool.query(`SELECT id, first_name, subscription_expires_at FROM users WHERE id = $1`, [id])).rows[0];
        if (!target)
            throw new HttpError(404, 'User not found');
        if (b.action === 'unlock_pin') {
            await pool.query(`UPDATE users SET pin_failed_attempts = 0, pin_locked_until = NULL WHERE id = $1`, [id]);
        }
        else if (b.action === 'clear_pin') {
            await pool.query(`UPDATE users SET pin_hash = NULL, pin_failed_attempts = 0, pin_locked_until = NULL WHERE id = $1`, [id]);
        }
        else if (b.action === 'suspend') {
            await pool.query(`UPDATE users SET suspended = true WHERE id = $1`, [id]);
        }
        else if (b.action === 'unsuspend') {
            await pool.query(`UPDATE users SET suspended = false WHERE id = $1`, [id]);
        }
        else if (b.action === 'set_trainer') {
            await pool.query(`UPDATE users SET is_trainer = $2 WHERE id = $1`, [id, b.value ?? false]);
        }
        else if (b.action === 'set_discoverable') {
            await pool.query(`UPDATE users SET discoverable = $2 WHERE id = $1`, [id, b.value ?? true]);
        }
        else if (b.action === 'grant_days') {
            const days = b.days ?? 30;
            const next = computeExtendedExpiry(target.subscription_expires_at, 'day', days);
            await pool.query(`UPDATE users SET subscription_expires_at = $2, subscription_plan_name = COALESCE(subscription_plan_name, 'Complimentary') WHERE id = $1`, [id, next.toISOString()]);
        }
        else if (b.action === 'revoke_subscription') {
            await pool.query(`UPDATE users SET subscription_expires_at = NULL, subscription_plan_name = NULL WHERE id = $1`, [id]);
        }
        else if (b.action === 'note' && !b.note) {
            throw new HttpError(400, 'Enter a support note.');
        }
        await audit(admin, `user_${b.action}`, 'user', id, {
            user_name: target.first_name,
            ...(b.value !== undefined ? { value: b.value } : {}),
            ...(b.days !== undefined ? { days: b.days } : {}),
            ...(b.note ? { note: b.note } : {}),
        });
        return { ok: true };
    });
    // ---------- exercise library administration ----------
    app.get('/api/admin/exercises', async (req) => {
        await requireAdmin(req, 'manage_exercises');
        const q = z.object({
            q: z.string().trim().max(80).optional(),
            scope: z.enum(['all', 'global', 'custom']).default('all'),
            limit: z.coerce.number().int().min(1).max(100).default(40),
            offset: z.coerce.number().int().min(0).default(0),
        }).parse(req.query);
        const needle = q.q ? `%${likeEscape(q.q)}%` : null;
        const { rows } = await pool.query(`SELECT e.id, e.owner_id, u.first_name AS owner_name, e.name, e.category, e.equipment, e.kind,
              e.primary_muscles, e.secondary_muscles, e.instructions, e.media_path, e.media_url, e.source
       FROM exercises e
       LEFT JOIN users u ON u.id = e.owner_id
       WHERE ($1::text IS NULL OR e.name ILIKE $1 OR COALESCE(e.category, '') ILIKE $1 OR COALESCE(e.equipment, '') ILIKE $1)
         AND (
           $2 = 'all'
           OR ($2 = 'global' AND e.owner_id IS NULL)
           OR ($2 = 'custom' AND e.owner_id IS NOT NULL)
         )
       ORDER BY (e.owner_id IS NOT NULL) DESC, e.name
       LIMIT $3 OFFSET $4`, [needle, q.scope, q.limit, q.offset]);
        return rows.map((r) => {
            const path = r.media_path ?? r.media_url;
            return {
                ...r,
                media_path: undefined,
                resolved_media_url: mediaUrl(config.mediaBaseUrl, path),
                media_kind: path ? mediaKind(path) : null,
            };
        });
    });
    const exerciseInputSchema = z.object({
        name: z.string().trim().min(1).max(80),
        category: z.string().trim().max(40).nullish(),
        equipment: z.string().trim().max(40).nullish(),
        kind: z.enum(['weights', 'bodyweight', 'timed', 'cardio']).default('weights'),
        primary_muscles: z.array(z.string().max(40)).max(8).default([]),
        instructions: z.string().trim().max(4000).nullish(),
        youtube_url: z.string().trim().max(500).nullish(),
    });
    function resolveYoutubeInput(raw) {
        if (raw === undefined)
            return undefined;
        if (!raw)
            return null;
        const yt = parseYouTubeId(raw);
        if (!yt)
            throw new HttpError(400, 'Enter a valid YouTube video URL.');
        return `https://www.youtube.com/watch?v=${yt}`;
    }
    app.post('/api/admin/exercises', async (req, reply) => {
        const admin = await requireAdmin(req, 'manage_exercises');
        const b = exerciseInputSchema.parse(req.body);
        const yt = resolveYoutubeInput(b.youtube_url) ?? null;
        const cat = b.category || categoryFor(null, b.primary_muscles);
        const { rows } = await pool.query(`INSERT INTO exercises (owner_id, name, category, primary_muscles, equipment, kind, instructions, media_url)
       VALUES (NULL, $1, $2, $3, $4, $5, $6, $7)
       RETURNING id, name, category, equipment, kind, primary_muscles, instructions, media_url`, [b.name, cat, b.primary_muscles.map((m) => m.toLowerCase()), b.equipment || null, b.kind, b.instructions || null, yt]);
        await audit(admin, 'create_global_exercise', 'exercise', rows[0].id, { name: b.name });
        return reply.code(201).send(rows[0]);
    });
    app.patch('/api/admin/exercises/:id', async (req) => {
        const admin = await requireAdmin(req, 'manage_exercises');
        const { id } = z.object({ id: uuid }).parse(req.params);
        const b = exerciseInputSchema.partial().parse(req.body);
        const yt = resolveYoutubeInput(b.youtube_url);
        const { rows } = await pool.query(`UPDATE exercises SET
         name = COALESCE($2, name),
         category = COALESCE($3, category),
         equipment = CASE WHEN $4 THEN $5 ELSE equipment END,
         kind = COALESCE($6, kind),
         primary_muscles = COALESCE($7, primary_muscles),
         instructions = CASE WHEN $8 THEN $9 ELSE instructions END,
         media_url = CASE WHEN $10 THEN $11 ELSE media_url END
       WHERE id = $1
       RETURNING id, name, category, equipment, kind, primary_muscles, instructions, media_url`, [
            id,
            b.name ?? null,
            b.category ?? null,
            b.equipment !== undefined,
            b.equipment ?? null,
            b.kind ?? null,
            b.primary_muscles ? b.primary_muscles.map((m) => m.toLowerCase()) : null,
            b.instructions !== undefined,
            b.instructions ?? null,
            yt !== undefined,
            yt ?? null,
        ]);
        if (!rows[0])
            throw new HttpError(404, 'Exercise not found');
        await audit(admin, 'update_exercise', 'exercise', id, { name: rows[0].name });
        return rows[0];
    });
    app.delete('/api/admin/exercises/:id', async (req, reply) => {
        const admin = await requireAdmin(req, 'manage_exercises');
        const { id } = z.object({ id: uuid }).parse(req.params);
        try {
            const r = await pool.query(`DELETE FROM exercises WHERE id = $1`, [id]);
            if (!r.rowCount)
                throw new HttpError(404, 'Exercise not found');
        }
        catch (e) {
            if (e.code === '23503') {
                throw new HttpError(409, 'This exercise is already referenced by existing workouts or routines.');
            }
            throw e;
        }
        await audit(admin, 'delete_exercise', 'exercise', id);
        return reply.code(204).send();
    });
    // ---------- moderation (reviews & comments) ----------
    app.get('/api/admin/moderation', async (req) => {
        await requireAdmin(req, 'moderate_content');
        const [reviews, comments] = await Promise.all([
            pool.query(`
        SELECT r.id, r.rating, r.body, r.anonymous, r.created_at,
               uc.id AS coach_id, uc.first_name AS coach_name,
               ul.id AS client_id, ul.first_name AS client_name
        FROM coach_reviews r
        JOIN users uc ON uc.id = r.coach_id
        JOIN users ul ON ul.id = r.client_id
        ORDER BY r.created_at DESC LIMIT 40
      `),
            pool.query(`
        SELECT c.id, c.body, c.created_at, c.workout_id, w.name AS workout_name,
               u.id AS author_id, u.first_name AS author_name
        FROM comments c
        JOIN users u ON u.id = c.author_id
        JOIN workouts w ON w.id = c.workout_id
        ORDER BY c.created_at DESC LIMIT 40
      `),
        ]);
        return { reviews: reviews.rows, comments: comments.rows };
    });
    app.delete('/api/admin/reviews/:id', async (req, reply) => {
        const admin = await requireAdmin(req, 'moderate_content');
        const { id } = z.object({ id: uuid }).parse(req.params);
        const r = await pool.query(`DELETE FROM coach_reviews WHERE id = $1`, [id]);
        if (!r.rowCount)
            throw new HttpError(404, 'Review not found');
        await audit(admin, 'delete_review', 'coach_review', id);
        return reply.code(204).send();
    });
    app.delete('/api/admin/comments/:id', async (req, reply) => {
        const admin = await requireAdmin(req, 'moderate_content');
        const { id } = z.object({ id: uuid }).parse(req.params);
        const r = await pool.query(`DELETE FROM comments WHERE id = $1`, [id]);
        if (!r.rowCount)
            throw new HttpError(404, 'Comment not found');
        await audit(admin, 'delete_comment', 'comment', id);
        return reply.code(204).send();
    });
    // ---------- subscription billing & Chapa configuration ----------
    app.get('/api/admin/billing', async (req) => {
        await requireAdmin(req, 'view_billing');
        const [rt, plansRes, paymentsRes, statsRes] = await Promise.all([
            loadBillingRuntime(),
            pool.query(`SELECT * FROM subscription_plans ORDER BY sort_order, price`),
            pool.query(`
        SELECT p.*, u.first_name AS user_name, u.username, a.email AS reviewed_by_email
        FROM payments p
        LEFT JOIN users u ON u.id = p.user_id
        LEFT JOIN admin_users a ON a.id = p.reviewed_by
        ORDER BY CASE p.status WHEN 'pending_review' THEN 0 WHEN 'pending' THEN 1 WHEN 'failed' THEN 2 ELSE 3 END, p.created_at DESC
        LIMIT 80
      `),
            pool.query(`
        SELECT
          (SELECT count(*)::int FROM users WHERE subscription_expires_at IS NOT NULL AND subscription_expires_at > now()) AS paid_subscribers,
          (SELECT count(*)::int FROM payments WHERE status = 'paid') AS paid_transactions,
          (SELECT count(*)::int FROM payments WHERE status = 'pending_review') AS pending_reviews,
          COALESCE((SELECT sum(amount) FROM payments WHERE status = 'paid'), 0)::numeric(12,2) AS total_revenue
      `),
        ]);
        return {
            settings: sanitizeBillingSettings(rt),
            plans: plansRes.rows,
            payments: paymentsRes.rows,
            metrics: statsRes.rows[0],
        };
    });
    app.put('/api/admin/billing/settings', async (req) => {
        const admin = await requireAdmin(req, 'manage_billing');
        const vetBankIds = VERIFY_ET_BANKS.map((x) => x.id);
        const b = z.object({
            trial_days: z.number().int().min(0).max(365).optional(),
            enforced: z.boolean().optional(),
            verify_et_enabled: z.boolean().optional(),
            verify_et_api_key: z.string().trim().max(240).optional(),
            verify_et_webhook_secret: z.string().trim().max(240).optional(),
            verify_et_telebirr: z.string().trim().max(80).nullish(),
            verify_et_cbe_account: z.string().trim().max(40).nullish(),
            verify_et_account_name: z.string().trim().max(80).nullish(),
            verify_et_instructions: z.string().trim().max(400).nullish(),
            verify_et_accounts: z.array(z.object({
                bank: z.enum(vetBankIds),
                enabled: z.boolean(),
                account_number: z.string().trim().max(80),
                account_name: z.string().trim().max(80),
            })).max(10).optional(),
            chapa_enabled: z.boolean().optional(),
            chapa_mode: z.enum(['test', 'live']).optional(),
            chapa_public_key: z.string().trim().max(200).nullish(),
            chapa_secret_key: z.string().trim().max(200).optional(),
            chapa_encryption_key: z.string().trim().max(200).optional(),
            chapa_webhook_secret: z.string().trim().max(200).optional(),
        }).parse(req.body);
        const encSecret = b.chapa_secret_key ? encryptSecret(b.chapa_secret_key, secret) : null;
        const encCrypt = b.chapa_encryption_key ? encryptSecret(b.chapa_encryption_key, secret) : null;
        const encHook = b.chapa_webhook_secret ? encryptSecret(b.chapa_webhook_secret, secret) : null;
        const encVetKey = b.verify_et_api_key ? encryptSecret(b.verify_et_api_key, secret) : null;
        const encVetHook = b.verify_et_webhook_secret ? encryptSecret(b.verify_et_webhook_secret, secret) : null;
        const normalizedAccounts = b.verify_et_accounts !== undefined ? resolveVerifyEtAccounts(b.verify_et_accounts) : null;
        await pool.query(`INSERT INTO billing_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING`);
        await pool.query(`UPDATE billing_settings SET
         trial_days = COALESCE($1, trial_days),
         enforced = COALESCE($2, enforced),
         verify_et_enabled = COALESCE($3, verify_et_enabled),
         verify_et_api_key_enc = COALESCE($4, verify_et_api_key_enc),
         verify_et_webhook_secret_enc = COALESCE($5, verify_et_webhook_secret_enc),
         verify_et_telebirr = CASE WHEN $6 THEN $7 ELSE verify_et_telebirr END,
         verify_et_cbe_account = CASE WHEN $8 THEN $9 ELSE verify_et_cbe_account END,
         verify_et_account_name = CASE WHEN $10 THEN $11 ELSE verify_et_account_name END,
         verify_et_instructions = CASE WHEN $12 THEN $13 ELSE verify_et_instructions END,
         verify_et_accounts = CASE WHEN $14 THEN $15::jsonb ELSE verify_et_accounts END,
         chapa_enabled = COALESCE($16, chapa_enabled),
         chapa_mode = COALESCE($17, chapa_mode),
         chapa_public_key = CASE WHEN $18 THEN $19 ELSE chapa_public_key END,
         chapa_secret_enc = COALESCE($20, chapa_secret_enc),
         chapa_encryption_enc = COALESCE($21, chapa_encryption_enc),
         chapa_webhook_secret_enc = COALESCE($22, chapa_webhook_secret_enc),
         updated_at = now()
       WHERE id = 1`, [
            b.trial_days ?? null,
            b.enforced ?? null,
            b.verify_et_enabled ?? null,
            encVetKey,
            encVetHook,
            b.verify_et_telebirr !== undefined, b.verify_et_telebirr || null,
            b.verify_et_cbe_account !== undefined, b.verify_et_cbe_account || null,
            b.verify_et_account_name !== undefined, b.verify_et_account_name || null,
            b.verify_et_instructions !== undefined, b.verify_et_instructions || null,
            normalizedAccounts !== null, JSON.stringify(normalizedAccounts ?? []),
            b.chapa_enabled ?? null,
            b.chapa_mode ?? null,
            b.chapa_public_key !== undefined, b.chapa_public_key || null,
            encSecret,
            encCrypt,
            encHook,
        ]);
        await audit(admin, 'update_billing_settings', 'billing_settings', '1', {
            ...(b.trial_days !== undefined ? { trial_days: b.trial_days } : {}),
            ...(b.enforced !== undefined ? { enforced: b.enforced } : {}),
            ...(b.verify_et_enabled !== undefined ? { verify_et_enabled: b.verify_et_enabled } : {}),
            ...(b.chapa_enabled !== undefined ? { chapa_enabled: b.chapa_enabled } : {}),
            ...(b.chapa_mode ? { chapa_mode: b.chapa_mode } : {}),
            ...(encVetKey ? { updated_verify_et_key: true } : {}),
            ...(encSecret ? { updated_chapa_secret_key: true } : {}),
        });
        return sanitizeBillingSettings(await loadBillingRuntime());
    });
    const planBody = z.object({
        name: z.string().trim().min(2).max(60),
        description: z.string().trim().max(240).nullish(),
        price: z.number().positive().max(1_000_000),
        currency: z.enum(['ETB', 'USD']).default('ETB'),
        interval_unit: z.enum(['day', 'month', 'year']),
        interval_count: z.number().int().min(1).max(36).default(1),
        badge: z.string().trim().max(40).nullish(),
        features: z.array(z.string().trim().min(1).max(100)).max(10).default([]),
        active: z.boolean().default(true),
        sort_order: z.number().int().min(0).max(999).default(0),
    });
    app.post('/api/admin/billing/plans', async (req, reply) => {
        const admin = await requireAdmin(req, 'manage_billing');
        const b = planBody.parse(req.body);
        const { rows } = await pool.query(`INSERT INTO subscription_plans (name, description, price, currency, interval_unit, interval_count, badge, features, active, sort_order)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       RETURNING *`, [b.name, b.description || null, b.price, b.currency, b.interval_unit, b.interval_count, b.badge || null, b.features, b.active, b.sort_order]);
        await audit(admin, 'create_plan', 'subscription_plan', rows[0].id, { name: b.name, price: b.price, currency: b.currency });
        return reply.code(201).send(rows[0]);
    });
    app.patch('/api/admin/billing/plans/:id', async (req) => {
        const admin = await requireAdmin(req, 'manage_billing');
        const { id } = z.object({ id: uuid }).parse(req.params);
        const b = planBody.partial().parse(req.body);
        const { rows } = await pool.query(`UPDATE subscription_plans SET
         name = COALESCE($2, name),
         description = CASE WHEN $3 THEN $4 ELSE description END,
         price = COALESCE($5, price),
         currency = COALESCE($6, currency),
         interval_unit = COALESCE($7, interval_unit),
         interval_count = COALESCE($8, interval_count),
         badge = CASE WHEN $9 THEN $10 ELSE badge END,
         features = COALESCE($11, features),
         active = COALESCE($12, active),
         sort_order = COALESCE($13, sort_order),
         updated_at = now()
       WHERE id = $1
       RETURNING *`, [
            id,
            b.name ?? null,
            b.description !== undefined, b.description || null,
            b.price ?? null,
            b.currency ?? null,
            b.interval_unit ?? null,
            b.interval_count ?? null,
            b.badge !== undefined, b.badge || null,
            b.features ?? null,
            b.active ?? null,
            b.sort_order ?? null,
        ]);
        if (!rows[0])
            throw new HttpError(404, 'Plan not found');
        await audit(admin, 'update_plan', 'subscription_plan', id, { name: rows[0].name, price: rows[0].price, active: rows[0].active });
        return rows[0];
    });
    app.delete('/api/admin/billing/plans/:id', async (req, reply) => {
        const admin = await requireAdmin(req, 'manage_billing');
        const { id } = z.object({ id: uuid }).parse(req.params);
        const r = await pool.query(`DELETE FROM subscription_plans WHERE id = $1`, [id]);
        if (!r.rowCount)
            throw new HttpError(404, 'Plan not found');
        await audit(admin, 'delete_plan', 'subscription_plan', id);
        return reply.code(204).send();
    });
    app.post('/api/admin/billing/payments/:txRef/verify', async (req) => {
        const admin = await requireAdmin(req, 'manage_billing');
        const { txRef } = z.object({ txRef: z.string().trim().min(6).max(120) }).parse(req.params);
        const res = await verifyAndFulfillPayment(txRef);
        await audit(admin, 'verify_payment_manual', 'payment', txRef, res);
        return res;
    });
    app.post('/api/admin/billing/payments/:txRef/review', async (req) => {
        const admin = await requireAdmin(req, 'manage_billing');
        const { txRef } = z.object({ txRef: z.string().trim().min(6).max(120) }).parse(req.params);
        const b = z.object({
            decision: z.enum(['approve', 'reject']),
            note: z.string().trim().max(400).optional(),
        }).parse(req.body);
        const payment = (await pool.query(`SELECT id, user_id, plan_name, provider, bank, external_ref, status
         FROM payments WHERE tx_ref = $1`, [txRef])).rows[0];
        if (!payment)
            throw new HttpError(404, 'Payment not found');
        if (payment.status === 'paid')
            throw new HttpError(409, 'This payment is already approved.');
        if (b.decision === 'approve') {
            try {
                await grantSubscriptionInTx(txRef, {
                    upstreamRef: null,
                    method: payment.bank ? `manual (${payment.bank})` : 'manual',
                    externalRef: payment.external_ref,
                    reviewNote: b.note ?? 'Approved manually',
                    reviewedBy: admin.id,
                });
            }
            catch (e) {
                if (e.code === '23505') {
                    throw new HttpError(409, 'This bank transaction reference has already been approved on another payment.');
                }
                throw e;
            }
            await audit(admin, 'payment_approve_manual', 'payment', txRef, {
                plan: payment.plan_name,
                bank: payment.bank,
                external_ref: payment.external_ref,
                ...(b.note ? { note: b.note } : {}),
            });
            return { ok: true, status: 'paid' };
        }
        await pool.query(`UPDATE payments
       SET status = 'rejected',
           review_note = $2,
           reviewed_by = $3,
           reviewed_at = now()
       WHERE id = $1`, [payment.id, b.note || 'Rejected after manual verification', admin.id]);
        await audit(admin, 'payment_reject_manual', 'payment', txRef, {
            plan: payment.plan_name,
            bank: payment.bank,
            external_ref: payment.external_ref,
            ...(b.note ? { note: b.note } : {}),
        });
        return { ok: true, status: 'rejected' };
    });
    // ---------- customer support Telegram handle & feedback inbox ----------
    app.get('/api/admin/feedback', async (req) => {
        await requireAdmin(req, 'view_users');
        const q = z.object({
            status: z.enum(['all', 'new', 'read']).default('all'),
        }).parse(req.query);
        const [rt, itemsRes, unreadRes] = await Promise.all([
            loadBillingRuntime(),
            pool.query(`SELECT f.id, f.user_id, f.category, f.message, f.status, f.read_at, f.created_at,
                u.first_name AS user_name, u.username, u.is_trainer, a.email AS read_by_email
         FROM user_feedback f
         LEFT JOIN users u ON u.id = f.user_id
         LEFT JOIN admin_users a ON a.id = f.read_by
         WHERE ($1 = 'all' OR f.status = $1)
         ORDER BY CASE f.status WHEN 'new' THEN 0 ELSE 1 END, f.created_at DESC
         LIMIT 100`, [q.status]),
            pool.query(`SELECT count(*)::int AS n FROM user_feedback WHERE status = 'new'`),
        ]);
        return {
            support_telegram_username: rt.support_telegram_username || null,
            unread_count: unreadRes.rows[0]?.n ?? 0,
            items: itemsRes.rows,
        };
    });
    app.put('/api/admin/support-contact', async (req) => {
        const admin = await requireAdmin(req, 'support_actions');
        const b = z.object({
            support_telegram_username: z.string().trim().max(120).nullish(),
        }).parse(req.body ?? {});
        let handle = (b.support_telegram_username ?? '')
            .trim()
            .replace(/^https?:\/\/(www\.)?(t\.me|telegram\.me)\//i, '')
            .replace(/^@+/, '')
            .replace(/[/?#].*$/, '');
        if (!handle) {
            handle = null;
        }
        else if (!/^[a-zA-Z0-9_]{3,32}$/.test(handle)) {
            throw new HttpError(400, 'Enter a valid Telegram username (3–32 letters, numbers, or underscores).');
        }
        await pool.query(`INSERT INTO billing_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING`);
        await pool.query(`UPDATE billing_settings SET support_telegram_username = $1, updated_at = now() WHERE id = 1`, [handle]);
        await audit(admin, 'update_support_contact', 'billing_settings', '1', { support_telegram_username: handle });
        return { support_telegram_username: handle };
    });
    app.patch('/api/admin/feedback/:id', async (req) => {
        const admin = await requireAdmin(req, 'support_actions');
        const { id } = z.object({ id: uuid }).parse(req.params);
        const b = z.object({ status: z.enum(['new', 'read']) }).parse(req.body);
        const { rows } = await pool.query(`UPDATE user_feedback
       SET status = $2,
           read_by = CASE WHEN $2 = 'read' THEN $3 ELSE NULL END,
           read_at = CASE WHEN $2 = 'read' THEN now() ELSE NULL END
       WHERE id = $1
       RETURNING id, status, read_at`, [id, b.status, admin.id]);
        if (!rows[0])
            throw new HttpError(404, 'Feedback entry not found.');
        await audit(admin, 'update_feedback_status', 'user_feedback', id, { status: b.status });
        return rows[0];
    });
    // ---------- developer & system diagnostics ----------
    app.get('/api/admin/system', async (req) => {
        await requireAdmin(req, 'view_telemetry');
        const [pgMeta, tableCounts] = await Promise.all([
            pool.query(`SELECT version() AS version, pg_database_size(current_database())::bigint AS db_bytes`),
            pool.query(`
        SELECT
          (SELECT count(*)::int FROM users) AS users,
          (SELECT count(*)::int FROM workouts) AS workouts,
          (SELECT count(*)::int FROM sets) AS sets,
          (SELECT count(*)::int FROM routines) AS routines,
          (SELECT count(*)::int FROM exercises) AS exercises,
          (SELECT count(*)::int FROM coach_links) AS coach_links,
          (SELECT count(*)::int FROM coach_reviews) AS coach_reviews,
          (SELECT count(*)::int FROM progress_photos) AS progress_photos,
          (SELECT count(*)::int FROM admin_users) AS admin_users,
          (SELECT count(*)::int FROM admin_audit_logs) AS audit_logs
      `),
        ]);
        const mem = process.memoryUsage();
        const p = pool;
        return {
            runtime: {
                node: process.version,
                platform: process.platform,
                uptime_seconds: Math.round(process.uptime()),
                env: process.env.NODE_ENV ?? 'development',
                vercel: Boolean(process.env.VERCEL),
                rss_mb: Math.round(mem.rss / 1024 / 1024),
                heap_used_mb: Math.round(mem.heapUsed / 1024 / 1024),
                heap_total_mb: Math.round(mem.heapTotal / 1024 / 1024),
            },
            config: {
                media_cdn_configured: Boolean(config.mediaBaseUrl),
                allow_dev_auth: config.allowDevAuth,
                review_min_days: config.reviewMinDays,
                admin_key_configured: Boolean(config.adminKey),
                bot_username: config.botUsername,
                mini_app_short_name: config.miniAppShortName,
            },
            database: {
                version: String(pgMeta.rows[0]?.version ?? '').split(',')[0],
                size_mb: Math.round((Number(pgMeta.rows[0]?.db_bytes ?? 0) / 1024 / 1024) * 100) / 100,
                pool: {
                    total: p.totalCount ?? 0,
                    idle: p.idleCount ?? 0,
                    waiting: p.waitingCount ?? 0,
                },
                tables: tableCounts.rows[0],
            },
            telemetry: telemetrySnapshot(),
        };
    });
    // ---------- audit log & team management ----------
    app.get('/api/admin/audit', async (req) => {
        await requireAdmin(req, 'view_audit');
        const q = z.object({
            q: z.string().trim().max(80).optional(),
            limit: z.coerce.number().int().min(1).max(100).default(50),
            offset: z.coerce.number().int().min(0).default(0),
        }).parse(req.query);
        const needle = q.q ? `%${likeEscape(q.q)}%` : null;
        const { rows } = await pool.query(`SELECT id, admin_email, admin_role, action, target_type, target_id, details, created_at
       FROM admin_audit_logs
       WHERE ($1::text IS NULL OR admin_email ILIKE $1 OR action ILIKE $1 OR COALESCE(target_id, '') ILIKE $1)
       ORDER BY created_at DESC
       LIMIT $2 OFFSET $3`, [needle, q.limit, q.offset]);
        return rows;
    });
    app.get('/api/admin/team', async (req) => {
        await requireAdmin(req, 'manage_team');
        const { rows } = await pool.query(`SELECT id, email, name, role, active, last_login_at, created_at
       FROM admin_users
       ORDER BY CASE role WHEN 'owner' THEN 0 WHEN 'sysadmin' THEN 1 WHEN 'developer' THEN 2 ELSE 3 END, created_at`);
        return rows;
    });
    app.post('/api/admin/team', async (req, reply) => {
        const actor = await requireAdmin(req, 'manage_team');
        const b = z.object({
            email: emailSchema,
            name: z.string().trim().min(2).max(80),
            role: z.enum(ADMIN_ROLES),
            password: z.string().min(8).max(128),
        }).parse(req.body);
        if (b.role === 'owner' && actor.role !== 'owner') {
            throw new HttpError(403, 'Only an Owner can create another Owner account.');
        }
        try {
            const { rows } = await pool.query(`INSERT INTO admin_users (email, name, role, password_hash)
         VALUES ($1, $2, $3, $4)
         RETURNING id, email, name, role, active, last_login_at, created_at`, [b.email, b.name, b.role, hashPassword(b.password)]);
            await audit(actor, 'create_team_member', 'admin_user', rows[0].id, { email: b.email, role: b.role });
            return reply.code(201).send(rows[0]);
        }
        catch (e) {
            if (e.code === '23505')
                throw new HttpError(409, 'An admin account with that email already exists.');
            throw e;
        }
    });
    app.patch('/api/admin/team/:id', async (req) => {
        const actor = await requireAdmin(req, 'manage_team');
        const { id } = z.object({ id: uuid }).parse(req.params);
        const b = z.object({
            role: z.enum(ADMIN_ROLES).optional(),
            active: z.boolean().optional(),
            password: z.string().min(8).max(128).optional(),
        }).parse(req.body);
        const targetRow = (await pool.query(`SELECT id, email, role, active FROM admin_users WHERE id = $1`, [id])).rows[0];
        if (!targetRow)
            throw new HttpError(404, 'Team member not found');
        if (id === actor.id && b.active === false)
            throw new HttpError(400, 'You cannot deactivate your own account.');
        if ((targetRow.role === 'owner' || b.role === 'owner') && actor.role !== 'owner') {
            throw new HttpError(403, 'Only an Owner can modify Owner accounts.');
        }
        const { rows } = await pool.query(`UPDATE admin_users SET
         role = COALESCE($2, role),
         active = COALESCE($3, active),
         password_hash = COALESCE($4, password_hash)
       WHERE id = $1
       RETURNING id, email, name, role, active, last_login_at, created_at`, [id, b.role ?? null, b.active ?? null, b.password ? hashPassword(b.password) : null]);
        await audit(actor, 'update_team_member', 'admin_user', id, {
            email: targetRow.email,
            ...(b.role ? { role: b.role } : {}),
            ...(b.active !== undefined ? { active: b.active } : {}),
            ...(b.password ? { password_reset: true } : {}),
        });
        return rows[0];
    });
}
