// Pure workout-draft logic. No React or browser APIs, so it can be unit tested in Node.

export type SetType = 'normal' | 'warmup' | 'drop' | 'rest_pause';

export interface DraftSet { weight: string; reps: string; done: boolean; set_type: SetType; prev?: string }
export interface DraftExercise {
  exercise_id: string; name: string; kind: string; rest_seconds: number | null; sets: DraftSet[];
  note?: string; // e.g. "All reps hit last time: +2.5"
}
export interface Draft {
  client_id: string;
  name: string;
  started_at: string;
  routine_id: string | null;
  deload?: boolean;
  exercises: DraftExercise[];
}

export interface LastSet { weight: number | null; reps: number | null }
export type LastMap = Record<string, LastSet[]>;

export interface PlannedSet { set_type: SetType; target_reps: number | null; target_weight: number | null }
export interface RoutineExercise {
  exercise_id: string; exercise_name: string; kind: string; rest_seconds: number | null; sets: PlannedSet[];
  progression?: string | null;
  progression_step?: number | null;
  rep_min?: number | null; // bottom of the rep range for double progression (the set targets are the top)
}
export interface Routine {
  id: string; name: string; weekday: number | null; notes: string | null;
  assigned_by_name?: string | null;
  exercises: RoutineExercise[];
}

export const DEFAULT_REST_SECONDS = 90;

const text = (v: number | null | undefined) => (v == null ? '' : String(v));

export const fmtLast = (s: LastSet) =>
  s.weight != null && s.weight > 0 ? `${s.weight} × ${s.reps ?? '–'}` : `${s.reps ?? '–'} reps`;

export const newSet = (over: Partial<DraftSet> = {}): DraftSet => ({ weight: '', reps: '', done: false, set_type: 'normal', ...over });

export function emptyDraft(name = 'Workout', routineId: string | null = null): Draft {
  return { client_id: crypto.randomUUID(), name, started_at: new Date().toISOString(), routine_id: routineId, exercises: [] };
}

/** Sets for an exercise added on the fly: mirror last session if there is one, else a single blank set. */
export function setsFromLast(last: LastSet[] | undefined): DraftSet[] {
  if (!last || last.length === 0) return [newSet()];
  return last.map((l) => newSet({ weight: text(l.weight), reps: text(l.reps), prev: fmtLast(l) }));
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * "Add weight when all reps are hit" (linear) and rep-range progression (double). Returns the amount to add,
 * or 0 when the rule does not apply or was not earned: every planned working set needs a target rep count
 * (the top of the range), last session needs at least as many working sets, and each one must have reached
 * its target at a real (non-zero) weight.
 */
export function earnedIncrease(ex: RoutineExercise, lastSets: LastSet[]): number {
  const step = ex.progression_step ?? 0;
  if ((ex.progression !== 'linear' && ex.progression !== 'double') || !(step > 0)) return 0;
  const working = ex.sets.filter((s) => s.set_type !== 'warmup');
  if (working.length === 0 || lastSets.length < working.length) return 0;
  const earned = working.every((p, k) => {
    const l = lastSets[k];
    return p.target_reps != null && l.reps != null && l.reps >= p.target_reps && l.weight != null && l.weight > 0;
  });
  return earned ? step : 0;
}

/** The highest rep target among working sets, shown as the goal in a rep range. */
const topReps = (ex: RoutineExercise) => Math.max(0, ...ex.sets.filter((s) => s.set_type !== 'warmup').map((s) => s.target_reps ?? 0));

const roundTo = (value: number, increment: number) => (increment > 0 ? round2(Math.round(value / increment) * increment) : round2(value));

export interface DeloadOptions {
  /** Share of the normal weight to use, for example 0.9 for ten percent lighter. */
  factor: number;
  /** Weights are rounded to this step so they can be loaded with real plates. */
  increment: number;
}
export const DEFAULT_DELOAD = { factor: 0.9 };

/**
 * Builds a ready-to-log workout from a routine. Working sets are prefilled from the last session
 * (matched by working-set position, so warm-ups never shift the numbers), falling back to the routine's targets.
 * A deload session is lighter and has one working set fewer per exercise, and never applies progression.
 */
export function draftFromRoutine(routine: Routine, last: LastMap, deload?: DeloadOptions): Draft {
  const draft = emptyDraft(routine.name, routine.id);
  if (deload) draft.deload = true;
  for (const ex of routine.exercises) {
    const lastSets = last[ex.exercise_id] ?? [];
    let planned: PlannedSet[] =
      ex.sets.length > 0
        ? ex.sets
        : Array.from({ length: Math.max(lastSets.length, 3) }, () => ({ set_type: 'normal' as const, target_reps: null, target_weight: null }));

    let note: string | undefined;
    let working = 0;
    const bump = deload ? 0 : earnedIncrease(ex, lastSets);
    const range = ex.progression === 'double' && ex.rep_min != null && ex.rep_min > 0;

    if (deload) {
      const idx = planned.map((p, i) => (p.set_type === 'warmup' ? -1 : i)).filter((i) => i >= 0);
      if (idx.length > 1) planned = planned.filter((_, i) => i !== idx[idx.length - 1]);
      note = `Deload: ${Math.round((1 - deload.factor) * 100)}% lighter and one set fewer. Your next normal session carries on from your last normal one.`;
    } else if (bump > 0) {
      note = range
        ? `You hit the top of the range last time, so the weight is up ${bump} and the reps start again at ${ex.rep_min}.`
        : `You hit every rep last time, so the weight is up ${bump}.`;
    } else if (range && lastSets.length > 0) {
      note = `Aim for ${topReps(ex)} reps on every set. Then the weight goes up.`;
    }

    draft.exercises.push({
      exercise_id: ex.exercise_id,
      name: ex.exercise_name,
      kind: ex.kind,
      rest_seconds: ex.rest_seconds,
      note,
      sets: planned.map((p) => {
        const l = p.set_type === 'warmup' ? undefined : lastSets[working++];
        let weight = l?.weight != null && bump > 0 ? round2(l.weight + bump) : l?.weight;
        if (deload && p.set_type !== 'warmup' && weight != null) weight = roundTo(weight * deload.factor, deload.increment);
        const reps = bump > 0 && range ? ex.rep_min : l?.reps;
        return newSet({
          set_type: p.set_type,
          weight: text(weight ?? p.target_weight),
          reps: text(reps ?? p.target_reps),
          prev: l ? fmtLast(l) : undefined,
        });
      }),
    });
  }
  return draft;
}

export function summarize(d: Draft) {
  let sets = 0;
  let volume = 0;
  for (const e of d.exercises) {
    for (const s of e.sets) {
      if (!s.done) continue;
      sets++;
      if (s.set_type !== 'warmup') volume += (Number(s.weight) || 0) * (Number(s.reps) || 0);
    }
  }
  return { sets, volume: Math.round(volume) };
}

const parseNum = (v: string): number | null => {
  const s = v.trim().replace(',', '.');
  if (s === '') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};

/** Turns a draft into the API payload: only completed sets count, empty exercises are dropped. */
export function toPayload(d: Draft, endedAt = new Date()) {
  const exercises = d.exercises
    .map((e) => ({
      exercise_id: e.exercise_id,
      sets: e.sets
        .filter((s) => s.done)
        .map((s) => {
          const reps = parseNum(s.reps);
          return {
            set_type: s.set_type,
            weight: parseNum(s.weight),
            reps: reps == null ? null : Math.round(reps),
            completed: true,
          };
        }),
    }))
    .filter((e) => e.sets.length > 0);
  return {
    client_id: d.client_id,
    routine_id: d.routine_id,
    deload: d.deload === true,
    name: d.name.trim() || 'Workout',
    started_at: d.started_at,
    ended_at: endedAt.toISOString(),
    exercises,
  };
}

const WARM = 'warmup';
/** Tap on the set number cycles normal -> warm-up -> normal. */
export const toggleWarmup = (t: SetType): SetType => (t === WARM ? 'normal' : WARM);

export const mmss = (totalSeconds: number) => {
  const s = Math.max(0, Math.round(totalSeconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
