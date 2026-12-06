// A member's physical profile and fitness goals: validation, age, and plain guidance for coaches. Pure functions.

export const GOALS = ['muscle_gain', 'weight_loss', 'toning', 'strength', 'general_fitness', 'endurance'] as const;
export type Goal = (typeof GOALS)[number];
export const GOAL_LABELS: Record<Goal, string> = {
  muscle_gain: 'Muscle gain',
  weight_loss: 'Weight loss',
  toning: 'Muscle toning',
  strength: 'Strength building',
  general_fitness: 'General fitness and health',
  endurance: 'Endurance',
};
export const GENDERS = ['female', 'male', 'other', 'prefer_not'] as const;
export const EXPERIENCE = ['beginner', 'intermediate', 'advanced'] as const;

export class FitnessError extends Error {}

export interface MemberProfile {
  birth_date: string | null;
  gender: (typeof GENDERS)[number] | null;
  height_cm: number | null;
  target_weight_kg: number | null;
  waist_cm: number | null;
  chest_cm: number | null;
  hips_cm: number | null;
  arm_cm: number | null;
  thigh_cm: number | null;
  body_fat_pct: number | null;
  goals: Goal[];
  goal_notes: string | null;
  experience: (typeof EXPERIENCE)[number] | null;
  days_per_week: number | null;
  limitations: string | null;
}

const RANGES: Record<string, [number, number, string]> = {
  height_cm: [100, 250, 'Height'],
  target_weight_kg: [25, 400, 'Target weight'],
  waist_cm: [30, 250, 'Waist'],
  chest_cm: [50, 250, 'Chest'],
  hips_cm: [50, 250, 'Hips'],
  arm_cm: [15, 80, 'Arm'],
  thigh_cm: [25, 120, 'Thigh'],
  body_fat_pct: [3, 60, 'Body fat'],
};

const blank = (v: unknown) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');

function number(key: string, v: unknown): number | null {
  if (blank(v)) return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(',', '.'));
  const [lo, hi, label] = RANGES[key];
  if (!Number.isFinite(n) || n < lo || n > hi) throw new FitnessError(`${label} must be between ${lo} and ${hi}.`);
  return Math.round(n * 10) / 10;
}

function text(label: string, v: unknown, max: number): string | null {
  if (blank(v)) return null;
  if (typeof v !== 'string') throw new FitnessError(`${label} is not valid.`);
  const t = v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ').trim();
  if (t.length > max) throw new FitnessError(`${label} must be ${max} characters or fewer.`);
  return t || null;
}

const oneOf = <T extends string>(label: string, v: unknown, allowed: readonly T[]): T | null => {
  if (blank(v)) return null;
  if (!allowed.includes(v as T)) throw new FitnessError(`${label} is not valid.`);
  return v as T;
};

/** Age in whole years on `now`, or null when there is no birth date. */
export function ageFrom(birth: string | null, now = new Date()): number | null {
  if (!birth) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(birth);
  if (!m) return null;
  let age = now.getUTCFullYear() - Number(m[1]);
  const before = now.getUTCMonth() + 1 < Number(m[2]) || (now.getUTCMonth() + 1 === Number(m[2]) && now.getUTCDate() < Number(m[3]));
  if (before) age--;
  return age;
}

function birthDate(v: unknown, now: Date): string | null {
  if (blank(v)) return null;
  const s = String(v);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  const d = m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))) : null;
  if (!m || !d || d.getUTCMonth() !== Number(m[2]) - 1 || d.getUTCDate() !== Number(m[3])) throw new FitnessError('Date of birth is not a real date.');
  const age = ageFrom(s, now);
  if (age == null || age < 12 || age > 100) throw new FitnessError('Date of birth must give an age between 12 and 100.');
  return s;
}

/** Turns whatever the form sent into a clean profile, or throws a message a person can act on. */
export function cleanMemberProfile(input: unknown, now = new Date()): MemberProfile {
  const o = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const rawGoals = Array.isArray(o.goals) ? o.goals : [];
  const goals = [...new Set(rawGoals)].filter((g): g is Goal => GOALS.includes(g as Goal));
  if (rawGoals.length > 0 && goals.length !== new Set(rawGoals).size) throw new FitnessError('One of the goals is not valid.');
  let days: number | null = null;
  if (!blank(o.days_per_week)) {
    days = Number(o.days_per_week);
    if (!Number.isInteger(days) || days < 1 || days > 7) throw new FitnessError('Training days per week must be between 1 and 7.');
  }
  return {
    birth_date: birthDate(o.birth_date, now),
    gender: oneOf('Gender', o.gender, GENDERS),
    height_cm: number('height_cm', o.height_cm),
    target_weight_kg: number('target_weight_kg', o.target_weight_kg),
    waist_cm: number('waist_cm', o.waist_cm),
    chest_cm: number('chest_cm', o.chest_cm),
    hips_cm: number('hips_cm', o.hips_cm),
    arm_cm: number('arm_cm', o.arm_cm),
    thigh_cm: number('thigh_cm', o.thigh_cm),
    body_fat_pct: number('body_fat_pct', o.body_fat_pct),
    goals,
    goal_notes: text('Goal notes', o.goal_notes, 500),
    experience: oneOf('Experience', o.experience, EXPERIENCE),
    days_per_week: days,
    limitations: text('Injuries or limitations', o.limitations, 500),
  };
}

const GUIDANCE: Record<Goal, string> = {
  muscle_gain: 'Muscle gain: train each muscle about twice a week, 6 to 12 reps for 3 to 5 sets, with enough protein and a small calorie surplus.',
  weight_loss: 'Weight loss: keep lifting to hold on to muscle, add 2 to 3 cardio sessions a week, and aim for a modest calorie deficit.',
  toning: 'Muscle toning: moderate loads for 8 to 15 reps plus some cardio. Consistency matters more than any single session.',
  strength: 'Strength: build around the main compound lifts at 1 to 6 reps with 2 to 4 minutes of rest, and add load steadily.',
  general_fitness: 'General fitness: full-body strength work 2 to 3 days a week, regular cardio and some mobility work.',
  endurance: 'Endurance: build a base with longer, lower-intensity cardio and higher-rep strength work (12 to 20 reps) with short rests.',
};
const LEVEL: Record<string, string> = {
  beginner: 'Beginner: keep volume low and the plan simple. Technique comes before load.',
  intermediate: 'Intermediate: progress with a clear rule, such as adding weight when all reps are hit.',
  advanced: 'Advanced: use planned variation and deload weeks to keep progressing.',
};

/** Starting points for a coach. General guidance only, never medical advice. */
export function goalGuidance(p: Pick<MemberProfile, 'goals' | 'experience' | 'limitations' | 'days_per_week'>): string[] {
  const lines = p.goals.map((g) => GUIDANCE[g]);
  if (p.experience) lines.push(LEVEL[p.experience]);
  if (p.days_per_week) lines.push(`They can train ${p.days_per_week} ${p.days_per_week === 1 ? 'day' : 'days'} a week, so plan the routines to fit that.`);
  if (p.limitations) lines.push('They listed injuries or limitations. Read them before choosing exercises.');
  return lines;
}
