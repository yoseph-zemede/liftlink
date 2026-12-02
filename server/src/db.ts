import pg from 'pg';
import { config } from './config.ts';
import { SCHEMA_SQL } from './schema.ts';
import { seedExercises } from './seed.ts';
import { dbNameFromUrl } from './static.ts';

// numeric -> number, bigint -> number (Telegram ids are well below 2^53)
pg.types.setTypeParser(1700, (v) => parseFloat(v));
pg.types.setTypeParser(20, (v) => Number(v));
pg.types.setTypeParser(1082, (v) => v); // date -> 'YYYY-MM-DD', no timezone shifting

export const pool = new pg.Pool({
  connectionString: config.databaseUrl,
  // Serverless instances are short-lived; keep the pool small so many instances don't exhaust the database.
  max: process.env.VERCEL ? 3 : 10,
});
export type Db = pg.Pool | pg.PoolClient;

/**
 * Applies the schema and seeds the starter exercises. An advisory lock makes this safe when
 * several serverless instances cold-start at the same moment.
 */
export async function bootstrap(): Promise<void> {
  const c = await pool.connect();
  try {
    await c.query('SELECT pg_advisory_lock(727274)');
    await c.query(SCHEMA_SQL);
    await seedExercises(c);
  } finally {
    await c.query('SELECT pg_advisory_unlock(727274)').catch(() => {});
    c.release();
  }
}

export async function tx<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const out = await fn(c);
    await c.query('COMMIT');
    return out;
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  } finally {
    c.release();
  }
}

/**
 * Local use only: creates the target database on first run. Needs a role allowed to CREATE DATABASE.
 * Hosted databases (Neon etc.) already exist, so Vercel never calls this.
 */
export async function ensureDatabase(): Promise<void> {
  try {
    await pool.query('SELECT 1');
    return;
  } catch (e) {
    if ((e as { code?: string }).code !== '3D000') throw e; // 3D000 = database does not exist
  }
  const name = dbNameFromUrl(config.databaseUrl);
  if (!name) throw new Error('DATABASE_URL has no usable database name (use letters, numbers and underscores).');
  const adminUrl = new URL(config.databaseUrl);
  adminUrl.pathname = '/postgres';
  const admin = new pg.Client({ connectionString: adminUrl.toString() });
  await admin.connect();
  try {
    await admin.query(`CREATE DATABASE "${name}"`);
    console.log(`Created database "${name}".`);
  } finally {
    await admin.end();
  }
}
