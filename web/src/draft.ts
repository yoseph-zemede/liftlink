// Pure workout-draft logic. No React or browser APIs, so it can be unit tested in Node.

export type SetType = 'normal' | 'warmup' | 'drop' | 'rest_pause';

export interface DraftSet { weight: string; reps: string; done: boolean; set_type: SetType; prev?: string }
export interface DraftExercise { exercise_id: string; name: string; kind: string; rest_seconds: number | null; sets: DraftSet[] }
export interface Draft {
  client_id: string;
  name: string;
  started_at: string;
  routine_id: string | null;
  exercises: DraftExercise[];
}

export interface LastSet { weight: number | null; reps: number | null }
export type LastMap = Record<string, LastSet[]>;

export interface PlannedSet { set_type: SetType; target_reps: number | null; target_weight: number | null }
export interface RoutineExercise { exercise_id: string; exercise_name: string; kind: string; rest_seconds: number | null; sets: PlannedSet[] }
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

/**
 * Builds a ready-to-log workout from a routine. Working sets are prefilled from the last session
 * (matched by working-set position, so warm-ups never shift the numbers), falling back to the routine's targets.
 */
export function draftFromRoutine(routine: Routine, last: LastMap): Draft {
  const draft = emptyDraft(routine.name, routine.id);
  for (const ex of routine.exercises) {
    const lastSets = last[ex.exercise_id] ?? [];
    const planned: PlannedSet[] =
      ex.sets.length > 0
        ? ex.sets
        : Array.from({ length: Math.max(lastSets.length, 3) }, () => ({ set_type: 'normal' as const, target_reps: null, target_weight: null }));
    let working = 0;
    draft.exercises.push({
      exercise_id: ex.exercise_id,
      name: ex.exercise_name,
      kind: ex.kind,
      rest_seconds: ex.rest_seconds,
      sets: planned.map((p) => {
        const l = p.set_type === 'warmup' ? undefined : lastSets[working++];
        return newSet({
          set_type: p.set_type,
          weight: text(l?.weight ?? p.target_weight),
          reps: text(l?.reps ?? p.target_reps),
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

/** Turns a draft into the API payload: only completed sets count, empty exercises are dropped. */
export function toPayload(d: Draft, endedAt = new Date()) {
  const exercises = d.exercises
    .map((e) => ({
      exercise_id: e.exercise_id,
      sets: e.sets
        .filter((s) => s.done)
        .map((s) => ({
          set_type: s.set_type,
          weight: s.weight === '' ? null : Number(s.weight),
          reps: s.reps === '' ? null : Number(s.reps),
          completed: true,
        })),
    }))
    .filter((e) => e.sets.length > 0);
  return {
    client_id: d.client_id,
    routine_id: d.routine_id,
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
