import { api, ApiError } from './api';
import { type Draft, toPayload } from './draft';
import { DEFAULT_SETUP, type Unit } from './plates';

export type Payload = ReturnType<typeof toPayload>;

export interface Pr { exercise_id: string; kind: string; value: number }

const DRAFT = 'll.draft';
const PENDING = 'll.pending';

const read = <T,>(key: string, fallback: T): T => {
  try { return JSON.parse(localStorage.getItem(key) ?? '') as T; } catch { return fallback; }
};
const write = (key: string, v: unknown) => { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* storage full or blocked */ } };

/** Drafts saved by an older version lack some fields; fill them in rather than crash. */
export function loadDraft(): Draft | null {
  const d = read<Draft | null>(DRAFT, null);
  if (!d || !Array.isArray(d.exercises)) return null;
  return {
    ...d,
    routine_id: d.routine_id ?? null,
    exercises: d.exercises.map((e) => ({
      ...e,
      rest_seconds: e.rest_seconds ?? null,
      sets: e.sets.map((s) => ({ ...s, set_type: s.set_type ?? 'normal' })),
    })),
  };
}
export const saveDraft = (d: Draft | null) => (d ? write(DRAFT, d) : localStorage.removeItem(DRAFT));

/** Queue first, then send: a workout is never lost to a dropped connection. */
export const queueWorkout = (payload: Payload) =>
  write(PENDING, [...read<unknown[]>(PENDING, []), payload]);

export const pendingCount = () => read<unknown[]>(PENDING, []).length;

export async function flushPending(): Promise<{ prs: Pr[]; sent: number }> {
  const queue = read<Payload[]>(PENDING, []);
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

export interface PlateSetup { bar: number; plates: number[] }

/** Equipment differs per gym, so the bar and plate setup live on the device, per unit. */
export function loadPlates(unit: Unit): PlateSetup {
  const saved = read<Partial<PlateSetup> | null>(`ll.plates.${unit}`, null);
  const bar = typeof saved?.bar === 'number' && saved.bar > 0 ? saved.bar : DEFAULT_SETUP[unit].bar;
  const plates = Array.isArray(saved?.plates) ? saved!.plates.filter((p) => typeof p === 'number' && p > 0) : DEFAULT_SETUP[unit].plates;
  return { bar, plates };
}
export const savePlates = (unit: Unit, setup: PlateSetup) => write(`ll.plates.${unit}`, setup);

import { type DiagramPref } from './home';

const DIAGRAM = 'll.diagram';
export type { DiagramPref, DiagramVariant } from './home';

export function loadDiagramPref(): DiagramPref {
  try {
    const v = localStorage.getItem(DIAGRAM);
    return v === 'male' || v === 'female' ? v : 'auto';
  } catch {
    return 'auto';
  }
}

export function saveDiagramPref(pref: DiagramPref) {
  try { localStorage.setItem(DIAGRAM, pref); } catch { /* ignore */ }
}

/** Removes all locally cached drafts, pending uploads and plate/diagram preferences. */
export function clearLocalData() {
  for (const key of [DRAFT, PENDING, DIAGRAM, 'll.plates.kg', 'll.plates.lb']) {
    try { localStorage.removeItem(key); } catch { /* ignore */ }
  }
}
