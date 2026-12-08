import { epley1rm, type ExerciseKind } from './training.ts';

export const MUSCLE_GROUPS = [
  { id: 'traps', label: 'Traps' },
  { id: 'shoulders', label: 'Shoulders' },
  { id: 'chest', label: 'Chest' },
  { id: 'upper_back', label: 'Upper back' },
  { id: 'serratus', label: 'Serratus' },
  { id: 'biceps', label: 'Biceps' },
  { id: 'triceps', label: 'Triceps' },
  { id: 'forearms', label: 'Forearms' },
  { id: 'abs', label: 'Abs' },
  { id: 'obliques', label: 'Obliques' },
  { id: 'lower_back', label: 'Lower back' },
  { id: 'glutes', label: 'Glutes' },
  { id: 'quads', label: 'Quads' },
  { id: 'hamstrings', label: 'Hamstrings' },
  { id: 'adductors', label: 'Adductors' },
  { id: 'hip_flexors', label: 'Hip flexors' },
  { id: 'calves', label: 'Calves' },
  { id: 'shins', label: 'Shins' },
] as const;

export type MuscleId = (typeof MUSCLE_GROUPS)[number]['id'];
export type MuscleRange = 'week' | '30d' | '60d' | '90d' | 'all';

export const RANGE_DAYS: Record<MuscleRange, number | null> = {
  week: 7,
  '30d': 30,
  '60d': 60,
  '90d': 90,
  all: null,
};

const MUSCLE_PATTERNS: [RegExp, MuscleId][] = [
  [/trap|trapezius|levator/, 'traps'],
  [/shoulder|delt|rotator/, 'shoulders'],
  [/chest|pector/, 'chest'],
  [/serratus/, 'serratus'],
  [/lower back|erector|lumbar|spine/, 'lower_back'],
  [/upper back|middle back|lat|rhomboid|teres|\bback\b/, 'upper_back'],
  [/bicep|brachialis/, 'biceps'],
  [/tricep/, 'triceps'],
  [/forearm|wrist|brachioradialis/, 'forearms'],
  [/oblique/, 'obliques'],
  [/abs|abdom|rectus|core|waist/, 'abs'],
  [/glute|abductor/, 'glutes'],
  [/quad/, 'quads'],
  [/hamstring/, 'hamstrings'],
  [/adductor|inner thigh/, 'adductors'],
  [/hip flexor|iliopsoas|psoas/, 'hip_flexors'],
  [/cal(?:f|ves)|gastroc|soleus/, 'calves'],
  [/shin|tibial/, 'shins'],
];

const CATEGORY_FALLBACK: Record<string, MuscleId[]> = {
  Chest: ['chest'],
  Back: ['upper_back'],
  Shoulders: ['shoulders'],
  Arms: ['biceps', 'triceps'],
  Legs: ['quads', 'hamstrings'],
  Glutes: ['glutes'],
  Core: ['abs'],
};

const round1 = (n: number) => Math.round(n * 10) / 10;

function matchMuscle(raw: string): MuscleId | null {
  const s = raw.toLowerCase().trim();
  for (const [re, id] of MUSCLE_PATTERNS) if (re.test(s)) return id;
  return null;
}

/** Resolves an exercise's primary and secondary muscle lists into canonical MuscleIds. */
export function resolveMuscles(
  primary: string[] = [],
  secondary: string[] = [],
  category?: string | null,
): { primary: MuscleId[]; secondary: MuscleId[] } {
  const primSet = new Set<MuscleId>();
  const secSet = new Set<MuscleId>();
  for (const m of primary) {
    const id = matchMuscle(m);
    if (id) primSet.add(id);
  }
  for (const m of secondary) {
    const id = matchMuscle(m);
    if (id && !primSet.has(id)) secSet.add(id);
  }
  if (primSet.size === 0 && secSet.size === 0 && category && CATEGORY_FALLBACK[category]) {
    for (const id of CATEGORY_FALLBACK[category]) primSet.add(id);
  }
  return { primary: [...primSet], secondary: [...secSet] };
}

export interface MuscleSetRow {
  started_at: Date | string;
  exercise_id: string;
  exercise_name: string;
  kind: ExerciseKind;
  category: string | null;
  primary_muscles: string[];
  secondary_muscles: string[];
  weight: number | null;
  reps: number | null;
  seconds: number | null;
}

export type FatigueLevel = 'Fresh' | 'Light' | 'Moderate' | 'High';

export interface MuscleStat {
  id: MuscleId;
  label: string;
  sets: number;
  direct_sets: number;
  share: number;
  volume: number;
  fatigue: number;
  fatigue_level: FatigueLevel;
  last_trained_days: number | null;
  strength_e1rm: number | null;
  strength_weight: number | null;
  strength_reps: number | null;
  strength_exercise: string | null;
}

export interface MuscleSummary {
  range: MuscleRange;
  total_sets: number;
  push_sets: number;
  pull_sets: number;
  upper_sets: number;
  lower_sets: number;
  muscles: MuscleStat[];
}

const PUSH_SET = new Set<MuscleId>(['chest', 'shoulders', 'triceps']);
const PULL_SET = new Set<MuscleId>(['upper_back', 'traps', 'biceps', 'forearms']);
const LOWER_SET = new Set<MuscleId>(['glutes', 'quads', 'hamstrings', 'adductors', 'hip_flexors', 'calves', 'shins']);
const DAY_MS = 86_400_000;

function fatigueLabel(score: number): FatigueLevel {
  if (score >= 70) return 'High';
  if (score >= 40) return 'Moderate';
  if (score > 0) return 'Light';
  return 'Fresh';
}

/** Summarizes muscle balance (weighted sets worked), acute 7-day fatigue, and strength per muscle group. */
export function summarizeMuscles(rows: MuscleSetRow[], range: MuscleRange, now = new Date()): MuscleSummary {
  const days = RANGE_DAYS[range];
  const cutoff = days == null ? -Infinity : now.getTime() - days * DAY_MS;
  const fatigueCutoff = now.getTime() - 7 * DAY_MS;

  const acc = new Map<
    MuscleId,
    {
      sets: number;
      direct: number;
      volume: number;
      fatigueLoad: number;
      lastMs: number | null;
      e1rm: number;
      weight: number;
      reps: number;
      exercise: string | null;
    }
  >();
  for (const g of MUSCLE_GROUPS) {
    acc.set(g.id, { sets: 0, direct: 0, volume: 0, fatigueLoad: 0, lastMs: null, e1rm: 0, weight: 0, reps: 0, exercise: null });
  }

  for (const r of rows) {
    const t = new Date(r.started_at).getTime();
    if (!Number.isFinite(t)) continue;
    const { primary, secondary } = resolveMuscles(r.primary_muscles, r.secondary_muscles, r.category);
    if (primary.length === 0 && secondary.length === 0) continue;

    const w = r.weight ?? 0;
    const reps = r.reps ?? 0;
    const vol = w * reps;
    const e1rm = r.kind === 'weights' && w > 0 && reps > 0 ? epley1rm(w, reps) : 0;

    const applyRange = t >= cutoff;
    const applyFatigue = t >= fatigueCutoff && t <= now.getTime();
    const ageDays = Math.max(0, (now.getTime() - t) / DAY_MS);
    const decay = applyFatigue ? Math.max(0, 1 - ageDays / 5.5) : 0;

    const addHit = (id: MuscleId, factor: number, isPrimary: boolean) => {
      const m = acc.get(id)!;
      if (applyRange) {
        m.sets += factor;
        if (isPrimary) m.direct += 1;
        m.volume += vol * factor;
        if (m.lastMs == null || t > m.lastMs) m.lastMs = t;
        if (isPrimary && (e1rm > m.e1rm || (e1rm === 0 && m.e1rm === 0 && (w > m.weight || (w === 0 && reps > m.reps))))) {
          if (e1rm > 0 || w > 0 || reps > 0) {
            m.e1rm = e1rm;
            m.weight = w;
            m.reps = reps;
            m.exercise = r.exercise_name;
          }
        }
      }
      if (applyFatigue) m.fatigueLoad += factor * decay;
    };

    for (const id of primary) addHit(id, 1, true);
    for (const id of secondary) addHit(id, 0.5, false);
  }

  let totalSets = 0;
  let pushSets = 0;
  let pullSets = 0;
  let upperSets = 0;
  let lowerSets = 0;

  for (const g of MUSCLE_GROUPS) {
    const m = acc.get(g.id)!;
    totalSets += m.sets;
    if (PUSH_SET.has(g.id)) pushSets += m.sets;
    if (PULL_SET.has(g.id)) pullSets += m.sets;
    if (LOWER_SET.has(g.id)) lowerSets += m.sets;
    else upperSets += m.sets;
  }

  const muscles: MuscleStat[] = MUSCLE_GROUPS.map((g) => {
    const m = acc.get(g.id)!;
    // ~14 decayed sets within the last 5.5 days represents 100% acute fatigue for a muscle group.
    const fatigue = Math.min(100, Math.round((m.fatigueLoad / 14) * 100));
    return {
      id: g.id,
      label: g.label,
      sets: round1(m.sets),
      direct_sets: m.direct,
      share: totalSets > 0 ? Math.round((m.sets / totalSets) * 100) : 0,
      volume: Math.round(m.volume),
      fatigue,
      fatigue_level: fatigueLabel(fatigue),
      last_trained_days: m.lastMs == null ? null : Math.max(0, Math.floor((now.getTime() - m.lastMs) / DAY_MS)),
      strength_e1rm: m.e1rm > 0 ? m.e1rm : null,
      strength_weight: m.weight > 0 ? m.weight : null,
      strength_reps: m.reps > 0 ? m.reps : null,
      strength_exercise: m.exercise,
    };
  });

  return {
    range,
    total_sets: round1(totalSets),
    push_sets: round1(pushSets),
    pull_sets: round1(pullSets),
    upper_sets: round1(upperSets),
    lower_sets: round1(lowerSets),
    muscles,
  };
}

/** Monday-start UTC week key (epoch day of that week's Monday). */
function mondayIndex(d: Date): number {
  const utcDay = Math.floor(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) / DAY_MS);
  const dow = (d.getUTCDay() + 6) % 7; // Monday = 0 .. Sunday = 6
  return Math.floor((utcDay - dow) / 7);
}

/** Current and best consecutive calendar-week workout streaks. */
export function computeWeekStreaks(starts: (Date | string)[], now = new Date()): { current: number; best: number } {
  if (starts.length === 0) return { current: 0, best: 0 };
  const weeks = [...new Set(starts.map((s) => mondayIndex(new Date(s))).filter(Number.isFinite))].sort((a, b) => a - b);
  if (weeks.length === 0) return { current: 0, best: 0 };

  let best = 1;
  let run = 1;
  for (let i = 1; i < weeks.length; i++) {
    if (weeks[i] === weeks[i - 1] + 1) {
      run++;
      if (run > best) best = run;
    } else {
      run = 1;
    }
  }

  const nowWeek = mondayIndex(now);
  const latest = weeks[weeks.length - 1];
  // A streak stays alive during the current week before the first session of that week is logged.
  let current = 0;
  if (latest === nowWeek || latest === nowWeek - 1) {
    current = 1;
    for (let i = weeks.length - 2; i >= 0; i--) {
      if (weeks[i] === weeks[i + 1] - 1) current++;
      else break;
    }
  }
  return { current, best };
}
