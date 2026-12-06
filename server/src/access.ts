import type { Db } from './db.ts';

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export type Scope = 'workouts' | 'body' | 'photos' | 'profile';

/** The active coaching link for this trainer and trainee, or null. */
export async function activeLink(db: Db, trainerId: string, traineeId: string) {
  const { rows } = await db.query(
    `SELECT * FROM coach_links WHERE trainer_id = $1 AND trainee_id = $2 AND status = 'active'`,
    [trainerId, traineeId],
  );
  return rows[0] ?? null;
}

/**
 * Owners can always see their own data. Anyone else needs an active coaching link whose
 * matching permission the owner has switched on. Throws 403 otherwise.
 */
export async function assertCanView(db: Db, viewerId: string, ownerId: string, scope: Scope) {
  if (viewerId === ownerId) return;
  const link = await activeLink(db, viewerId, ownerId);
  if (!link || link[`can_view_${scope}`] !== true) throw new HttpError(403, 'Not allowed to view this');
}
