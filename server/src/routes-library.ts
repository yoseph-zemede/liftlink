import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { config } from './config.ts';
import { pool } from './db.ts';
import { HttpError } from './access.ts';
import { mediaKind, mediaUrl } from './exercise-import.ts';

// The catalogue everyone can use (restricted to video-backed global exercises), a person's own exercises, and custom ones from trainers they work with.
const VISIBLE = `(owner_id IS NULL OR owner_id = $1 OR owner_id IN (SELECT trainer_id FROM coach_links WHERE trainee_id = $1 AND status = 'active'))`;
const LISTABLE = `((owner_id IS NULL AND (media_url IS NOT NULL OR media_path IS NOT NULL)) OR owner_id = $1 OR owner_id IN (SELECT trainer_id FROM coach_links WHERE trainee_id = $1 AND status = 'active'))`;
const likeEscape = (s: string) => s.replace(/[\\%_]/g, '\\$&');

interface Row { media_path: string | null; media_url: string | null; [k: string]: unknown }

/** The full record for the detail screen, with the media address worked out from where media is hosted. */
function present(r: Row) {
  const path = r.media_path ?? r.media_url;
  return { ...r, media_path: undefined, media_url: mediaUrl(config.mediaBaseUrl, path), media_kind: path ? mediaKind(path) : null };
}

export function registerLibraryRoutes(app: FastifyInstance) {
  app.get('/api/exercises', async (req) => {
    const q = z
      .object({
        q: z.string().trim().max(60).optional(), muscle: z.string().max(40).optional(), category: z.string().max(40).optional(),
        equipment: z.string().max(60).optional(), limit: z.coerce.number().int().min(1).max(100).default(40),
        offset: z.coerce.number().int().min(0).max(100_000).default(0),
      })
      .parse(req.query);
    const needle = q.q ? `%${likeEscape(q.q)}%` : null;
    const equipment = q.equipment ? `%${likeEscape(q.equipment)}%` : null;
    const { rows } = await pool.query(
      `SELECT id, owner_id, name, category, equipment, kind, per_side, primary_muscles,
              (media_path IS NOT NULL OR media_url IS NOT NULL) AS has_media
       FROM exercises
       WHERE ${LISTABLE}
         AND ($2::text IS NULL OR name ILIKE $2 OR equipment ILIKE $2
              OR array_to_string(primary_muscles, ' ') ILIKE $2 OR array_to_string(secondary_muscles, ' ') ILIKE $2)
         AND ($3::text IS NULL OR $3 = ANY(primary_muscles) OR $3 = ANY(secondary_muscles))
         AND ($4::text IS NULL OR category = $4)
         AND ($5::text IS NULL OR equipment ILIKE $5)
       ORDER BY name LIMIT $6 OFFSET $7`,
      [req.user.id, needle, q.muscle ?? null, q.category ?? null, equipment, q.limit, q.offset],
    );
    return rows;
  });

  // Categories and equipment with counts, so the app can offer filters that always lead somewhere.
  app.get('/api/exercises/meta', async (req) => {
    const [categories, equipment] = await Promise.all([
      pool.query(`SELECT category AS name, count(*)::int AS count FROM exercises WHERE ${LISTABLE} AND category IS NOT NULL GROUP BY category ORDER BY count(*) DESC, category`, [req.user.id]),
      pool.query(`SELECT equipment AS name, count(*)::int AS count FROM exercises WHERE ${LISTABLE} AND equipment IS NOT NULL GROUP BY equipment ORDER BY count(*) DESC, equipment LIMIT 30`, [req.user.id]),
    ]);
    return { categories: categories.rows, equipment: equipment.rows, media_configured: Boolean(config.mediaBaseUrl) };
  });

  app.get('/api/exercises/:id', async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const { rows } = await pool.query(
      `SELECT id, owner_id, name, category, description, steps, instructions, equipment, kind, per_side,
              primary_muscles, secondary_muscles, media_path, media_url, source
       FROM exercises WHERE id = $2 AND ${VISIBLE}`,
      [req.user.id, id],
    );
    if (!rows[0]) throw new HttpError(404, 'Exercise not found');
    return present(rows[0]);
  });
}
