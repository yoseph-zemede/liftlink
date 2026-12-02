import { api, ApiError } from './api';

export interface DraftSet { weight: string; reps: string; done: boolean }
export interface DraftExercise { exercise_id: string; name: string; kind: string; sets: DraftSet[] }
export interface Draft { client_id: string; name: string; started_at: string; exercises: DraftExercise[] }

export interface Pr { exercise_id: string; kind: string; value: number }

const DRAFT = 'll.draft';
const PENDING = 'll.pending';

const read = <T,>(key: string, fallback: T): T => {
  try { return JSON.parse(localStorage.getItem(key) ?? '') as T; } catch { return fallback; }
};
const write = (key: string, v: unknown) => { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* storage full or blocked */ } };

export const loadDraft = () => read<Draft | null>(DRAFT, null);
export const saveDraft = (d: Draft | null) => (d ? write(DRAFT, d) : localStorage.removeItem(DRAFT));

export const newDraft = (): Draft => ({
  client_id: crypto.randomUUID(),
  name: 'Workout',
  started_at: new Date().toISOString(),
  exercises: [],
});

/** Turns a draft into the API payload: only sets with reps count, empty exercises are dropped. */
export function toPayload(d: Draft) {
  const exercises = d.exercises
    .map((e) => ({
      exercise_id: e.exercise_id,
      sets: e.sets
        .filter((s) => s.done)
        .map((s) => ({
          set_type: 'normal' as const,
          weight: s.weight === '' ? null : Number(s.weight),
          reps: s.reps === '' ? null : Number(s.reps),
          completed: true,
        })),
    }))
    .filter((e) => e.sets.length > 0);
  return { client_id: d.client_id, name: d.name, started_at: d.started_at, ended_at: new Date().toISOString(), exercises };
}

/** Queue first, then send: a workout is never lost to a dropped connection. */
export const queueWorkout = (payload: ReturnType<typeof toPayload>) =>
  write(PENDING, [...read<unknown[]>(PENDING, []), payload]);

export const pendingCount = () => read<unknown[]>(PENDING, []).length;

export async function flushPending(): Promise<{ prs: Pr[]; sent: number }> {
  const queue = read<ReturnType<typeof toPayload>[]>(PENDING, []);
  const prs: Pr[] = [];
  let sent = 0;
  const remaining: typeof queue = [];
  for (const p of queue) {
    try {
      const r = await api<{ prs: Pr[] }>('/workouts', { body: p });
      prs.push(...r.prs);
      sent++;
    } catch (e) {
      // Keep for retry on network errors, server errors and an expired login. Drop payloads the server
      // rejected as invalid, so one bad item can never block the queue.
      const retryable = !(e instanceof ApiError) || e.status >= 500 || [401, 408, 429].includes(e.status);
      if (retryable) remaining.push(p);
    }
  }
  write(PENDING, remaining);
  return { prs, sent };
}
