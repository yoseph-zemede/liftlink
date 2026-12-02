import type { Db } from './db.ts';

type Kind = 'weights' | 'bodyweight' | 'timed' | 'cardio';
// [name, primary muscles, secondary muscles, equipment, kind, per side]
const STARTER: [string, string[], string[], string, Kind, boolean][] = [
  ['Barbell Bench Press', ['chest'], ['triceps', 'shoulders'], 'barbell', 'weights', false],
  ['Incline Dumbbell Press', ['chest'], ['shoulders', 'triceps'], 'dumbbell', 'weights', false],
  ['Push-up', ['chest'], ['triceps', 'shoulders'], 'bodyweight', 'bodyweight', false],
  ['Cable Fly', ['chest'], [], 'cable', 'weights', false],
  ['Overhead Press', ['shoulders'], ['triceps'], 'barbell', 'weights', false],
  ['Dumbbell Lateral Raise', ['shoulders'], [], 'dumbbell', 'weights', false],
  ['Face Pull', ['rear delts'], ['upper back'], 'cable', 'weights', false],
  ['Pull-up', ['lats'], ['biceps', 'upper back'], 'bodyweight', 'bodyweight', false],
  ['Lat Pulldown', ['lats'], ['biceps'], 'cable', 'weights', false],
  ['Barbell Row', ['upper back'], ['lats', 'biceps'], 'barbell', 'weights', false],
  ['Seated Cable Row', ['upper back'], ['lats', 'biceps'], 'cable', 'weights', false],
  ['One-arm Dumbbell Row', ['lats'], ['biceps'], 'dumbbell', 'weights', true],
  ['Deadlift', ['hamstrings', 'glutes'], ['lower back', 'traps'], 'barbell', 'weights', false],
  ['Romanian Deadlift', ['hamstrings'], ['glutes', 'lower back'], 'barbell', 'weights', false],
  ['Back Squat', ['quads'], ['glutes', 'hamstrings'], 'barbell', 'weights', false],
  ['Front Squat', ['quads'], ['glutes', 'core'], 'barbell', 'weights', false],
  ['Leg Press', ['quads'], ['glutes'], 'machine', 'weights', false],
  ['Bulgarian Split Squat', ['quads'], ['glutes'], 'dumbbell', 'weights', true],
  ['Walking Lunge', ['quads', 'glutes'], ['hamstrings'], 'dumbbell', 'weights', true],
  ['Leg Curl', ['hamstrings'], [], 'machine', 'weights', false],
  ['Leg Extension', ['quads'], [], 'machine', 'weights', false],
  ['Hip Thrust', ['glutes'], ['hamstrings'], 'barbell', 'weights', false],
  ['Standing Calf Raise', ['calves'], [], 'machine', 'weights', false],
  ['Barbell Curl', ['biceps'], ['forearms'], 'barbell', 'weights', false],
  ['Hammer Curl', ['biceps'], ['forearms'], 'dumbbell', 'weights', false],
  ['Triceps Pushdown', ['triceps'], [], 'cable', 'weights', false],
  ['Skull Crusher', ['triceps'], [], 'barbell', 'weights', false],
  ['Dip', ['triceps', 'chest'], ['shoulders'], 'bodyweight', 'bodyweight', false],
  ['Plank', ['core'], [], 'bodyweight', 'timed', false],
  ['Hanging Leg Raise', ['core'], ['hip flexors'], 'bodyweight', 'bodyweight', false],
  ['Cable Crunch', ['core'], [], 'cable', 'weights', false],
  ['Treadmill Run', ['cardio'], [], 'machine', 'cardio', false],
  ['Rowing Machine', ['cardio'], ['back'], 'machine', 'cardio', false],
];

/** Inserts a small, original starter catalogue when the global catalogue is empty. */
export async function seedExercises(db: Db): Promise<void> {
  const { rows } = await db.query(`SELECT 1 FROM exercises WHERE owner_id IS NULL LIMIT 1`);
  if (rows.length) return;
  for (const [name, primary, secondary, equipment, kind, perSide] of STARTER) {
    await db.query(
      `INSERT INTO exercises (name, primary_muscles, secondary_muscles, equipment, kind, per_side)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [name, primary, secondary, equipment, kind, perSide],
    );
  }
}
