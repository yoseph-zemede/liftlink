import type { Db } from './db.ts';
import { upsertExercises } from './exercise-db.ts';
import { VIDEO_CATALOG_COUNT } from './video-catalog.ts';

export const VIDEO_SEED_COUNT = VIDEO_CATALOG_COUNT;

/**
 * Populates the global exercise catalogue exclusively with YouTube video-backed exercises from
 * UNBROKEN FITNESS SOLUTIONS and safely removes any unreferenced global exercises without videos.
 */
export async function seedExercises(db: Db): Promise<void> {
  const { rows } = await db.query(
    `SELECT count(*)::int AS n FROM exercises WHERE owner_id IS NULL AND source = 'unbroken' AND media_url IS NOT NULL`,
  );
  if (Number(rows[0]?.n ?? 0) < VIDEO_SEED_COUNT) {
    const { decodeVideoCatalog } = await import('./video-catalog.ts');
    await upsertExercises(db, decodeVideoCatalog());
  }

  // Remove any global catalogue exercises that have no video and are not referenced by existing user workouts/routines/PRs.
  await db.query(
    `DELETE FROM exercises e
     WHERE e.owner_id IS NULL
       AND e.media_url IS NULL
       AND e.media_path IS NULL
       AND NOT EXISTS (SELECT 1 FROM workout_exercises we WHERE we.exercise_id = e.id OR we.swapped_from_exercise = e.id)
       AND NOT EXISTS (SELECT 1 FROM routine_exercises re WHERE re.exercise_id = e.id OR re.backup_exercise_id = e.id)
       AND NOT EXISTS (SELECT 1 FROM personal_records pr WHERE pr.exercise_id = e.id)`,
  );
}
