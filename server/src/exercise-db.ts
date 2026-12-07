import type { Db } from './db.ts';
import type { MappedExercise } from './exercise-import.ts';

/** Two names are the same exercise if they use the same words in any order, ignoring punctuation and case. */
export const exerciseKey = (name: string) =>
  name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean).sort().join(' ');

const chunk = <T>(items: T[], size: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
};

export interface UpsertSummary { added: number; updated: number; merged: number }

/**
 * Loads mapped exercises into the shared catalogue. Running it again updates what it added before (matched by
 * source and id). An exercise that already exists under the same words, such as a starter exercise, is enriched
 * instead of duplicated, so workouts that refer to it keep working.
 */
export async function upsertExercises(db: Db, items: MappedExercise[]): Promise<UpsertSummary> {
  const existing = (await db.query(`SELECT id, name FROM exercises WHERE owner_id IS NULL AND source IS NULL`)).rows as { id: string; name: string }[];
  const byKey = new Map(existing.map((r) => [exerciseKey(r.name), r.id]));
  const seenKeys = new Set<string>();
  const fresh: MappedExercise[] = [];
  let merged = 0;

  for (const e of items) {
    const key = exerciseKey(e.name);
    const match = byKey.get(key);
    if (match && !seenKeys.has(key)) {
      seenKeys.add(key);
      await db.query(
        `UPDATE exercises SET source = $2, source_id = $3,
                category = COALESCE(category, $4), description = COALESCE(description, $5),
                steps = CASE WHEN cardinality(steps) = 0 THEN $6::text[] ELSE steps END,
                equipment = COALESCE(equipment, $7), media_path = COALESCE(media_path, $8)
         WHERE id = $1`,
        [match, e.source, e.source_id, e.category, e.description, e.steps, e.equipment, e.media_path],
      );
      merged++;
    } else fresh.push(e);
  }

  let added = 0;
  let updated = 0;
  for (const part of chunk(fresh, 400)) {
    const { rows } = await db.query(
      `INSERT INTO exercises (owner_id, name, category, description, steps, equipment, kind, primary_muscles, secondary_muscles, media_path, source, source_id)
       SELECT NULL, t.name, t.category, t.description, ARRAY(SELECT jsonb_array_elements_text(t.steps::jsonb)), t.equipment, t.kind,
              ARRAY(SELECT jsonb_array_elements_text(t.pm::jsonb)), ARRAY(SELECT jsonb_array_elements_text(t.sm::jsonb)), t.media, t.source, t.source_id
       FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[], $8::text[], $9::text[], $10::text[], $11::text[])
            AS t(name, category, description, steps, equipment, kind, pm, sm, media, source, source_id)
       ON CONFLICT (source, source_id) WHERE source IS NOT NULL DO UPDATE SET
         name = EXCLUDED.name, category = EXCLUDED.category, description = EXCLUDED.description, steps = EXCLUDED.steps,
         equipment = EXCLUDED.equipment, kind = EXCLUDED.kind, primary_muscles = EXCLUDED.primary_muscles,
         secondary_muscles = EXCLUDED.secondary_muscles, media_path = EXCLUDED.media_path
       RETURNING (xmax = 0) AS inserted`,
      [
        part.map((e) => e.name.slice(0, 120)), part.map((e) => e.category), part.map((e) => e.description), part.map((e) => JSON.stringify(e.steps)),
        part.map((e) => e.equipment), part.map((e) => e.kind), part.map((e) => JSON.stringify(e.primary_muscles)),
        part.map((e) => JSON.stringify(e.secondary_muscles)), part.map((e) => e.media_path), part.map((e) => e.source), part.map((e) => e.source_id),
      ],
    );
    for (const r of rows) r.inserted ? added++ : updated++;
  }
  return { added, updated, merged };
}
