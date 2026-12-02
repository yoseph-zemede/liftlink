const round2 = (n) => Math.round(n * 100) / 100;
/** Epley estimate. Reps above 12 are too noisy to extrapolate from, so they are ignored. */
export function epley1rm(weight, reps) {
    if (weight <= 0 || reps < 1 || reps > 12)
        return 0;
    return round2(reps === 1 ? weight : weight * (1 + reps / 30));
}
/** Warm-up and incomplete sets never count towards records. */
const countable = (s) => s.completed && s.set_type !== 'warmup';
export function bestOf(sets) {
    const best = { e1rm: 0, weight: 0, reps: 0 };
    for (const s of sets.filter(countable)) {
        const w = s.weight ?? 0;
        const r = s.reps ?? 0;
        best.e1rm = Math.max(best.e1rm, epley1rm(w, r));
        if (r > 0)
            best.weight = Math.max(best.weight, w);
        best.reps = Math.max(best.reps, r);
    }
    return best;
}
/**
 * Compare this workout's sets for one exercise with the user's previous best.
 * A first-ever log sets the baseline and claims nothing. Backfilled workouts never claim records
 * (the caller passes `backfilled`), so editing history cannot steal a PR from a later session.
 */
export function detectPrs(kind, previous, sets, backfilled) {
    if (backfilled || !previous)
        return [];
    const now = bestOf(sets);
    const prs = [];
    if (kind === 'weights') {
        if (now.e1rm > previous.e1rm)
            prs.push({ kind: 'e1rm', value: now.e1rm });
        if (now.weight > previous.weight)
            prs.push({ kind: 'weight', value: now.weight });
    }
    else if (kind === 'bodyweight') {
        if (now.reps > previous.reps)
            prs.push({ kind: 'reps', value: now.reps });
    }
    return prs;
}
export function workoutVolume(sets) {
    return round2(sets.filter(countable).reduce((sum, s) => sum + (s.weight ?? 0) * (s.reps ?? 0), 0));
}
/** Collapses set rows (ordered by workout date) into one point per workout for charting. */
export function progressByWorkout(rows) {
    const groups = new Map();
    for (const r of rows) {
        const g = groups.get(r.workout_id) ?? { date: r.started_at, sets: [] };
        g.sets.push(r);
        groups.set(r.workout_id, g);
    }
    const points = [];
    for (const [workout_id, g] of groups) {
        const b = bestOf(g.sets);
        if (b.e1rm === 0 && b.weight === 0 && b.reps === 0)
            continue; // only warm-ups or nothing completed
        points.push({
            workout_id,
            date: new Date(g.date).toISOString(),
            e1rm: b.e1rm,
            top_weight: b.weight,
            top_reps: b.reps,
            volume: workoutVolume(g.sets),
        });
    }
    return points;
}
