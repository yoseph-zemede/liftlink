// Pure active-workout flow & session muscle summary helpers (zero browser/DOM imports for easy Node testing).

export type SessionMode = 'auto_advance' | 'shuffle_sets' | 'cycle_sets' | 'manual' | 'list';

export interface SessionScenarioMeta {
  id: SessionMode;
  label: string;
  shortLabel: string;
  description: string;
}

export const SESSION_SCENARIOS: SessionScenarioMeta[] = [
  {
    id: 'auto_advance',
    label: 'Auto-advance exercise',
    shortLabel: 'Auto-advance',
    description: 'One exercise at a time. Moves to the next exercise once all its sets are checked.',
  },
  {
    id: 'shuffle_sets',
    label: 'Shuffle by sets',
    shortLabel: 'Shuffle sets',
    description: 'One exercise at a time. Jumps to a random remaining exercise after every checked set.',
  },
  {
    id: 'cycle_sets',
    label: 'Alternate by sets (A → B → C)',
    shortLabel: 'Rotate sets',
    description: 'One exercise at a time. Cycles through exercises one set at a time for circuits or supersets.',
  },
  {
    id: 'manual',
    label: 'Step by step (manual)',
    shortLabel: 'Manual',
    description: 'One exercise at a time. Stay on each exercise until you tap Next or Previous.',
  },
  {
    id: 'list',
    label: 'All exercises list',
    shortLabel: 'Full list',
    description: 'Show all exercises in the session in one scrollable list.',
  },
];

export type FlowMuscleId =
  | 'traps' | 'shoulders' | 'chest' | 'upper_back' | 'serratus'
  | 'biceps' | 'triceps' | 'forearms' | 'abs' | 'obliques'
  | 'lower_back' | 'glutes' | 'quads' | 'hamstrings' | 'adductors'
  | 'hip_flexors' | 'calves' | 'shins';

export interface FlowMuscleDatum {
  id: FlowMuscleId;
  label: string;
  sets: number;
  direct_sets: number;
  share: number;
  volume: number;
  fatigue: number;
  fatigue_level: 'Fresh' | 'Light' | 'Moderate' | 'High';
  last_trained_days: number | null;
  strength_e1rm: number | null;
  strength_weight: number | null;
  strength_reps: number | null;
  strength_exercise: string | null;
}

export interface FlowExerciseInput {
  sets: { done: boolean }[];
}

export const isExerciseDone = (ex: FlowExerciseInput): boolean =>
  ex.sets.length > 0 && ex.sets.every((s) => s.done);

export interface CheckTransition {
  nextIndex: number;
  completedExercise: boolean;
  completedWorkout: boolean;
}

/**
 * Computes which exercise index should be shown after checking a set as done,
 * based on the user's selected workout scenario.
 */
export function nextExerciseAfterCheck(
  exercises: FlowExerciseInput[],
  currentIdx: number,
  mode: SessionMode,
  rng: () => number = Math.random,
): CheckTransition {
  if (exercises.length === 0 || currentIdx < 0 || currentIdx >= exercises.length) {
    return { nextIndex: 0, completedExercise: false, completedWorkout: false };
  }

  const completedExercise = isExerciseDone(exercises[currentIdx]);
  const completedWorkout = exercises.every(isExerciseDone);

  if (mode === 'list' || mode === 'manual' || completedWorkout) {
    return { nextIndex: currentIdx, completedExercise, completedWorkout };
  }

  const others = exercises
    .map((_, i) => i)
    .filter((i) => i !== currentIdx && !isExerciseDone(exercises[i]));

  if (mode === 'auto_advance') {
    if (!completedExercise) return { nextIndex: currentIdx, completedExercise, completedWorkout };
    const forward = others.find((i) => i > currentIdx);
    const wrapped = forward ?? others[0] ?? currentIdx;
    return { nextIndex: wrapped, completedExercise, completedWorkout };
  }

  if (mode === 'cycle_sets') {
    const forward = others.find((i) => i > currentIdx);
    const wrapped = forward ?? others[0] ?? currentIdx;
    return { nextIndex: wrapped, completedExercise, completedWorkout };
  }

  // shuffle_sets: pick a random unfinished other exercise after each set
  if (others.length === 0) return { nextIndex: currentIdx, completedExercise, completedWorkout };
  const pick = others[Math.min(others.length - 1, Math.floor(rng() * others.length))];
  return { nextIndex: pick, completedExercise, completedWorkout };
}

const MUSCLE_CATALOG: readonly { id: FlowMuscleId; label: string }[] = [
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
];

const PATTERNS: [RegExp, FlowMuscleId][] = [
  [/trap|trapezius/, 'traps'],
  [/shoulder|delt|rotator/, 'shoulders'],
  [/chest|pector/, 'chest'],
  [/serratus/, 'serratus'],
  [/lower back|erector|lumbar/, 'lower_back'],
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

const CATEGORY_FALLBACK: Record<string, FlowMuscleId[]> = {
  Chest: ['chest'],
  Back: ['upper_back'],
  Shoulders: ['shoulders'],
  Arms: ['biceps', 'triceps'],
  Legs: ['quads', 'hamstrings'],
  Glutes: ['glutes'],
  Core: ['abs'],
};

function matchMuscle(raw: string): FlowMuscleId | null {
  const s = raw.toLowerCase().trim();
  for (const [re, id] of PATTERNS) if (re.test(s)) return id;
  return null;
}

export interface SessionExerciseStatInput {
  name: string;
  sets: number;
  volume: number;
  category?: string | null;
  primary_muscles?: string[];
  secondary_muscles?: string[];
}

/** Summarizes worked muscle groups across one exercise or a whole finished session for the body diagram. */
export function summarizeSessionMuscles(items: SessionExerciseStatInput[]): FlowMuscleDatum[] {
  const acc = new Map<FlowMuscleId, { sets: number; direct: number; volume: number }>();
  for (const m of MUSCLE_CATALOG) acc.set(m.id, { sets: 0, direct: 0, volume: 0 });

  for (const item of items) {
    if (item.sets <= 0) continue;
    const prim = new Set<FlowMuscleId>();
    const sec = new Set<FlowMuscleId>();
    for (const raw of item.primary_muscles ?? []) {
      const id = matchMuscle(raw);
      if (id) prim.add(id);
    }
    for (const raw of item.secondary_muscles ?? []) {
      const id = matchMuscle(raw);
      if (id && !prim.has(id)) sec.add(id);
    }
    if (prim.size === 0 && sec.size === 0 && item.category && CATEGORY_FALLBACK[item.category]) {
      for (const id of CATEGORY_FALLBACK[item.category]) prim.add(id);
    }
    for (const id of prim) {
      const cur = acc.get(id)!;
      cur.sets += item.sets;
      cur.direct += item.sets;
      cur.volume += item.volume;
    }
    for (const id of sec) {
      const cur = acc.get(id)!;
      cur.sets += item.sets * 0.5;
      cur.volume += item.volume * 0.5;
    }
  }

  let totalSets = 0;
  for (const m of acc.values()) totalSets += m.sets;

  return MUSCLE_CATALOG.map((g) => {
    const m = acc.get(g.id)!;
    const roundedSets = Math.round(m.sets * 10) / 10;
    return {
      id: g.id,
      label: g.label,
      sets: roundedSets,
      direct_sets: m.direct,
      share: totalSets > 0 ? Math.round((m.sets / totalSets) * 100) : 0,
      volume: Math.round(m.volume),
      fatigue: 0,
      fatigue_level: m.sets > 0 ? 'Light' : 'Fresh',
      last_trained_days: m.sets > 0 ? 0 : null,
      strength_e1rm: null,
      strength_weight: null,
      strength_reps: null,
      strength_exercise: null,
    };
  });
}
