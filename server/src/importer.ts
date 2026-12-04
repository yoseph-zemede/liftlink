// Reads workout history exported from Strong, Hevy and FitNotes (or any CSV with date, exercise, weight, reps)
// and writes our own history back out as CSV. Pure functions: no database, no network.

export type Unit = 'kg' | 'lb';
export type SetType = 'normal' | 'warmup' | 'drop' | 'rest_pause';
export type Format = 'strong' | 'hevy' | 'generic';

export interface ImportSet { set_type: SetType; weight: number | null; reps: number | null; seconds: number | null }
export interface ImportExercise { name: string; key: string; sets: ImportSet[] }
export interface ImportWorkout { name: string; started_at: Date; ended_at: Date; exercises: ImportExercise[] }
export interface ParseResult {
  format: Format;
  /** False when the file does not say whether weights are kg or lb, so the person must tell us. */
  unitKnown: boolean;
  workouts: ImportWorkout[];
  rows: number;
  skippedRows: number;
}

export class ImportError extends Error {}

// ---------- CSV ----------

/** RFC 4180 style parser: quoted fields, doubled quotes, newlines inside quotes, BOM, comma or semicolon. */
export function parseCsv(input: string): string[][] {
  const text = input.replace(/^\uFEFF/, '');
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  const delimiter = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ';' : ',';

  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === delimiter) { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((f) => f.trim() !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== '')) rows.push(row);
  return rows;
}

const needsQuote = /[",\r\n]/;
const cell = (v: unknown) => {
  const s = v == null ? '' : String(v);
  return needsQuote.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
};
export const toCsv = (rows: unknown[][]) => rows.map((r) => r.map(cell).join(',')).join('\n') + '\n';

// ---------- small parsers ----------

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** Accepts ISO-like dates, date-only, and Hevy's "28 Jul 2025, 18:15". Times without a zone are read as UTC. */
export function parseDate(raw: string): Date | null {
  const s = raw.trim();
  if (!s) return null;
  let m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/.exec(s);
  if (m) {
    const [, y, mo, d, h = '12', mi = '00', se = '00', zone] = m;
    const iso = `${y}-${mo}-${d}T${h}:${mi}:${se}${zone ? (zone === 'Z' ? 'Z' : zone.includes(':') ? zone : `${zone.slice(0, 3)}:${zone.slice(3)}`) : 'Z'}`;
    const t = new Date(iso);
    return Number.isNaN(t.getTime()) ? null : t;
  }
  m = /^(\d{1,2})\s+([A-Za-z]{3})[A-Za-z]*\.?\s+(\d{4}),?\s+(\d{1,2}):(\d{2})$/.exec(s);
  if (m) {
    const month = MONTHS.indexOf(m[2].toLowerCase());
    if (month < 0) return null;
    const t = new Date(Date.UTC(Number(m[3]), month, Number(m[1]), Number(m[4]), Number(m[5])));
    return Number.isNaN(t.getTime()) ? null : t;
  }
  return null;
}

/** "1h 5m", "45m", "1h", "01:02:00" or "1h 5m 30s" to seconds. */
export function parseDuration(raw: string): number | null {
  const s = raw.trim().toLowerCase();
  if (!s) return null;
  const clock = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(s);
  if (clock) return clock[3] != null ? Number(clock[1]) * 3600 + Number(clock[2]) * 60 + Number(clock[3]) : Number(clock[1]) * 60 + Number(clock[2]);
  const parts = /^(?:(\d+)\s*h)?\s*(?:(\d+)\s*m)?\s*(?:(\d+)\s*s)?$/.exec(s);
  if (parts && (parts[1] || parts[2] || parts[3])) return Number(parts[1] ?? 0) * 3600 + Number(parts[2] ?? 0) * 60 + Number(parts[3] ?? 0);
  return null;
}

/** Numbers with a decimal comma ("82,5") or point; empty or junk gives null. */
export function num(raw: string | undefined): number | null {
  if (raw == null) return null;
  let s = raw.trim();
  if (!s || s === '-') return null;
  if (s.includes(',') && !s.includes('.')) s = s.replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

const LB_PER_KG = 2.2046226218;
export function convertWeight(value: number, from: Unit, to: Unit): number {
  if (from === to) return value;
  return Math.round((from === 'lb' ? value / LB_PER_KG : value * LB_PER_KG) * 100) / 100;
}

/** Two names are the same exercise if they use the same words in any order, ignoring punctuation and case. */
export const exerciseKey = (name: string) =>
  name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean).sort().join(' ');

const unitIn = (text: string): Unit | null => (/\blbs?\b|pounds?/i.test(text) ? 'lb' : /\bkgs?\b|kilo/i.test(text) ? 'kg' : null);

// ---------- parsing ----------

interface Table { headers: string[]; rows: string[][] }
const norm = (h: string) => h.trim().toLowerCase();

function detect(headers: string[]): Format | null {
  const h = new Set(headers);
  if (h.has('exercise_title') && h.has('start_time')) return 'hevy';
  if (h.has('exercise name') && h.has('set order') && h.has('workout name')) return 'strong';
  if (h.has('date') && (h.has('exercise') || h.has('exercise name')) && h.has('reps')) return 'generic';
  return null;
}

const MAX_WEIGHT = 5000;
const MAX_REPS = 1000;
const MAX_SECONDS = 86400;

export function parseWorkouts(csv: string, target: Unit, assume: Unit): ParseResult {
  const grid = parseCsv(csv);
  if (grid.length < 2) throw new ImportError('The file has no rows.');
  const table: Table = { headers: grid[0].map(norm), rows: grid.slice(1) };
  const format = detect(table.headers);
  if (!format) throw new ImportError('This does not look like a Strong, Hevy or FitNotes export. It needs at least date, exercise and reps columns.');

  const idx = (...names: string[]) => { for (const n of names) { const i = table.headers.indexOf(n); if (i >= 0) return i; } return -1; };
  const get = (row: string[], i: number) => (i >= 0 ? (row[i] ?? '') : '');

  // Columns by format
  const cDate = idx('date', 'start_time');
  const cName = idx('workout name', 'title');
  const cEnd = idx('end_time');
  const cDuration = idx('duration');
  const cExercise = idx('exercise name', 'exercise_title', 'exercise');
  const cSetOrder = idx('set order');
  const cSetType = idx('set_type', 'set type');
  const cReps = idx('reps');
  const cSeconds = idx('seconds', 'duration_seconds');
  const cRowUnit = idx('weight unit');
  let cWeight = idx('weight_kg', 'weight_lbs', 'weight_lb', 'weight');
  if (cWeight < 0) cWeight = table.headers.findIndex((h) => h.startsWith('weight'));
  const headerUnit: Unit | null = cWeight >= 0 ? unitIn(table.headers[cWeight].replace(/_/g, ' ')) : null;
  const unitKnown = headerUnit != null || cRowUnit >= 0;
  if (cDate < 0 || cExercise < 0) throw new ImportError('Could not find the date and exercise columns.');

  const workouts = new Map<string, ImportWorkout & { exMap: Map<string, ImportExercise> }>();
  let skippedRows = 0;

  for (const row of table.rows) {
    const started = parseDate(get(row, cDate));
    const exName = get(row, cExercise).trim();
    if (!started || !exName) { skippedRows++; continue; }

    // Set type
    let setType: SetType = 'normal';
    const rawType = (get(row, cSetType) || get(row, cSetOrder)).trim().toLowerCase();
    if (rawType === 'rest_pause' || rawType === 'rest-pause') setType = 'rest_pause';
    else if (rawType.includes('rest')) { skippedRows++; continue; } // Strong writes rest-timer rows too
    else if (rawType === 'w' || rawType.startsWith('warm')) setType = 'warmup';
    else if (rawType === 'd' || rawType.startsWith('drop')) setType = 'drop';

    // Numbers, with the weight converted into the unit the person uses here
    const rowUnit = cRowUnit >= 0 ? unitIn(get(row, cRowUnit)) : null;
    const from: Unit = rowUnit ?? headerUnit ?? assume;
    const rawWeight = num(get(row, cWeight));
    const weight = rawWeight == null || rawWeight <= 0 ? null : convertWeight(rawWeight, from, target);
    const reps = num(get(row, cReps));
    const seconds = num(get(row, cSeconds));
    if ((weight == null && !(reps && reps > 0) && !(seconds && seconds > 0))) { skippedRows++; continue; }
    if ((weight ?? 0) > MAX_WEIGHT || (reps ?? 0) > MAX_REPS || (reps ?? 0) < 0 || (seconds ?? 0) > MAX_SECONDS || (seconds ?? 0) < 0) { skippedRows++; continue; }

    // Which workout does this row belong to?
    const name = (format === 'generic' ? '' : get(row, cName).trim()) || 'Imported workout';
    const day = format === 'generic' ? started.toISOString().slice(0, 10) : started.toISOString();
    const gkey = `${day}|${name}`;
    let w = workouts.get(gkey);
    if (!w) {
      let ended: Date | null = null;
      if (format === 'hevy') ended = parseDate(get(row, cEnd));
      else {
        const dur = parseDuration(get(row, cDuration));
        if (dur != null && dur > 0) ended = new Date(started.getTime() + dur * 1000);
      }
      if (!ended || ended.getTime() <= started.getTime()) ended = new Date(started.getTime() + 60 * 60 * 1000);
      w = { name, started_at: started, ended_at: ended, exercises: [], exMap: new Map() };
      workouts.set(gkey, w);
    }
    const key = exerciseKey(exName);
    let ex = w.exMap.get(key);
    if (!ex) { ex = { name: exName, key, sets: [] }; w.exMap.set(key, ex); w.exercises.push(ex); }
    // Exports write 0 for "not recorded" (a plank has no reps), so zero means nothing here.
    ex.sets.push({ set_type: setType, weight, reps: reps != null && reps > 0 ? Math.round(reps) : null, seconds: seconds != null && seconds > 0 ? Math.round(seconds) : null });
  }

  const list = [...workouts.values()].map(({ exMap: _ignored, ...rest }) => rest).sort((a, b) => a.started_at.getTime() - b.started_at.getTime());
  if (list.length === 0) throw new ImportError('No usable workouts were found in this file.');
  return { format, unitKnown, workouts: list, rows: table.rows.length, skippedRows };
}

/** Which kind of exercise to create for a name we do not know yet. */
export function inferKind(sets: ImportSet[]): 'weights' | 'bodyweight' | 'timed' {
  if (sets.some((s) => (s.weight ?? 0) > 0)) return 'weights';
  if (sets.some((s) => (s.seconds ?? 0) > 0) && !sets.some((s) => (s.reps ?? 0) > 0)) return 'timed';
  return 'bodyweight';
}

// ---------- export ----------

export interface ExportRow {
  workout_name: string;
  started_at: Date | string;
  ended_at: Date | string;
  exercise_name: string;
  set_number: number;
  set_type: string;
  weight: number | null;
  reps: number | null;
  seconds: number | null;
  rpe: number | null;
}

const stamp = (d: Date | string) => new Date(d).toISOString().slice(0, 19).replace('T', ' ');
const durationText = (a: Date | string, b: Date | string) => {
  const mins = Math.max(0, Math.round((new Date(b).getTime() - new Date(a).getTime()) / 60000));
  return mins >= 60 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : `${mins}m`;
};

/** Strong-compatible columns (so other apps can read it) plus a trailing Set Type, so warm-ups survive a round trip. */
export function exportCsv(rows: ExportRow[], unit: Unit): string {
  const header = ['Date', 'Workout Name', 'Duration', 'Exercise Name', 'Set Order', `Weight (${unit})`, 'Reps', 'Distance', 'Seconds', 'Notes', 'Workout Notes', 'RPE', 'Set Type'];
  return toCsv([
    header,
    ...rows.map((r) => [stamp(r.started_at), r.workout_name, durationText(r.started_at, r.ended_at), r.exercise_name, r.set_number, r.weight ?? '', r.reps ?? '', '', r.seconds ?? '', '', '', r.rpe ?? '', r.set_type]),
  ]);
}
