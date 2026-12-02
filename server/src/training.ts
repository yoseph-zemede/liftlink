export type ExerciseKind = 'weights' | 'bodyweight' | 'timed' | 'cardio';
export type PrKind = 'e1rm' | 'weight' | 'reps';

export interface LoggedSet {
  set_type: 'warmup' | 'normal' | 'drop' | 'rest_pause';
  weight?: number | null;
  reps?: number | null;
  seconds?: number | null;
  completed: boolean;
}

export interface Best {
  e1rm: number;
  weight: number;
  reps: number;
}

export interface NewPr {
  kind: PrKind;
  value: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Epley estimate. Reps above 12 are too noisy to extrapolate from, so they are ignored. */
export function epley1rm(weight: number, reps: number): number {
  if (weight <= 0 || reps < 1 || reps > 12) return 0;
  return round2(reps === 1 ? weight : weight * (1 + reps / 30));
}

/** Warm-up and incomplete sets never count towards records. */
const countable = (s: LoggedSet) => s.completed && s.set_type !== 'warmup';

export function bestOf(sets: LoggedSet[]): Best {
  const best: Best = { e1rm: 0, weight: 0, reps: 0 };
  for (const s of sets.filter(countable)) {
    const w = s.weight ?? 0;
    const r = s.reps ?? 0;
    best.e1rm = Math.max(best.e1rm, epley1rm(w, r));
    if (r > 0) best.weight = Math.max(best.weight, w);
    best.reps = Math.max(best.reps, r);
  }
  return best;
}

/**
 * Compare this workout's sets for one exercise with the user's previous best.
 * A first-ever log sets the baseline and claims nothing. Backfilled workouts never claim records
 * (the caller passes `backfilled`), so editing history cannot steal a PR from a later session.
 */
export function detectPrs(
  kind: ExerciseKind,
  previous: Best | null,
  sets: LoggedSet[],
  backfilled: boolean,
): NewPr[] {
  if (backfilled || !previous) return [];
  const now = bestOf(sets);
  const prs: NewPr[] = [];
  if (kind === 'weights') {
    if (now.e1rm > previous.e1rm) prs.push({ kind: 'e1rm', value: now.e1rm });
    if (now.weight > previous.weight) prs.push({ kind: 'weight', value: now.weight });
  } else if (kind === 'bodyweight') {
    if (now.reps > previous.reps) prs.push({ kind: 'reps', value: now.reps });
  }
  return prs;
}

export function workoutVolume(sets: LoggedSet[]): number {
  return round2(
    sets.filter(countable).reduce((sum, s) => sum + (s.weight ?? 0) * (s.reps ?? 0), 0),
  );
}
