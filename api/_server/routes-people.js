import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { notify } from "./bot.js";
import { config } from "./config.js";
import { pool } from "./db.js";
import { activeLink, assertCanView, HttpError } from "./access.js";
import { ageFrom, cleanMemberProfile, FitnessError, goalGuidance } from "./fitness.js";
import { cleanCoachProfile, cleanReview, CoachError, inviteDecision, profileCompleteness, requestDecision, reviewEligibility, summarizeRatings, } from "./coach.js";
import { decodeJpeg, MAX_THUMB_BYTES } from "./photos.js";
import { hashPin, PIN_RE, verifyPin } from "./pin.js";
const uuid = z.string().uuid();
const likeEscape = (s) => s.replace(/[\\%_]/g, '\\$&');
/** Runs a validation and turns its error into a 400 the app can show next to the form. */
function valid(fn) {
    try {
        return fn();
    }
    catch (e) {
        if (e instanceof FitnessError || e instanceof CoachError)
            throw new HttpError(400, e.message);
        throw e;
    }
}
const requireTrainer = (req) => {
    if (!req.user.is_trainer)
        throw new HttpError(403, 'Switch on trainer mode in Settings first.');
};
const blank = (v) => v === undefined || v === null || v === '';
async function ratingOf(coachId) {
    const { rows } = await pool.query(`SELECT rating FROM coach_reviews WHERE coach_id = $1`, [coachId]);
    return summarizeRatings(rows.map((r) => r.rating));
}
export function registerPeopleRoutes(app) {
    // ===================== member profile and goals =====================
    async function loadProfile(uid, withWeight) {
        const p = (await pool.query(`SELECT * FROM member_profiles WHERE user_id = $1`, [uid])).rows[0];
        const w = withWeight ? (await pool.query(`SELECT weight_kg FROM body_metrics WHERE user_id = $1 ORDER BY day DESC LIMIT 1`, [uid])).rows[0] : null;
        return { profile: p ?? null, age: ageFrom(p?.birth_date ?? null), weight_kg: w?.weight_kg ?? null };
    }
    app.get('/api/profile', async (req) => loadProfile(req.user.id, true));
    app.put('/api/profile', async (req) => {
        const raw = (req.body ?? {});
        const p = valid(() => cleanMemberProfile(raw));
        let weight = null;
        if (!blank(raw.weight_kg)) {
            weight = Number(raw.weight_kg);
            if (!Number.isFinite(weight) || weight < 20 || weight > 500)
                throw new HttpError(400, 'Weight must be between 20 and 500 kg.');
        }
        const day = typeof raw.weight_day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.weight_day) ? raw.weight_day : new Date().toISOString().slice(0, 10);
        await pool.query(`INSERT INTO member_profiles (user_id, birth_date, gender, height_cm, target_weight_kg, waist_cm, chest_cm, hips_cm, arm_cm, thigh_cm,
                                    body_fat_pct, goals, goal_notes, experience, days_per_week, limitations, updated_at)
       VALUES ($1, $2::date, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, now())
       ON CONFLICT (user_id) DO UPDATE SET birth_date = EXCLUDED.birth_date, gender = EXCLUDED.gender, height_cm = EXCLUDED.height_cm,
         target_weight_kg = EXCLUDED.target_weight_kg, waist_cm = EXCLUDED.waist_cm, chest_cm = EXCLUDED.chest_cm, hips_cm = EXCLUDED.hips_cm,
         arm_cm = EXCLUDED.arm_cm, thigh_cm = EXCLUDED.thigh_cm, body_fat_pct = EXCLUDED.body_fat_pct, goals = EXCLUDED.goals,
         goal_notes = EXCLUDED.goal_notes, experience = EXCLUDED.experience, days_per_week = EXCLUDED.days_per_week,
         limitations = EXCLUDED.limitations, updated_at = now()`, [req.user.id, p.birth_date, p.gender, p.height_cm, p.target_weight_kg, p.waist_cm, p.chest_cm, p.hips_cm, p.arm_cm, p.thigh_cm,
            p.body_fat_pct, p.goals, p.goal_notes, p.experience, p.days_per_week, p.limitations]);
        if (weight != null) {
            await pool.query(`INSERT INTO body_metrics (user_id, day, weight_kg) VALUES ($1, $2::date, $3)
         ON CONFLICT (user_id, day) DO UPDATE SET weight_kg = EXCLUDED.weight_kg`, [req.user.id, day, weight]);
        }
        return loadProfile(req.user.id, true);
    });
    // What a coach sees: the profile if the member allows it, and the weight only if body weight is shared too.
    app.get('/api/coach/clients/:traineeId/profile', async (req) => {
        const { traineeId } = z.object({ traineeId: uuid }).parse(req.params);
        await assertCanView(pool, req.user.id, traineeId, 'profile');
        const link = await activeLink(pool, req.user.id, traineeId);
        const weightShared = req.user.id === traineeId || link?.can_view_body === true;
        const { profile, age, weight_kg } = await loadProfile(traineeId, weightShared);
        return { profile, age, weight_kg, weight_shared: weightShared, guidance: profile ? goalGuidance(profile) : [] };
    });
    // ===================== direct invitations =====================
    // A trainer searches registered, discoverable customers by name or Telegram username.
    app.get('/api/coach/search', async (req) => {
        requireTrainer(req);
        const { q } = z.object({ q: z.string().trim().min(2).max(60) }).parse(req.query);
        const term = likeEscape(q.replace(/^@/, ''));
        const { rows } = await pool.query(`SELECT u.id AS user_id, u.first_name, u.username, u.gym_name, u.location,
              (u.photo IS NOT NULL) AS has_photo, u.photo_updated_at, COALESCE(cl.status, 'none') AS relation
       FROM users u LEFT JOIN coach_links cl ON cl.trainer_id = $1 AND cl.trainee_id = u.id
       WHERE u.id <> $1 AND u.onboarded_at IS NOT NULL AND u.discoverable
         AND (u.first_name ILIKE $2 OR u.username ILIKE $2) AND COALESCE(cl.status, 'none') <> 'active'
       ORDER BY (u.first_name ILIKE $3 OR u.username ILIKE $3) DESC, u.first_name LIMIT 20`, [req.user.id, `%${term}%`, `${term}%`]);
        return rows;
    });
    app.post('/api/coach/invitations', async (req, reply) => {
        requireTrainer(req);
        const { user_id } = z.object({ user_id: uuid }).parse(req.body);
        if (user_id === req.user.id)
            throw new HttpError(400, 'You cannot invite yourself.');
        const target = (await pool.query(`SELECT id, first_name, telegram_id FROM users WHERE id = $1 AND onboarded_at IS NOT NULL AND discoverable`, [user_id])).rows[0];
        if (!target)
            throw new HttpError(404, 'That person was not found.');
        const existing = (await pool.query(`SELECT id, status, responded_at FROM coach_links WHERE trainer_id = $1 AND trainee_id = $2`, [req.user.id, user_id])).rows[0] ?? null;
        const pending = (await pool.query(`SELECT count(*)::int AS n FROM coach_links WHERE trainer_id = $1 AND status = 'invited'`, [req.user.id])).rows[0].n;
        const decision = inviteDecision(existing, pending, new Date());
        if (decision.action === 'blocked')
            throw new HttpError(409, decision.reason);
        if (decision.action === 'accept_existing') {
            await pool.query(`UPDATE coach_links SET status = 'active', responded_at = now(), accepted_at = COALESCE(accepted_at, now()) WHERE id = $1`, [existing.id]);
            await notify(target.telegram_id, `${req.user.first_name} accepted your coaching request! Open the app to connect.`);
            return reply.code(200).send({ ok: true, status: 'active' });
        }
        if (decision.action === 'create') {
            await pool.query(`INSERT INTO coach_links (trainer_id, trainee_id, invite_token, status, invited_at) VALUES ($1, $2, $3, 'invited', now())`, [req.user.id, user_id, randomBytes(16).toString('base64url')]);
        }
        else {
            await pool.query(`UPDATE coach_links SET status = 'invited', invited_at = now(), responded_at = NULL WHERE id = $1`, [existing.id]);
        }
        await notify(target.telegram_id, `${req.user.first_name} invited you to train together on LiftLink. Open the app to accept or decline.`);
        return reply.code(201).send({ ok: true });
    });
    // ===================== trainee search & coaching requests =====================
    // Any member (including trainers seeking a coach) browses or searches discoverable trainers.
    app.get('/api/coaches/search', async (req) => {
        const { q, specialization } = z
            .object({
            q: z.string().trim().max(60).optional(),
            specialization: z.string().trim().max(40).optional(),
        })
            .parse(req.query);
        const cleanedQ = q ? q.replace(/^@/, '').trim() : '';
        const term = cleanedQ ? `%${likeEscape(cleanedQ)}%` : null;
        const prefix = cleanedQ ? `${likeEscape(cleanedQ)}%` : null;
        const spec = specialization?.trim() || null;
        const { rows } = await pool.query(`SELECT u.id AS user_id, u.first_name, u.username, cp.full_name,
              COALESCE(cp.gym_name, u.gym_name) AS gym_name,
              COALESCE(cp.location, u.location) AS location,
              cp.bio, COALESCE(cp.specializations, '{}') AS specializations,
              COALESCE(cp.formats, '{}') AS formats, cp.years_experience, cp.availability,
              (u.photo IS NOT NULL) AS has_photo, u.photo_updated_at,
              COALESCE(cl.status, 'none') AS relation, cl.id AS link_id,
              (SELECT round(avg(rating)::numeric, 1) FROM coach_reviews WHERE coach_id = u.id) AS rating_average,
              (SELECT count(*) FROM coach_reviews WHERE coach_id = u.id)::int AS rating_count
       FROM users u
       LEFT JOIN coach_profiles cp ON cp.user_id = u.id
       LEFT JOIN coach_links cl ON cl.trainer_id = u.id AND cl.trainee_id = $1
       WHERE u.is_trainer = true
         AND u.id <> $1
         AND u.onboarded_at IS NOT NULL
         AND u.discoverable
         AND ($2::text IS NULL
              OR u.first_name ILIKE $2
              OR u.username ILIKE $2
              OR COALESCE(cp.full_name, '') ILIKE $2
              OR COALESCE(cp.gym_name, u.gym_name, '') ILIKE $2
              OR COALESCE(cp.location, u.location, '') ILIKE $2
              OR COALESCE(cp.bio, '') ILIKE $2)
         AND ($4::text IS NULL OR $4 = ANY(COALESCE(cp.specializations, '{}')))
       ORDER BY (COALESCE(cl.status, 'none') = 'active') DESC,
                (CASE WHEN $3::text IS NOT NULL AND (u.first_name ILIKE $3 OR COALESCE(cp.full_name, '') ILIKE $3 OR u.username ILIKE $3) THEN 1 ELSE 0 END) DESC,
                (SELECT count(*) FROM coach_reviews WHERE coach_id = u.id) DESC,
                (cp.bio IS NOT NULL) DESC,
                u.first_name
       LIMIT 30`, [req.user.id, term, prefix, spec]);
        return rows;
    });
    // A trainee (or a trainer wanting their own coach) sends a coaching request to a trainer.
    app.post('/api/coach-requests', async (req, reply) => {
        const { coach_id } = z.object({ coach_id: uuid }).parse(req.body);
        if (coach_id === req.user.id)
            throw new HttpError(400, 'You cannot ask yourself to be your coach.');
        const coach = (await pool.query(`SELECT id, first_name, telegram_id FROM users WHERE id = $1 AND is_trainer = true AND onboarded_at IS NOT NULL AND discoverable`, [coach_id])).rows[0];
        if (!coach)
            throw new HttpError(404, 'That trainer was not found.');
        const existing = (await pool.query(`SELECT id, status, responded_at FROM coach_links WHERE trainer_id = $1 AND trainee_id = $2`, [coach_id, req.user.id])).rows[0] ?? null;
        const pending = (await pool.query(`SELECT count(*)::int AS n FROM coach_links WHERE trainee_id = $1 AND status = 'requested'`, [req.user.id])).rows[0].n;
        const decision = requestDecision(existing, pending, new Date());
        if (decision.action === 'blocked')
            throw new HttpError(409, decision.reason);
        if (decision.action === 'accept_existing') {
            await pool.query(`UPDATE coach_links SET status = 'active', responded_at = now(), accepted_at = COALESCE(accepted_at, now()) WHERE id = $1`, [existing.id]);
            await notify(coach.telegram_id, `${req.user.first_name} accepted your coaching invitation and is now your client.`);
            return reply.code(200).send({ ok: true, status: 'active' });
        }
        if (decision.action === 'create') {
            await pool.query(`INSERT INTO coach_links (trainer_id, trainee_id, invite_token, status, invited_at)
         VALUES ($1, $2, $3, 'requested', now())`, [coach_id, req.user.id, randomBytes(16).toString('base64url')]);
        }
        else {
            await pool.query(`UPDATE coach_links SET status = 'requested', invited_at = now(), responded_at = NULL WHERE id = $1`, [existing.id]);
        }
        await notify(coach.telegram_id, `${req.user.first_name} sent you a coaching request on LiftLink. Open the Clients tab to accept or decline.`);
        return reply.code(201).send({ ok: true, status: 'requested' });
    });
    app.get('/api/coach-requests', async (req) => {
        const { rows } = await pool.query(`SELECT cl.id, cl.status, cl.invited_at, cl.responded_at, u.id AS coach_id, u.first_name,
              cp.full_name, COALESCE(cp.gym_name, u.gym_name) AS gym_name, COALESCE(cp.location, u.location) AS location,
              (u.photo IS NOT NULL) AS has_photo, u.photo_updated_at
       FROM coach_links cl
       JOIN users u ON u.id = cl.trainer_id
       LEFT JOIN coach_profiles cp ON cp.user_id = u.id
       WHERE cl.trainee_id = $1 AND cl.status IN ('requested', 'declined') AND cl.invited_at IS NOT NULL
       ORDER BY cl.invited_at DESC LIMIT 30`, [req.user.id]);
        return rows;
    });
    app.delete('/api/coach-requests/:id', async (req, reply) => {
        const { id } = z.object({ id: uuid }).parse(req.params);
        const link = (await pool.query(`SELECT accepted_at FROM coach_links WHERE id = $1 AND trainee_id = $2 AND status = 'requested'`, [id, req.user.id])).rows[0];
        if (!link)
            throw new HttpError(404, 'Coaching request not found.');
        if (link.accepted_at)
            await pool.query(`UPDATE coach_links SET status = 'ended' WHERE id = $1`, [id]);
        else
            await pool.query(`DELETE FROM coach_links WHERE id = $1`, [id]);
        return reply.code(204).send();
    });
    // Incoming coaching requests seen by trainers in their Clients tab.
    app.get('/api/coach/requests', async (req) => {
        requireTrainer(req);
        const { rows } = await pool.query(`SELECT cl.id, cl.invited_at, u.id AS trainee_id, u.first_name, u.username, u.gym_name, u.location,
              (u.photo IS NOT NULL) AS has_photo, u.photo_updated_at
       FROM coach_links cl JOIN users u ON u.id = cl.trainee_id
       WHERE cl.trainer_id = $1 AND cl.status = 'requested'
       ORDER BY cl.invited_at DESC LIMIT 50`, [req.user.id]);
        return rows;
    });
    async function respondCoachRequest(req, accept) {
        requireTrainer(req);
        const { id } = z.object({ id: uuid }).parse(req.params);
        const { rows } = await pool.query(`UPDATE coach_links SET status = $3, responded_at = now(), accepted_at = CASE WHEN $4 THEN now() ELSE accepted_at END
       WHERE id = $1 AND trainer_id = $2 AND status = 'requested' RETURNING trainee_id`, [id, req.user.id, accept ? 'active' : 'declined', accept]);
        if (!rows[0])
            throw new HttpError(404, 'This coaching request is no longer open.');
        const t = (await pool.query(`SELECT telegram_id FROM users WHERE id = $1`, [rows[0].trainee_id])).rows[0];
        await notify(t.telegram_id, accept
            ? `${req.user.first_name} accepted your coaching request! Open the Coach tab to chat or manage sharing.`
            : `${req.user.first_name} declined your coaching request.`);
        return { ok: true };
    }
    app.post('/api/coach/requests/:id/accept', async (req) => respondCoachRequest(req, true));
    app.post('/api/coach/requests/:id/decline', async (req) => respondCoachRequest(req, false));
    app.get('/api/coach/invitations', async (req) => {
        requireTrainer(req);
        const { rows } = await pool.query(`SELECT cl.id, cl.status, cl.invited_at, cl.responded_at, u.id AS trainee_id, u.first_name, u.gym_name, u.location,
              (u.photo IS NOT NULL) AS has_photo, u.photo_updated_at
       FROM coach_links cl JOIN users u ON u.id = cl.trainee_id
       WHERE cl.trainer_id = $1 AND cl.status IN ('invited', 'declined') AND cl.invited_at IS NOT NULL
       ORDER BY cl.invited_at DESC LIMIT 50`, [req.user.id]);
        return rows;
    });
    app.delete('/api/coach/invitations/:id', async (req, reply) => {
        requireTrainer(req);
        const { id } = z.object({ id: uuid }).parse(req.params);
        const link = (await pool.query(`SELECT accepted_at FROM coach_links WHERE id = $1 AND trainer_id = $2 AND status = 'invited'`, [id, req.user.id])).rows[0];
        if (!link)
            throw new HttpError(404, 'Invitation not found');
        // A link that was once accepted stays as history (so past clients can still review); a never-accepted one is removed.
        if (link.accepted_at)
            await pool.query(`UPDATE coach_links SET status = 'ended' WHERE id = $1`, [id]);
        else
            await pool.query(`DELETE FROM coach_links WHERE id = $1`, [id]);
        return reply.code(204).send();
    });
    // What a customer sees: who invited them, with the coach's rating, so they can decide.
    app.get('/api/invitations', async (req) => {
        const { rows } = await pool.query(`SELECT cl.id, cl.invited_at, u.id AS coach_id, u.first_name, cp.full_name, cp.gym_name, cp.location,
              (u.photo IS NOT NULL) AS has_photo, u.photo_updated_at,
              (SELECT round(avg(rating)::numeric, 1) FROM coach_reviews WHERE coach_id = u.id) AS rating_average,
              (SELECT count(*) FROM coach_reviews WHERE coach_id = u.id)::int AS rating_count
       FROM coach_links cl JOIN users u ON u.id = cl.trainer_id LEFT JOIN coach_profiles cp ON cp.user_id = u.id
       WHERE cl.trainee_id = $1 AND cl.status = 'invited' ORDER BY cl.invited_at DESC`, [req.user.id]);
        return rows;
    });
    async function respond(req, accept) {
        const { id } = z.object({ id: uuid }).parse(req.params);
        const { rows } = await pool.query(`UPDATE coach_links SET status = $3, responded_at = now(), accepted_at = CASE WHEN $4 THEN now() ELSE accepted_at END
       WHERE id = $1 AND trainee_id = $2 AND status = 'invited' RETURNING trainer_id`, [id, req.user.id, accept ? 'active' : 'declined', accept]);
        if (!rows[0])
            throw new HttpError(404, 'This invitation is no longer open.');
        const t = (await pool.query(`SELECT telegram_id FROM users WHERE id = $1`, [rows[0].trainer_id])).rows[0];
        await notify(t.telegram_id, accept ? `${req.user.first_name} accepted your invitation and is now your client.` : `${req.user.first_name} declined your invitation.`);
        return { ok: true };
    }
    app.post('/api/invitations/:id/accept', async (req) => respond(req, true));
    app.post('/api/invitations/:id/decline', async (req) => respond(req, false));
    // ===================== coach profiles and reviews =====================
    const PROFILE_COLUMNS = `full_name, gym_name, location, bio, specializations, expertise, qualifications, years_experience, approach, languages, formats, availability`;
    async function ownCoachProfile(uid) {
        const r = (await pool.query(`SELECT cp.full_name, cp.gym_name, cp.location, cp.bio, cp.specializations, cp.expertise, cp.qualifications,
                cp.years_experience, cp.approach, cp.languages, cp.formats, cp.availability,
                (u.photo IS NOT NULL) AS has_photo, u.photo_updated_at
         FROM users u LEFT JOIN coach_profiles cp ON cp.user_id = u.id WHERE u.id = $1`, [uid])).rows[0];
        const profile = cleanCoachProfile(r ?? {});
        const hasPhoto = Boolean(r?.has_photo);
        return { profile, has_photo: hasPhoto, photo_updated_at: r?.photo_updated_at ?? null, completeness: profileCompleteness(profile, hasPhoto), rating: await ratingOf(uid) };
    }
    async function saveUserPhoto(uid, body) {
        const { image_base64 } = z.object({ image_base64: z.string().min(8).max(220_000) }).parse(body);
        let bytes;
        try {
            bytes = decodeJpeg(image_base64, MAX_THUMB_BYTES);
        }
        catch (e) {
            throw new HttpError(400, e.message);
        }
        const { rows } = await pool.query(`UPDATE users SET photo = $2, photo_updated_at = now() WHERE id = $1 RETURNING photo_updated_at`, [uid, bytes]);
        return { ok: true, has_photo: true, photo_updated_at: rows[0]?.photo_updated_at ?? null };
    }
    async function deleteUserPhoto(uid) {
        await pool.query(`UPDATE users SET photo = NULL, photo_updated_at = NULL WHERE id = $1`, [uid]);
        await pool.query(`UPDATE coach_profiles SET photo = NULL, photo_updated_at = NULL WHERE user_id = $1`, [uid]);
    }
    async function serveUserPhoto(rawId, reply) {
        const { id } = z.object({ id: uuid }).parse(rawId);
        const row = (await pool.query(`SELECT photo FROM users WHERE id = $1 AND photo IS NOT NULL`, [id])).rows[0];
        if (!row)
            throw new HttpError(404, 'No photo');
        return reply.header('content-type', 'image/jpeg').header('cache-control', 'private, max-age=3600').send(row.photo);
    }
    // Unified profile picture endpoints for all members (trainees and trainers).
    app.put('/api/me/photo', { bodyLimit: 400 * 1024 }, async (req) => saveUserPhoto(req.user.id, req.body));
    app.delete('/api/me/photo', async (req, reply) => { await deleteUserPhoto(req.user.id); return reply.code(204).send(); });
    app.get('/api/users/:id/photo', async (req, reply) => serveUserPhoto(req.params, reply));
    // Optional 4-digit app lock PIN (set, change, verify, remove) with brute-force cooldown.
    const pinSchema = z.string().regex(PIN_RE, 'PIN must be 4 digits.');
    async function assertCurrentPin(uid, currentPin) {
        const row = (await pool.query(`SELECT pin_hash, pin_failed_attempts, pin_locked_until FROM users WHERE id = $1`, [uid])).rows[0];
        if (!row?.pin_hash)
            return { hadPin: false };
        if (row.pin_locked_until && new Date(row.pin_locked_until).getTime() > Date.now()) {
            throw new HttpError(429, 'Too many wrong attempts. Wait a minute and try again.');
        }
        if (!currentPin || !verifyPin(currentPin, row.pin_hash)) {
            const nextAttempts = (row.pin_failed_attempts ?? 0) + 1;
            const locked = nextAttempts >= 5;
            await pool.query(`UPDATE users SET pin_failed_attempts = $2,
                          pin_locked_until = CASE WHEN $3 THEN now() + interval '1 minute' ELSE NULL END
         WHERE id = $1`, [uid, locked ? 0 : nextAttempts, locked]);
            if (locked)
                throw new HttpError(429, 'Too many wrong attempts. Wait a minute and try again.');
            throw new HttpError(401, 'Incorrect PIN. Try again.');
        }
        await pool.query(`UPDATE users SET pin_failed_attempts = 0, pin_locked_until = NULL WHERE id = $1`, [uid]);
        return { hadPin: true };
    }
    app.put('/api/me/pin', async (req) => {
        const b = z.object({ pin: pinSchema, current_pin: z.string().optional() }).parse(req.body);
        const { hadPin } = await assertCurrentPin(req.user.id, b.current_pin);
        if (hadPin && !b.current_pin)
            throw new HttpError(401, 'Enter your current PIN.');
        await pool.query(`UPDATE users SET pin_hash = $2, pin_failed_attempts = 0, pin_locked_until = NULL WHERE id = $1`, [req.user.id, hashPin(b.pin)]);
        return { ok: true, has_pin: true };
    });
    app.post('/api/me/pin/verify', async (req) => {
        const { pin } = z.object({ pin: pinSchema }).parse(req.body);
        await assertCurrentPin(req.user.id, pin);
        return { ok: true };
    });
    app.post('/api/me/pin/remove', async (req) => {
        const { current_pin } = z.object({ current_pin: pinSchema }).parse(req.body);
        await assertCurrentPin(req.user.id, current_pin);
        await pool.query(`UPDATE users SET pin_hash = NULL, pin_failed_attempts = 0, pin_locked_until = NULL WHERE id = $1`, [req.user.id]);
        return { ok: true, has_pin: false };
    });
    app.get('/api/coach/profile', async (req) => { requireTrainer(req); return ownCoachProfile(req.user.id); });
    app.put('/api/coach/profile', async (req) => {
        requireTrainer(req);
        const p = valid(() => cleanCoachProfile(req.body));
        await pool.query(`INSERT INTO coach_profiles (user_id, full_name, gym_name, location, bio, specializations, expertise, qualifications, years_experience, approach, languages, formats, availability, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11, $12, $13, now())
       ON CONFLICT (user_id) DO UPDATE SET full_name = EXCLUDED.full_name, gym_name = EXCLUDED.gym_name, location = EXCLUDED.location,
         bio = EXCLUDED.bio, specializations = EXCLUDED.specializations, expertise = EXCLUDED.expertise, qualifications = EXCLUDED.qualifications,
         years_experience = EXCLUDED.years_experience, approach = EXCLUDED.approach, languages = EXCLUDED.languages,
         formats = EXCLUDED.formats, availability = EXCLUDED.availability, updated_at = now()`, [req.user.id, p.full_name, p.gym_name, p.location, p.bio, p.specializations, p.expertise, JSON.stringify(p.qualifications), p.years_experience, p.approach, p.languages, p.formats, p.availability]);
        return ownCoachProfile(req.user.id);
    });
    // The picture is resized to a small JPEG on the phone; here it is checked and stored.
    app.put('/api/coach/profile/photo', { bodyLimit: 400 * 1024 }, async (req) => {
        requireTrainer(req);
        return saveUserPhoto(req.user.id, req.body);
    });
    app.delete('/api/coach/profile/photo', async (req, reply) => {
        requireTrainer(req);
        await deleteUserPhoto(req.user.id);
        return reply.code(204).send();
    });
    // A coach's public page: anyone signed in can read it; the review form is only offered to real clients.
    app.get('/api/coaches/:id', async (req) => {
        const { id } = z.object({ id: uuid }).parse(req.params);
        const coach = (await pool.query(`SELECT id, first_name, username, telegram_id, gym_name, location, (photo IS NOT NULL) AS has_photo, photo_updated_at
         FROM users WHERE id = $1 AND is_trainer`, [id])).rows[0];
        if (!coach)
            throw new HttpError(404, 'Coach not found');
        const r = (await pool.query(`SELECT ${PROFILE_COLUMNS} FROM coach_profiles WHERE user_id = $1`, [id])).rows[0];
        const reviews = (await pool.query(`SELECT r.id, r.rating, r.body, r.anonymous, r.created_at, r.client_id, u.first_name
         FROM coach_reviews r JOIN users u ON u.id = r.client_id WHERE r.coach_id = $1 ORDER BY r.created_at DESC LIMIT 30`, [id])).rows;
        const link = (await pool.query(`SELECT id, status, accepted_at FROM coach_links WHERE trainer_id = $1 AND trainee_id = $2`, [id, req.user.id])).rows[0] ?? null;
        const isLinkedClient = link?.status === 'active';
        const mine = reviews.find((x) => x.client_id === req.user.id) ?? null;
        const profile = cleanCoachProfile(r ?? {});
        return {
            coach: {
                id: coach.id,
                first_name: coach.first_name,
                username: isLinkedClient ? coach.username : null,
                telegram_id: isLinkedClient ? coach.telegram_id : null,
                gym_name: profile.gym_name,
                location: profile.location,
            },
            profile,
            has_photo: Boolean(coach.has_photo),
            photo_updated_at: coach.photo_updated_at ?? null,
            relation: link?.status ?? 'none',
            link_id: link?.id ?? null,
            rating: await ratingOf(id),
            reviews: reviews.map((x) => ({
                id: x.id, rating: x.rating, body: x.body, created_at: x.created_at, mine: x.client_id === req.user.id,
                author: x.anonymous ? 'A client' : x.first_name, verified: true, // every review passed the real-client check when it was written
            })),
            my_review: mine ? { rating: mine.rating, body: mine.body, anonymous: mine.anonymous } : null,
            can_review: id === req.user.id ? { allowed: false, reason: 'This is your own profile.' } : reviewEligibility(link, new Date(), config.reviewMinDays),
        };
    });
    app.get('/api/coaches/:id/photo', async (req, reply) => serveUserPhoto(req.params, reply));
    app.put('/api/coaches/:id/review', async (req, reply) => {
        const { id } = z.object({ id: uuid }).parse(req.params);
        if (id === req.user.id)
            throw new HttpError(403, 'You cannot review yourself.');
        const review = valid(() => cleanReview(req.body));
        const link = (await pool.query(`SELECT status, accepted_at FROM coach_links WHERE trainer_id = $1 AND trainee_id = $2`, [id, req.user.id])).rows[0] ?? null;
        const eligible = reviewEligibility(link, new Date(), config.reviewMinDays);
        if (!eligible.allowed)
            throw new HttpError(403, eligible.reason);
        const { rows } = await pool.query(`INSERT INTO coach_reviews (coach_id, client_id, rating, body, anonymous) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (coach_id, client_id) DO UPDATE SET rating = EXCLUDED.rating, body = EXCLUDED.body, anonymous = EXCLUDED.anonymous, updated_at = now()
       RETURNING (xmax = 0) AS created`, [id, req.user.id, review.rating, review.body, review.anonymous]);
        if (rows[0].created) {
            const c = (await pool.query(`SELECT telegram_id FROM users WHERE id = $1`, [id])).rows[0];
            await notify(c.telegram_id, `${review.anonymous ? 'A client' : req.user.first_name} left you a ${review.rating}-star review.`);
        }
        return reply.code(rows[0].created ? 201 : 200).send({ ok: true });
    });
    app.delete('/api/coaches/:id/review', async (req, reply) => {
        const { id } = z.object({ id: uuid }).parse(req.params);
        await pool.query(`DELETE FROM coach_reviews WHERE coach_id = $1 AND client_id = $2`, [id, req.user.id]);
        return reply.code(204).send();
    });
}
