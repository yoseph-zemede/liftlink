import { createHash, randomUUID } from 'node:crypto';
import { exerciseKey as keyOf, inferKind } from "./importer.js";
const chunk = (items, size) => {
    const out = [];
    for (let i = 0; i < items.length; i += size)
        out.push(items.slice(i, i + size));
    return out;
};
/** Normalised-name -> exercise id, for the global catalogue and the person's own exercises (theirs win). */
async function exerciseIndex(db, userId) {
    const { rows } = await db.query(`SELECT id, name FROM exercises WHERE owner_id IS NULL OR owner_id = $1 ORDER BY (owner_id IS NOT NULL)`, [userId]);
    const index = new Map();
    for (const r of rows)
        index.set(keyOf(r.name), r.id);
    return index;
}
/** What an import would do to the exercise list, without writing anything. */
export async function previewImport(db, userId, workouts) {
    const index = await exerciseIndex(db, userId);
    const seen = new Map();
    for (const w of workouts)
        for (const ex of w.exercises)
            if (!seen.has(ex.key))
                seen.set(ex.key, ex.name);
    const added = [...seen].filter(([key]) => !index.has(key));
    return { matched: seen.size - added.length, added: added.length, addedNames: added.slice(0, 10).map(([, name]) => name) };
}
/**
 * Writes the workouts in bulk (unnest keeps it to a handful of statements, not one per set).
 * Each workout gets a stable id derived from its start time and name, so importing the same file twice
 * adds nothing the second time. Imported workouts are marked backfilled and never claim records.
 * Call inside a transaction.
 */
export async function runImport(db, userId, workouts, source) {
    const index = await exerciseIndex(db, userId);
    // 1. Exercises we do not have yet become the person's own custom exercises.
    const fresh = new Map();
    for (const w of workouts) {
        for (const ex of w.exercises) {
            if (index.has(ex.key))
                continue;
            const e = fresh.get(ex.key) ?? { name: ex.name.slice(0, 80), sets: [] };
            e.sets.push(...ex.sets);
            fresh.set(ex.key, e);
        }
    }
    if (fresh.size > 0) {
        const entries = [...fresh];
        const { rows } = await db.query(`INSERT INTO exercises (owner_id, name, kind)
       SELECT $1::uuid, t.name, t.kind FROM unnest($2::text[], $3::text[]) AS t(name, kind) RETURNING id, name`, [userId, entries.map(([, e]) => e.name), entries.map(([, e]) => inferKind(e.sets))]);
        const byName = new Map(rows.map((r) => [r.name, r.id]));
        for (const [key, e] of entries)
            index.set(key, byName.get(e.name));
    }
    // 2. Workouts. Rows that already exist are skipped by the unique (user, client id) rule.
    const items = workouts.map((w) => ({
        id: randomUUID(),
        clientId: 'imp:' + createHash('sha1').update(`${source}|${w.started_at.toISOString()}|${w.name}`).digest('hex'),
        w,
    }));
    const inserted = new Set();
    for (const part of chunk(items, 500)) {
        const { rows } = await db.query(`INSERT INTO workouts (id, user_id, name, started_at, ended_at, backfilled, client_id)
       SELECT t.id, $1::uuid, t.name, t.s, t.e, true, t.cid
       FROM unnest($2::uuid[], $3::text[], $4::timestamptz[], $5::timestamptz[], $6::text[]) AS t(id, name, s, e, cid)
       ON CONFLICT (user_id, client_id) DO NOTHING RETURNING id`, [userId, part.map((i) => i.id), part.map((i) => i.w.name.slice(0, 80)), part.map((i) => i.w.started_at.toISOString()), part.map((i) => i.w.ended_at.toISOString()), part.map((i) => i.clientId)]);
        for (const r of rows)
            inserted.add(r.id);
    }
    // 3. Exercises and sets, only for workouts that were actually new.
    const weRows = [];
    const setRows = [];
    for (const item of items) {
        if (!inserted.has(item.id))
            continue;
        item.w.exercises.forEach((ex, pos) => {
            const weId = randomUUID();
            weRows.push({ id: weId, workoutId: item.id, exerciseId: index.get(ex.key), position: pos + 1 });
            ex.sets.forEach((s, k) => setRows.push({ weId, n: k + 1, s }));
        });
    }
    for (const part of chunk(weRows, 2000)) {
        await db.query(`INSERT INTO workout_exercises (id, workout_id, exercise_id, position)
       SELECT * FROM unnest($1::uuid[], $2::uuid[], $3::uuid[], $4::smallint[])`, [part.map((r) => r.id), part.map((r) => r.workoutId), part.map((r) => r.exerciseId), part.map((r) => r.position)]);
    }
    for (const part of chunk(setRows, 5000)) {
        await db.query(`INSERT INTO sets (workout_exercise_id, set_number, set_type, weight, reps, seconds, completed)
       SELECT t.we, t.n, t.ty, t.w, t.r, t.sec, true
       FROM unnest($1::uuid[], $2::smallint[], $3::text[], $4::numeric[], $5::smallint[], $6::int[]) AS t(we, n, ty, w, r, sec)`, [part.map((r) => r.weId), part.map((r) => r.n), part.map((r) => r.s.set_type), part.map((r) => r.s.weight), part.map((r) => r.s.reps), part.map((r) => r.s.seconds)]);
    }
    return { imported: inserted.size, duplicates: items.length - inserted.size, sets: setRows.length, newExercises: fresh.size };
}
