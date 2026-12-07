import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { validateInitData } from './telegram-auth.ts';
import { epley1rm, bestOf, detectPrs, workoutVolume, type LoggedSet } from './training.ts';

const TOKEN = '123456:TEST-TOKEN';

/** Builds a correctly signed initData string the way Telegram would. */
function sign(fields: Record<string, string>, token = TOKEN): string {
  const dcs = Object.entries(fields)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(token).digest();
  const hash = createHmac('sha256', secret).update(dcs).digest('hex');
  return new URLSearchParams({ ...fields, hash }).toString();
}

const NOW = 1_800_000_000_000;
const fresh = () => ({
  auth_date: String(Math.floor(NOW / 1000) - 10),
  query_id: 'AAH',
  start_param: 'invite_abc',
  user: JSON.stringify({ id: 42, first_name: 'Anna', username: 'anna' }),
});

test('accepts valid initData and exposes user and start_param', () => {
  const r = validateInitData(sign(fresh()), TOKEN, 3600, NOW);
  assert.equal(r.user.id, 42);
  assert.equal(r.user.first_name, 'Anna');
  assert.equal(r.startParam, 'invite_abc');
});

test('rejects a wrong bot token', () => {
  assert.throws(() => validateInitData(sign(fresh(), 'other:TOKEN'), TOKEN, 3600, NOW), /signature/);
});

test('rejects tampered fields', () => {
  const tampered = sign(fresh()).replace('Anna', 'Evil');
  assert.throws(() => validateInitData(tampered, TOKEN, 3600, NOW), /signature/);
});

test('rejects missing hash, expired and future-dated data', () => {
  assert.throws(() => validateInitData('user=%7B%7D', TOKEN, 3600, NOW), /no hash/);
  const old = { ...fresh(), auth_date: String(Math.floor(NOW / 1000) - 7200) };
  assert.throws(() => validateInitData(sign(old), TOKEN, 3600, NOW), /expired/);
  const future = { ...fresh(), auth_date: String(Math.floor(NOW / 1000) + 600) };
  assert.throws(() => validateInitData(sign(future), TOKEN, 3600, NOW), /future/);
});

const set = (weight: number, reps: number, extra: Partial<LoggedSet> = {}): LoggedSet => ({
  set_type: 'normal', weight, reps, completed: true, ...extra,
});

test('epley 1RM', () => {
  assert.equal(epley1rm(100, 1), 100);
  assert.equal(epley1rm(100, 5), 116.67);
  assert.equal(epley1rm(100, 20), 0); // too many reps to extrapolate
  assert.equal(epley1rm(0, 5), 0);
});

test('warm-up and incomplete sets are ignored', () => {
  const b = bestOf([
    set(200, 5, { set_type: 'warmup' }),
    set(150, 5, { completed: false }),
    set(80, 8),
  ]);
  assert.equal(b.weight, 80);
  assert.equal(b.reps, 8);
});

test('PR detection: baseline, improvement, backfill', () => {
  const prev = { e1rm: 116.67, weight: 100, reps: 5 };
  assert.deepEqual(detectPrs('weights', null, [set(100, 5)], false), []); // first log is a baseline
  assert.deepEqual(detectPrs('weights', prev, [set(100, 5)], false), []); // equal is not a PR
  const prs = detectPrs('weights', prev, [set(105, 5)], false);
  assert.deepEqual(prs.map((p) => p.kind).sort(), ['e1rm', 'weight']);
  assert.deepEqual(detectPrs('weights', prev, [set(105, 5)], true), []); // backfilled never claims
  assert.deepEqual(detectPrs('bodyweight', { e1rm: 0, weight: 0, reps: 10 }, [set(0, 12)], false), [
    { kind: 'reps', value: 12 },
  ]);
});

test('workout volume', () => {
  assert.equal(workoutVolume([set(100, 5), set(100, 5), set(50, 10, { set_type: 'warmup' })]), 1000);
});

import { safeJoin, dbNameFromUrl, mimeFor } from './static.ts';

test('static paths cannot escape the web root', () => {
  const root = '/srv/web/dist';
  assert.equal(safeJoin(root, '/assets/app.js'), '/srv/web/dist/assets/app.js');
  assert.equal(safeJoin(root, '/'), '/srv/web/dist');
  assert.equal(safeJoin(root, '/../secrets.env'), null);
  assert.equal(safeJoin(root, '/%2e%2e/secrets.env'), null);
  assert.equal(safeJoin(root, '/assets/..%2f..%2fsecrets.env'), null);
  assert.equal(safeJoin(root, '/..\\secrets.env'), null);
  assert.equal(safeJoin(root, '/a%00b'), null);
  assert.equal(safeJoin(root, '/%E0%A4%A'), null); // malformed escape
});

test('database name parsing and mime types', () => {
  assert.equal(dbNameFromUrl('postgres://u:p@localhost:5432/liftlink'), 'liftlink');
  assert.equal(dbNameFromUrl('postgres://u:p@localhost/lift-link; DROP'), null);
  assert.equal(dbNameFromUrl('not a url'), null);
  assert.equal(mimeFor('/x/app.JS'), 'text/javascript; charset=utf-8');
  assert.equal(mimeFor('/x/blob.bin'), 'application/octet-stream');
});

import { progressByWorkout } from './training.ts';
import { draftFromRoutine, setsFromLast, summarize, toPayload, toggleWarmup, mmss, type Routine } from '../../web/src/draft.ts';

test('progress points: one per workout, warm-ups ignored, empty workouts skipped', () => {
  const row = (workout_id: string, day: string, weight: number, reps: number, extra: Partial<LoggedSet> = {}) =>
    ({ workout_id, started_at: `${day}T10:00:00Z`, set_type: 'normal' as const, weight, reps, completed: true, ...extra });
  const pts = progressByWorkout([
    row('a', '2026-11-01', 100, 5), row('a', '2026-11-01', 60, 10, { set_type: 'warmup' }),
    row('b', '2026-11-08', 105, 5),
    row('c', '2026-11-15', 200, 5, { set_type: 'warmup' }), // only a warm-up: dropped
  ]);
  assert.deepEqual(pts.map((p) => p.workout_id), ['a', 'b']);
  assert.equal(pts[0].e1rm, 116.67);
  assert.equal(pts[0].top_weight, 100);
  assert.equal(pts[0].volume, 500);
  assert.equal(pts[1].date, '2026-11-08T10:00:00.000Z');
});

const routine: Routine = {
  id: 'r1', name: 'Push A', weekday: 1, notes: null,
  exercises: [
    { exercise_id: 'bench', exercise_name: 'Bench', kind: 'weights', rest_seconds: 120, sets: [
      { set_type: 'warmup', target_reps: 10, target_weight: 20 },
      { set_type: 'normal', target_reps: 8, target_weight: 60 },
      { set_type: 'normal', target_reps: 8, target_weight: 60 },
    ] },
    { exercise_id: 'dips', exercise_name: 'Dips', kind: 'bodyweight', rest_seconds: null, sets: [] },
  ],
};

test('routine draft: prefill from last session by working-set position, warm-ups never shift it', () => {
  const d = draftFromRoutine(routine, { bench: [{ weight: 62.5, reps: 8 }, { weight: 62.5, reps: 7 }] });
  const sets = d.exercises[0].sets;
  assert.equal(d.routine_id, 'r1');
  assert.deepEqual(sets.map((s) => [s.set_type, s.weight, s.reps]), [['warmup', '20', '10'], ['normal', '62.5', '8'], ['normal', '62.5', '7']]);
  assert.equal(sets[0].prev, undefined); // warm-up has no "previous"
  assert.equal(sets[1].prev, '62.5 × 8');
  assert.equal(d.exercises[0].rest_seconds, 120);
});

test('routine draft: falls back to targets, and to 3 blank sets when nothing is planned', () => {
  const d = draftFromRoutine(routine, {});
  assert.deepEqual(d.exercises[0].sets.map((s) => s.weight), ['20', '60', '60']);
  assert.equal(d.exercises[1].sets.length, 3);
  assert.equal(d.exercises[1].sets[0].weight, '');
  assert.equal(setsFromLast(undefined).length, 1);
  assert.equal(setsFromLast([{ weight: 50, reps: 5 }, { weight: 50, reps: 5 }]).length, 2);
});

test('payload and summary count only completed sets; warm-ups excluded from volume', () => {
  const d = draftFromRoutine(routine, {});
  d.exercises[0].sets[0].done = true; // warm-up
  d.exercises[0].sets[1].done = true; // 60 x 8
  const sum = summarize(d);
  assert.deepEqual(sum, { sets: 2, volume: 480 });
  const p = toPayload(d, new Date('2026-12-02T10:00:00Z'));
  assert.equal(p.exercises.length, 1); // dips had nothing completed
  assert.equal(p.exercises[0].sets.length, 2);
  assert.equal(p.exercises[0].sets[0].set_type, 'warmup');
  assert.equal(p.ended_at, '2026-12-02T10:00:00.000Z');
  assert.equal(toggleWarmup('normal'), 'warmup');
  assert.equal(toggleWarmup('warmup'), 'normal');
  assert.equal(mmss(75), '1:15');
  assert.equal(mmss(-3), '0:00');
});

import { assertCanView, HttpError } from './access.ts';
import type { Db } from './db.ts';

// A fake database that answers the one query assertCanView makes, from an in-memory list of links.
const links = [
  { trainer_id: 'T1', trainee_id: 'A', status: 'active', can_view_workouts: true, can_view_body: false, can_view_photos: false },
  { trainer_id: 'T2', trainee_id: 'A', status: 'active', can_view_workouts: false, can_view_body: true, can_view_photos: false },
];
const fakeDb = {
  query: async (_sql: string, p: string[]) => ({ rows: links.filter((l) => l.trainer_id === p[0] && l.trainee_id === p[1] && l.status === 'active') }),
} as unknown as Db;
const denied = (v: string, o: string, scope: 'workouts' | 'body' | 'photos') =>
  assert.rejects(() => assertCanView(fakeDb, v, o, scope), (e: unknown) => e instanceof HttpError && e.status === 403);

test('access: owners always see their own data', async () => {
  await assertCanView(fakeDb, 'A', 'A', 'photos');
});

test('access: a trainer sees only what the trainee shared', async () => {
  await assertCanView(fakeDb, 'T1', 'A', 'workouts');
  await denied('T1', 'A', 'body');
  await denied('T1', 'A', 'photos');
  await assertCanView(fakeDb, 'T2', 'A', 'body');
  await denied('T2', 'A', 'workouts');
});

test('access: strangers and reversed roles are refused', async () => {
  await denied('STRANGER', 'A', 'workouts');
  await denied('A', 'T1', 'workouts'); // a trainee cannot read their trainer's data
  await denied('T1', 'B', 'workouts'); // a trainer cannot read someone they are not linked to
});

import { earnedIncrease, type RoutineExercise } from '../../web/src/draft.ts';

const prog = (over: Partial<RoutineExercise> = {}): RoutineExercise => ({
  exercise_id: 'sq', exercise_name: 'Squat', kind: 'weights', rest_seconds: null, progression: 'linear', progression_step: 2.5,
  sets: [
    { set_type: 'warmup', target_reps: 10, target_weight: 40 },
    { set_type: 'normal', target_reps: 5, target_weight: null },
    { set_type: 'normal', target_reps: 5, target_weight: null },
  ],
  ...over,
});

test('progression: weight goes up only when every working set hit its target', () => {
  assert.equal(earnedIncrease(prog(), [{ weight: 100, reps: 5 }, { weight: 100, reps: 5 }]), 2.5);
  assert.equal(earnedIncrease(prog(), [{ weight: 100, reps: 6 }, { weight: 100, reps: 5 }]), 2.5); // beating the target counts
  assert.equal(earnedIncrease(prog(), [{ weight: 100, reps: 5 }, { weight: 100, reps: 4 }]), 0); // one set missed
  assert.equal(earnedIncrease(prog(), [{ weight: 100, reps: 5 }]), 0); // fewer sets than planned
});

test('progression: does not apply without the rule, a step, targets or a real weight', () => {
  const hit = [{ weight: 100, reps: 5 }, { weight: 100, reps: 5 }];
  assert.equal(earnedIncrease(prog({ progression: null }), hit), 0);
  assert.equal(earnedIncrease(prog({ progression_step: 0 }), hit), 0);
  assert.equal(earnedIncrease(prog({ progression_step: null }), hit), 0);
  assert.equal(earnedIncrease(prog(), []), 0); // first time ever
  assert.equal(earnedIncrease(prog({ sets: [{ set_type: 'normal', target_reps: null, target_weight: null }] }), [{ weight: 100, reps: 5 }]), 0);
  assert.equal(earnedIncrease(prog(), [{ weight: 0, reps: 5 }, { weight: 0, reps: 5 }]), 0); // bodyweight
});

test('progression: applied to the next workout, with a note, warm-ups untouched', () => {
  const r: Routine = { id: 'r', name: 'Legs', weekday: null, notes: null, exercises: [prog()] };
  const d = draftFromRoutine(r, { sq: [{ weight: 100, reps: 5 }, { weight: 100, reps: 5 }] });
  assert.deepEqual(d.exercises[0].sets.map((s) => s.weight), ['40', '102.5', '102.5']);
  assert.equal(d.exercises[0].sets[1].prev, '100 × 5'); // "last" still shows what you actually did
  assert.match(d.exercises[0].note ?? '', /up 2\.5/);
  const missed = draftFromRoutine(r, { sq: [{ weight: 100, reps: 5 }, { weight: 100, reps: 3 }] });
  assert.deepEqual(missed.exercises[0].sets.map((s) => s.weight), ['40', '100', '100']); // repeat the weight
  assert.equal(missed.exercises[0].note, undefined);
  const decimal = draftFromRoutine(r, { sq: [{ weight: 62.6, reps: 5 }, { weight: 62.6, reps: 5 }] });
  assert.equal(decimal.exercises[0].sets[1].weight, '65.1'); // no floating point noise
});

import { platesFor, describePlates, kgToUnit, unitToKg, DEFAULT_SETUP } from '../../web/src/plates.ts';

const KG = DEFAULT_SETUP.kg;

test('plates: common kg loads', () => {
  const r = platesFor(100, KG.bar, KG.plates); // 40 per side
  assert.deepEqual(r.perSide, [{ plate: 25, count: 1 }, { plate: 15, count: 1 }]);
  assert.equal(r.exact, true);
  assert.equal(describePlates(platesFor(82.5, 20, KG.plates), 20, 'kg'), 'Per side: 25 + 5 + 1.25');
  assert.equal(describePlates(platesFor(140, 20, KG.plates), 20, 'kg'), 'Per side: 2 × 25 + 10');
  assert.equal(describePlates(platesFor(20, 20, KG.plates), 20, 'kg'), 'Just the bar.');
});

test('plates: lb loads and a custom bar', () => {
  const lb = DEFAULT_SETUP.lb;
  assert.equal(describePlates(platesFor(225, lb.bar, lb.plates), lb.bar, 'lb'), 'Per side: 2 × 45');
  assert.equal(describePlates(platesFor(135, lb.bar, lb.plates), lb.bar, 'lb'), 'Per side: 45');
  assert.equal(describePlates(platesFor(60, 15, [10, 5, 2.5]), 15, 'kg'), 'Per side: 2 × 10 + 2.5');
});

test('plates: impossible and awkward targets are handled honestly', () => {
  const below = platesFor(15, 20, KG.plates);
  assert.equal(below.belowBar, true);
  assert.equal(describePlates(below, 20, 'kg'), 'That is below the 20 kg bar.');
  const odd = platesFor(81, 20, KG.plates); // 30.5 per side is not makeable; smallest plate is 1.25
  assert.equal(odd.exact, false);
  assert.equal(odd.achievable, 80);
  assert.match(describePlates(odd, 20, 'kg'), /closest: 80 kg/);
  assert.equal(platesFor(21, 20, [5]).achievable, 20); // cannot add less than one pair
  assert.equal(describePlates(platesFor(21, 20, [5]), 20, 'kg'), 'Closest is the bar alone (20 kg).');
  assert.equal(platesFor(100, 20, []).perSide.length, 0); // no plates configured
  assert.equal(platesFor(61.1, 20, [1.25, 2.5, 5, 10, 20]).achievable, 60); // no float drift
});

test('units: body weight conversion round-trips sensibly', () => {
  assert.equal(kgToUnit('kg', 80.04), 80);
  assert.equal(kgToUnit('lb', 80), 176.4);
  assert.equal(unitToKg('lb', 176.4), 80.01);
  assert.equal(unitToKg('kg', 80), 80);
  assert.ok(Math.abs(kgToUnit('lb', unitToKg('lb', 180)) - 180) < 0.1);
});

import { decodeJpeg } from './photos.ts';

const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0xff, 0xd9]);

test('photos: accepts a JPEG, refuses everything else', () => {
  assert.deepEqual([...decodeJpeg(jpeg.toString('base64'), 1000)], [...jpeg]);
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString('base64');
  assert.throws(() => decodeJpeg(png, 1000), /JPEG/); // wrong type, even if renamed .jpg
  assert.throws(() => decodeJpeg(Buffer.from('<script>alert(1)</script>').toString('base64'), 1000), /JPEG/);
  assert.throws(() => decodeJpeg('not base64 !!', 1000), /valid/);
  assert.throws(() => decodeJpeg('', 1000), /valid/);
  assert.throws(() => decodeJpeg('/9j/', 1000), /valid/); // fewer than 4 bytes decoded
});

test('photos: size limits apply before and after decoding', () => {
  const big = Buffer.concat([jpeg, Buffer.alloc(2000)]).toString('base64');
  assert.throws(() => decodeJpeg(big, 1000), /too large/);
  assert.throws(() => decodeJpeg('A'.repeat(5000), 1000), /too large/); // rejected before any decoding work
  assert.ok(decodeJpeg(big, 5000).length > 2000);
});

import { fitWithin } from '../../web/src/imagefit.ts';

test('image fitting keeps proportions, never enlarges, survives bad input', () => {
  assert.deepEqual(fitWithin(4000, 3000, 1080), { width: 1080, height: 810 });
  assert.deepEqual(fitWithin(3000, 4000, 320), { width: 240, height: 320 });
  assert.deepEqual(fitWithin(800, 600, 1080), { width: 800, height: 600 }); // already small
  assert.deepEqual(fitWithin(0, 0, 1080), { width: 1, height: 1 });
  assert.deepEqual(fitWithin(10000, 1, 100), { width: 100, height: 1 }); // never collapses to 0
});

import { parseCsv, parseWorkouts, parseDate, parseDuration, num, convertWeight, exerciseKey, exportCsv, inferKind, ImportError } from './importer.ts';

test('csv: quotes, embedded commas and newlines, CRLF, BOM, semicolons', () => {
  assert.deepEqual(parseCsv('\uFEFFa,b\r\n"x, y","say ""hi"""\r\n'), [['a', 'b'], ['x, y', 'say "hi"']]);
  assert.deepEqual(parseCsv('a,b\n"line1\nline2",2'), [['a', 'b'], ['line1\nline2', '2']]);
  assert.deepEqual(parseCsv('a;b\n1,5;2'), [['a', 'b'], ['1,5', '2']]); // European export: semicolons, decimal commas
  assert.deepEqual(parseCsv('a,b\n\n1,2\n,\n'), [['a', 'b'], ['1', '2']]); // blank rows dropped
});

test('import helpers: dates, durations, numbers, units, exercise names', () => {
  assert.equal(parseDate('2024-01-15 18:30:00')?.toISOString(), '2024-01-15T18:30:00.000Z');
  assert.equal(parseDate('2024-01-15')?.toISOString(), '2024-01-15T12:00:00.000Z');
  assert.equal(parseDate('2024-01-15T18:30:00+0200')?.toISOString(), '2024-01-15T16:30:00.000Z');
  assert.equal(parseDate('28 Jul 2025, 18:15')?.toISOString(), '2025-07-28T18:15:00.000Z');
  assert.equal(parseDate('2 January 2024, 7:05')?.toISOString(), '2024-01-02T07:05:00.000Z');
  assert.equal(parseDate('not a date'), null);
  assert.equal(parseDate('2024-13-45'), null);
  assert.equal(parseDuration('1h 5m'), 3900);
  assert.equal(parseDuration('45m'), 2700);
  assert.equal(parseDuration('01:02:00'), 3720);
  assert.equal(parseDuration('1h 5m 30s'), 3930);
  assert.equal(parseDuration('soon'), null);
  assert.equal(num('82,5'), 82.5);
  assert.equal(num(''), null);
  assert.equal(num('abc'), null);
  assert.equal(convertWeight(135, 'lb', 'kg'), 61.23);
  assert.equal(convertWeight(100, 'kg', 'kg'), 100);
  assert.equal(exerciseKey('Bench Press (Barbell)'), exerciseKey('Barbell Bench Press'));
  assert.notEqual(exerciseKey('Bench Press (Dumbbell)'), exerciseKey('Barbell Bench Press'));
});

const STRONG = [
  'Date,Workout Name,Duration,Exercise Name,Set Order,Weight,Reps,Distance,Seconds,Notes,Workout Notes,RPE',
  '2026-05-11 18:30:00,Upper A,1h 2m,Bench Press (Barbell),W,60,10,0,0,,,',
  '2026-05-11 18:30:00,Upper A,1h 2m,Bench Press (Barbell),1,100,5,0,0,,,8',
  '2026-05-11 18:30:00,Upper A,1h 2m,Bench Press (Barbell),2,100,5,0,0,,,',
  '2026-05-11 18:30:00,Upper A,1h 2m,Bench Press (Barbell),Rest Timer,0,0,0,90,,,',
  '2026-05-11 18:30:00,Upper A,1h 2m,Plank,1,0,0,0,60,,,',
  '2026-05-13 07:00:00,Lower,45m,Squat (Barbell),1,"140,5",5,0,0,,,',
].join('\n');

test('import Strong: groups workouts, warm-ups, rest rows, timed sets, decimal commas', () => {
  const r = parseWorkouts(STRONG, 'kg', 'kg');
  assert.equal(r.format, 'strong');
  assert.equal(r.unitKnown, false); // plain "Weight" column: the person must say kg or lb
  assert.equal(r.workouts.length, 2);
  const [upper, lower] = r.workouts;
  assert.equal(upper.name, 'Upper A');
  assert.equal(upper.ended_at.getTime() - upper.started_at.getTime(), 62 * 60 * 1000);
  assert.equal(upper.exercises.length, 2);
  const bench = upper.exercises[0];
  assert.deepEqual(bench.sets.map((s) => [s.set_type, s.weight, s.reps]), [['warmup', 60, 10], ['normal', 100, 5], ['normal', 100, 5]]);
  assert.deepEqual(upper.exercises[1].sets, [{ set_type: 'normal', weight: null, reps: null, seconds: 60 }]);
  assert.equal(lower.exercises[0].sets[0].weight, 140.5);
  assert.equal(r.skippedRows, 1); // the rest-timer row
  assert.equal(inferKind(bench.sets), 'weights');
  assert.equal(inferKind(upper.exercises[1].sets), 'timed');
});

test('import Strong: weights converted into the unit used here', () => {
  const lb = STRONG.replace('Weight,Reps', 'Weight (lb),Reps');
  const r = parseWorkouts(lb, 'kg', 'kg');
  assert.equal(r.unitKnown, true);
  assert.equal(r.workouts[0].exercises[0].sets[1].weight, 45.36); // 100 lb in kg
  const asLb = parseWorkouts(STRONG, 'lb', 'kg'); // file is kg (assumed), person uses lb
  assert.equal(asLb.workouts[0].exercises[0].sets[1].weight, 220.46);
});

test('import Hevy: set types, explicit units, times from the file', () => {
  const hevy = [
    'title,start_time,end_time,description,exercise_title,superset_id,exercise_notes,set_index,set_type,weight_lbs,reps,distance_miles,duration_seconds,rpe',
    'Push,"28 Jul 2025, 18:15","28 Jul 2025, 19:20",,Bench Press (Barbell),,,0,warmup,95,10,,,',
    'Push,"28 Jul 2025, 18:15","28 Jul 2025, 19:20",,Bench Press (Barbell),,,1,normal,185,5,,,8',
    'Push,"28 Jul 2025, 18:15","28 Jul 2025, 19:20",,Bench Press (Barbell),,,2,dropset,135,8,,,',
    'Push,"28 Jul 2025, 18:15","28 Jul 2025, 19:20",,Bench Press (Barbell),,,3,failure,185,6,,,',
  ].join('\n');
  const r = parseWorkouts(hevy, 'lb', 'kg');
  assert.equal(r.format, 'hevy');
  assert.equal(r.unitKnown, true);
  const w = r.workouts[0];
  assert.equal(w.ended_at.getTime() - w.started_at.getTime(), 65 * 60 * 1000);
  assert.deepEqual(w.exercises[0].sets.map((s) => [s.set_type, s.weight, s.reps]), [['warmup', 95, 10], ['normal', 185, 5], ['drop', 135, 8], ['normal', 185, 6]]);
});

test('import FitNotes and generic files: per-row units, one workout per day', () => {
  const fit = ['Date,Exercise,Category,Weight,Weight Unit,Reps,Distance,Distance Unit,Time', '2026-07-14,Bench Press,Chest,80,kg,8,,,', '2026-07-14,Squat,Legs,225,lbs,5,,,', '2026-07-16,Bench Press,Chest,82.5,kg,6,,,'].join('\n');
  const r = parseWorkouts(fit, 'kg', 'kg');
  assert.equal(r.format, 'generic');
  assert.equal(r.unitKnown, true);
  assert.equal(r.workouts.length, 2);
  assert.equal(r.workouts[0].name, 'Imported workout');
  assert.equal(r.workouts[0].exercises[1].sets[0].weight, 102.06); // 225 lb in kg, converted per row
});

test('import: bad input gives clear errors and never crashes', () => {
  assert.throws(() => parseWorkouts('', 'kg', 'kg'), ImportError);
  assert.throws(() => parseWorkouts('foo,bar\n1,2', 'kg', 'kg'), /does not look like/);
  const junk = 'Date,Workout Name,Duration,Exercise Name,Set Order,Weight,Reps\nnope,A,,Squat,1,100,5\n2026-01-01 10:00:00,A,,Squat,1,99999,5\n2026-01-01 10:00:00,A,,Squat,2,100,-3';
  assert.throws(() => parseWorkouts(junk, 'kg', 'kg'), /No usable workouts/);
});

test('export then import round-trips, including warm-ups and tricky names', () => {
  const csv = exportCsv([
    { workout_name: 'Push, "heavy"', started_at: '2026-11-02T09:00:00Z', ended_at: '2026-11-02T10:05:00Z', exercise_name: 'Bench Press', set_number: 1, set_type: 'warmup', weight: 40, reps: 10, seconds: null, rpe: null },
    { workout_name: 'Push, "heavy"', started_at: '2026-11-02T09:00:00Z', ended_at: '2026-11-02T10:05:00Z', exercise_name: 'Bench Press', set_number: 2, set_type: 'normal', weight: 82.5, reps: 5, seconds: null, rpe: 8 },
    { workout_name: 'Push, "heavy"', started_at: '2026-11-02T09:00:00Z', ended_at: '2026-11-02T10:05:00Z', exercise_name: 'Plank', set_number: 1, set_type: 'rest_pause', weight: null, reps: null, seconds: 45, rpe: null },
  ], 'kg');
  assert.match(csv.split('\n')[0], /^Date,Workout Name,Duration,Exercise Name,Set Order,Weight \(kg\),Reps/);
  const r = parseWorkouts(csv, 'kg', 'kg');
  assert.equal(r.unitKnown, true); // the export states its unit, so nobody has to guess
  assert.equal(r.workouts.length, 1);
  assert.equal(r.workouts[0].name, 'Push, "heavy"');
  assert.equal(r.workouts[0].ended_at.getTime() - r.workouts[0].started_at.getTime(), 65 * 60 * 1000);
  assert.deepEqual(r.workouts[0].exercises[0].sets.map((s) => [s.set_type, s.weight, s.reps]), [['warmup', 40, 10], ['normal', 82.5, 5]]);
  assert.deepEqual(r.workouts[0].exercises[1].sets, [{ set_type: 'rest_pause', weight: null, reps: null, seconds: 45 }]);
});

import { runImport, previewImport } from './import-db.ts';

/** A fake database that records every statement and answers the few queries the importer relies on. */
function fakeImportDb(opts: { existing: { id: string; name: string }[]; duplicateWorkouts?: number }) {
  const calls: { sql: string; params: unknown[][] | unknown[] }[] = [];
  let seenWorkoutBatch = false;
  const db = {
    query: async (sql: string, params: unknown[]) => {
      calls.push({ sql, params });
      if (sql.includes('FROM exercises')) return { rows: opts.existing };
      if (sql.startsWith('\n      INSERT INTO exercises') || sql.includes('INSERT INTO exercises')) {
        const names = params[1] as string[];
        return { rows: names.map((name, i) => ({ id: `new-${i}`, name })) };
      }
      if (sql.includes('INSERT INTO workouts')) {
        const ids = params[1] as string[];
        seenWorkoutBatch = true;
        return { rows: ids.slice(opts.duplicateWorkouts ?? 0).map((id) => ({ id })) }; // the first N "already exist"
      }
      return { rows: [] };
    },
  } as unknown as Db;
  return { db, calls, wasUsed: () => seenWorkoutBatch };
}

test('import to database: matches known exercises, creates the rest, aligned bulk arrays', async () => {
  const parsed = parseWorkouts(STRONG, 'kg', 'kg').workouts;
  const f = fakeImportDb({ existing: [{ id: 'bench-id', name: 'Barbell Bench Press' }] });
  const preview = await previewImport(f.db, 'u1', parsed);
  assert.deepEqual([preview.matched, preview.added], [1, 2]); // bench matches by words; plank and squat are new
  assert.deepEqual(preview.addedNames.sort(), ['Plank', 'Squat (Barbell)']);

  const out = await runImport(f.db, 'u1', parsed, 'strong');
  assert.deepEqual(out, { imported: 2, duplicates: 0, sets: 5, newExercises: 2 });

  const sets = f.calls.find((c) => c.sql.includes('INSERT INTO sets'))!.params as unknown[][];
  assert.equal(sets.length, 6);
  assert.ok(sets.every((a) => a.length === 5)); // every column array has one entry per set
  assert.deepEqual(sets[2], ['warmup', 'normal', 'normal', 'normal', 'normal']); // set types, in order
  const we = f.calls.find((c) => c.sql.includes('INSERT INTO workout_exercises'))!.params as unknown[][];
  assert.ok(we[2].includes('bench-id')); // the existing exercise was reused
  assert.equal(we[0].length, 3); // bench + plank (Upper A) and squat (Lower)
  const wk = f.calls.find((c) => c.sql.includes('INSERT INTO workouts'))!;
  assert.match(wk.sql, /ON CONFLICT \(user_id, client_id\) DO NOTHING/);
  assert.match(wk.sql, /true, t\.cid/); // imported workouts are marked backfilled
});

test('import to database: re-importing adds nothing and writes no sets', async () => {
  const parsed = parseWorkouts(STRONG, 'kg', 'kg').workouts;
  const f = fakeImportDb({ existing: [{ id: 'bench-id', name: 'Barbell Bench Press' }, { id: 'p', name: 'Plank' }, { id: 's', name: 'Barbell Squat' }], duplicateWorkouts: 2 });
  const out = await runImport(f.db, 'u1', parsed, 'strong');
  assert.deepEqual(out, { imported: 0, duplicates: 2, sets: 0, newExercises: 0 });
  assert.equal(f.calls.some((c) => c.sql.includes('INSERT INTO sets')), false);
  assert.equal(f.calls.some((c) => c.sql.includes('INSERT INTO exercises')), false);
});

test('import to database: ids are stable per source, start time and name', async () => {
  const parsed = parseWorkouts(STRONG, 'kg', 'kg').workouts;
  const cids = async (source: string) => {
    const f = fakeImportDb({ existing: [] });
    await runImport(f.db, 'u1', parsed, source);
    return (f.calls.find((c) => c.sql.includes('INSERT INTO workouts'))!.params as unknown[][])[5] as string[];
  };
  const a = await cids('strong');
  assert.deepEqual(a, await cids('strong')); // same file, same ids: safe to re-import
  assert.notDeepEqual(a, await cids('hevy'));
  assert.ok(a.every((c) => /^imp:[0-9a-f]{40}$/.test(c)));
});

import { DEFAULT_DELOAD } from '../../web/src/draft.ts';

const dbl = (over: Partial<RoutineExercise> = {}): RoutineExercise => ({
  exercise_id: 'row', exercise_name: 'Row', kind: 'weights', rest_seconds: null, progression: 'double', progression_step: 2.5, rep_min: 8,
  sets: [
    { set_type: 'normal', target_reps: 12, target_weight: null },
    { set_type: 'normal', target_reps: 12, target_weight: null },
    { set_type: 'normal', target_reps: 12, target_weight: null },
  ],
  ...over,
});
const routineOf = (ex: RoutineExercise): Routine => ({ id: 'r', name: 'Back', weekday: null, notes: null, exercises: [ex] });

test('double progression: top of the range on every set raises weight and resets reps to the bottom', () => {
  const d = draftFromRoutine(routineOf(dbl()), { row: [{ weight: 50, reps: 12 }, { weight: 50, reps: 12 }, { weight: 50, reps: 13 }] });
  assert.deepEqual(d.exercises[0].sets.map((s) => [s.weight, s.reps]), [['52.5', '8'], ['52.5', '8'], ['52.5', '8']]);
  assert.match(d.exercises[0].note ?? '', /top of the range.*up 2\.5.*start again at 8/);
});

test('double progression: inside the range the weight stays and the goal is shown', () => {
  const d = draftFromRoutine(routineOf(dbl()), { row: [{ weight: 50, reps: 12 }, { weight: 50, reps: 10 }, { weight: 50, reps: 9 }] });
  assert.deepEqual(d.exercises[0].sets.map((s) => [s.weight, s.reps]), [['50', '12'], ['50', '10'], ['50', '9']]);
  assert.match(d.exercises[0].note ?? '', /Aim for 12 reps on every set/);
  const first = draftFromRoutine(routineOf(dbl()), {}); // never done before: no advice yet
  assert.equal(first.exercises[0].note, undefined);
  assert.equal(earnedIncrease(dbl({ progression_step: 0 }), [{ weight: 50, reps: 12 }, { weight: 50, reps: 12 }, { weight: 50, reps: 12 }]), 0);
});

test('double progression without a lowest rep count behaves like add-weight', () => {
  const d = draftFromRoutine(routineOf(dbl({ rep_min: null })), { row: [{ weight: 50, reps: 12 }, { weight: 50, reps: 12 }, { weight: 50, reps: 12 }] });
  assert.deepEqual(d.exercises[0].sets.map((s) => [s.weight, s.reps]), [['52.5', '12'], ['52.5', '12'], ['52.5', '12']]);
});

test('deload: lighter, one working set fewer, warm-ups kept, no progression, flagged for the server', () => {
  const ex = prog(); // warm-up + 2 working sets, linear progression
  const normal = draftFromRoutine(routineOf(ex), { sq: [{ weight: 100, reps: 5 }, { weight: 100, reps: 5 }] });
  assert.deepEqual(normal.exercises[0].sets.map((s) => s.weight), ['40', '102.5', '102.5']);
  const d = draftFromRoutine(routineOf(ex), { sq: [{ weight: 100, reps: 5 }, { weight: 100, reps: 5 }] }, { ...DEFAULT_DELOAD, increment: 2.5 });
  assert.deepEqual(d.exercises[0].sets.map((s) => [s.set_type, s.weight]), [['warmup', '40'], ['normal', '90']]); // 10% lighter, no +2.5
  assert.equal(d.deload, true);
  assert.match(d.exercises[0].note ?? '', /Deload: 10% lighter and one set fewer/);
  assert.equal(toPayload(d).deload, true);
  assert.equal(toPayload(normal).deload, false);
});

test('deload: rounds to loadable weights and never removes the only working set', () => {
  const single = dbl({ sets: [{ set_type: 'normal', target_reps: 12, target_weight: null }] });
  const d = draftFromRoutine(routineOf(single), { row: [{ weight: 62.5, reps: 10 }] }, { factor: 0.9, increment: 2.5 });
  assert.equal(d.exercises[0].sets.length, 1);
  assert.equal(d.exercises[0].sets[0].weight, '57.5'); // 56.25 rounded to the nearest 2.5
  const lb = draftFromRoutine(routineOf(single), { row: [{ weight: 135, reps: 10 }] }, { factor: 0.9, increment: 5 });
  assert.equal(lb.exercises[0].sets[0].weight, '120'); // 121.5 rounded to the nearest 5
});

import { cleanGymName, cleanLocation, canStopBeingTrainer, ProfileError } from './profile.ts';

test('profile: gym and location are trimmed, tidied and bounded', () => {
  assert.equal(cleanGymName('  Iron   Temple\n Gym '), 'Iron Temple Gym');
  assert.equal(cleanLocation('Addis Ababa'), 'Addis Ababa');
  assert.equal(cleanLocation('አዲስ አበባ'), 'አዲስ አበባ'); // non-Latin names are fine
  assert.equal(cleanGymName('Gym\u0000\u0007 One'), 'Gym One'); // control characters become spaces
  assert.equal(cleanGymName('A'.repeat(80)).length, 80);
});

test('profile: refuses empty, tiny, huge and meaningless values with a clear message', () => {
  assert.throws(() => cleanGymName(''), (e: unknown) => e instanceof ProfileError && e.message === 'Gym name must be at least 2 characters.');
  assert.throws(() => cleanLocation(' a '), /at least 2/);
  assert.throws(() => cleanGymName('A'.repeat(81)), /80 characters or fewer/);
  assert.throws(() => cleanLocation('--'), /letters or numbers/);
  assert.throws(() => cleanLocation(undefined), /Location is required/);
  assert.throws(() => cleanGymName(42), /Gym name is required/);
});

test('profile: a trainer with active clients cannot switch back to member', () => {
  assert.equal(canStopBeingTrainer(0), true);
  assert.equal(canStopBeingTrainer(1), false);
});

import { weekDays, greeting, initials, placeLine } from '../../web/src/home.ts';

test('week strip: Monday to Sunday, marks trained days and today', () => {
  const thu = new Date(2026, 11, 3, 15, 0); // Thursday 3 December 2026, local time
  const days = weekDays(thu, [new Date(2026, 10, 30, 9, 0).toISOString(), new Date(2026, 11, 2, 18, 0).toISOString(), new Date(2026, 11, 2, 19, 0).toISOString()], 'en');
  assert.deepEqual(days.map((d) => d.key), ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06']);
  assert.deepEqual(days.map((d) => d.label), ['M', 'T', 'W', 'T', 'F', 'S', 'S']);
  assert.deepEqual(days.map((d) => d.done), [true, false, true, false, false, false, false]); // two workouts on one day count once
  assert.deepEqual(days.map((d) => d.today), [false, false, false, true, false, false, false]);
  assert.equal(weekDays(new Date(2026, 11, 6), [], 'en')[0].key, '2026-11-30'); // Sunday still belongs to the week that began Monday
  assert.equal(weekDays(new Date(2026, 11, 7), [], 'en')[0].key, '2026-12-07'); // and Monday starts a new one
});

test('home helpers: greeting, initials and the place line', () => {
  assert.equal(greeting(new Date(2026, 0, 1, 7)), 'Good morning');
  assert.equal(greeting(new Date(2026, 0, 1, 12)), 'Good afternoon');
  assert.equal(greeting(new Date(2026, 0, 1, 20)), 'Good evening');
  assert.equal(initials('Anna Lee'), 'AL');
  assert.equal(initials('dawit'), 'D');
  assert.equal(initials('አበበ በቀለ'), 'አበ');
  assert.equal(initials('   '), '?');
  assert.equal(placeLine('Iron Temple Gym', 'Addis Ababa'), 'Iron Temple Gym, Addis Ababa');
  assert.equal(placeLine(null, 'Addis Ababa'), 'Addis Ababa');
  assert.equal(placeLine(undefined, null), '');
});

import { cleanMemberProfile, ageFrom, goalGuidance, FitnessError } from './fitness.ts';
import { cleanCoachProfile, summarizeRatings, cleanReview, reviewEligibility, inviteDecision, profileCompleteness, CoachError } from './coach.ts';
import { mapOpenGym, mapFreeExerciseDb, categoryFor, mediaUrl, mediaKind, describeFields } from './exercise-import.ts';

const TODAY = new Date(Date.UTC(2026, 11, 4, 12));

test('member profile: valid input is cleaned, blanks become null, units are as stored', () => {
  const p = cleanMemberProfile({ birth_date: '1995-06-15', gender: 'female', height_cm: '172,5', waist_cm: 74, goals: ['strength', 'strength', 'endurance'], experience: 'beginner', days_per_week: '3', limitations: '  bad left knee ', goal_notes: '' }, TODAY);
  assert.equal(p.height_cm, 172.5);
  assert.equal(p.waist_cm, 74);
  assert.deepEqual(p.goals, ['strength', 'endurance']);
  assert.equal(p.days_per_week, 3);
  assert.equal(p.limitations, 'bad left knee');
  assert.equal(p.goal_notes, null);
  assert.equal(p.chest_cm, null);
  assert.deepEqual(cleanMemberProfile({}, TODAY).goals, []);
  assert.equal(cleanMemberProfile(null, TODAY).birth_date, null);
});

test('member profile: bad values give clear messages', () => {
  const bad = (input: object, re: RegExp) => assert.throws(() => cleanMemberProfile(input, TODAY), (e: unknown) => e instanceof FitnessError && re.test(e.message));
  bad({ height_cm: 20 }, /Height must be between 100 and 250/);
  bad({ height_cm: 'tall' }, /Height/);
  bad({ body_fat_pct: 80 }, /Body fat/);
  bad({ goals: ['get_huge'] }, /goals is not valid/);
  bad({ gender: 'x' }, /Gender/);
  bad({ days_per_week: 9 }, /between 1 and 7/);
  bad({ birth_date: '2026-02-30' }, /real date/);
  bad({ birth_date: '2020-01-01' }, /between 12 and 100/);
  bad({ limitations: 'a'.repeat(501) }, /500 characters/);
});

test('age is computed from the birth date, including the day before a birthday', () => {
  assert.equal(ageFrom('1995-12-04', TODAY), 31);
  assert.equal(ageFrom('1995-12-05', TODAY), 30);
  assert.equal(ageFrom(null, TODAY), null);
  assert.equal(ageFrom('nonsense', TODAY), null);
});

test('goal guidance gives a coach a starting point for each goal and flags limitations', () => {
  const lines = goalGuidance({ goals: ['muscle_gain', 'weight_loss'], experience: 'beginner', limitations: 'knee', days_per_week: 3 });
  assert.equal(lines.length, 5);
  assert.match(lines[0], /^Muscle gain/);
  assert.match(lines.join(' '), /3 days a week/);
  assert.match(lines.at(-1)!, /limitations/);
  assert.deepEqual(goalGuidance({ goals: [], experience: null, limitations: null, days_per_week: null }), []);
});

test('coach profile: cleaned, tags de-duplicated, qualifications and years checked', () => {
  const p = cleanCoachProfile({
    full_name: ' Abel  Tesfaye ', bio: 'Strength coach with a focus on beginners.', specializations: ['strength', 'rehab'],
    expertise: ['Powerlifting', 'powerlifting', ' Kettlebells '], years_experience: '8', approach: 'Simple plans that you can keep doing.',
    qualifications: [{ title: 'NSCA-CPT', issuer: 'NSCA', year: 2019 }, { title: '', issuer: '', year: '' }], languages: ['Amharic', 'English'], formats: ['online'], availability: 'Weekdays after 5pm',
  }, TODAY);
  assert.equal(p.full_name, 'Abel Tesfaye'.replace(' ', ' ').replace('Abel Tesfaye', 'Abel Tesfaye'));
  assert.deepEqual(p.expertise, ['Powerlifting', 'Kettlebells']);
  assert.equal(p.qualifications.length, 1); // the empty row is ignored
  assert.equal(p.years_experience, 8);
  assert.deepEqual(p.formats, ['online']);
});

test('coach profile: invalid input is refused with a clear message', () => {
  const bad = (input: object, re: RegExp) => assert.throws(() => cleanCoachProfile(input, TODAY), (e: unknown) => e instanceof CoachError && re.test(e.message));
  bad({ specializations: ['wizardry'] }, /specializations is not valid/);
  bad({ years_experience: 99 }, /between 0 and 60/);
  bad({ qualifications: [{ title: 'X', year: 2000 }] }, /at least 2/);
  bad({ qualifications: [{ title: 'Certified', year: 2999 }] }, /year/);
  bad({ qualifications: [{ issuer: 'Someone' }] }, /needs a title/);
  bad({ bio: 'short' }, /at least 10/);
  bad({ expertise: Array.from({ length: 11 }, (_, i) => `skill ${i}`) }, /at most 10/);
  bad({ formats: ['telepathy'] }, /training formats is not valid/);
});

test('profile completeness lists what is missing', () => {
  const empty = cleanCoachProfile({}, TODAY);
  assert.equal(profileCompleteness(empty, false).percent, 0);
  const full = cleanCoachProfile({ full_name: 'Abel T', bio: 'A long enough biography.', specializations: ['strength'], qualifications: [{ title: 'Cert' }], years_experience: 3, approach: 'A long enough approach.' }, TODAY);
  assert.deepEqual(profileCompleteness(full, true), { percent: 100, missing: [] });
  assert.deepEqual(profileCompleteness(full, false).missing, ['a profile picture']);
});

test('ratings: average to one decimal, distribution per star, junk ignored', () => {
  assert.deepEqual(summarizeRatings([]), { count: 0, average: null, distribution: [0, 0, 0, 0, 0] });
  const s = summarizeRatings([5, 5, 4, 3, 5, 0, 9, 4.5]);
  assert.equal(s.count, 5);
  assert.equal(s.average, 4.4);
  assert.deepEqual(s.distribution, [0, 0, 1, 1, 3]);
  assert.equal(cleanReview({ rating: 4, body: '  Great  coach ', anonymous: true }).body, 'Great coach'.replace('  ', ' '));
  assert.throws(() => cleanReview({ rating: 6 }), /1 to 5 stars/);
  assert.throws(() => cleanReview({ rating: 3.5 }), /1 to 5 stars/);
  assert.equal(cleanReview({ rating: 5 }).body, null);
});

test('reviews: only accepted clients, after enough time together', () => {
  const day = 86_400_000;
  const link = (status: string, ago: number | null) => ({ status, accepted_at: ago == null ? null : new Date(TODAY.getTime() - ago * day) });
  assert.equal(reviewEligibility(null, TODAY, 7).allowed, false);
  assert.equal(reviewEligibility(link('invited', null), TODAY, 7).allowed, false); // never accepted
  assert.equal(reviewEligibility(link('declined', null), TODAY, 7).allowed, false);
  const early = reviewEligibility(link('active', 2), TODAY, 7);
  assert.equal(early.allowed, false);
  assert.match(early.reason!, /after 7 days together\. 5 days to go/);
  assert.equal(reviewEligibility(link('active', 7), TODAY, 7).allowed, true);
  assert.equal(reviewEligibility(link('ended', 40), TODAY, 7).allowed, true); // an ended link still counts as a real client
  assert.equal(reviewEligibility(link('active', 0), TODAY, 0).allowed, true); // minimum can be switched off for testing
});

test('invitations: duplicates, recent declines and the pending cap are blocked', () => {
  const day = 86_400_000;
  assert.deepEqual(inviteDecision(null, 0, TODAY), { action: 'create' });
  assert.equal(inviteDecision({ status: 'active', responded_at: null }, 0, TODAY).action, 'blocked');
  assert.equal(inviteDecision({ status: 'invited', responded_at: null }, 0, TODAY).action, 'blocked');
  assert.equal(inviteDecision(null, 50, TODAY).action, 'blocked');
  assert.equal(inviteDecision({ status: 'declined', responded_at: new Date(TODAY.getTime() - 3 * day) }, 0, TODAY).action, 'blocked');
  assert.deepEqual(inviteDecision({ status: 'declined', responded_at: new Date(TODAY.getTime() - 20 * day) }, 0, TODAY), { action: 'refresh' });
  assert.deepEqual(inviteDecision({ status: 'ended', responded_at: null }, 0, TODAY), { action: 'refresh' });
});

test('exercise import: openGym records with several spellings of the same fields', () => {
  const a = mapOpenGym({ id: '0042', name: { en: 'Barbell Bench Press', de: 'Bankdrücken' }, bodyPart: 'chest', equipment: 'barbell', target: 'pectorals', secondaryMuscles: ['triceps', 'Pectorals'], instructions: { en: ['Lie on the bench.', 'Lower the bar.'] }, description: 'A classic press.', gif: '0042.gif' });
  assert.equal(a!.name, 'Barbell Bench Press');
  assert.equal(a!.category, 'Chest');
  assert.deepEqual(a!.secondary_muscles, ['triceps']); // the primary muscle is not repeated
  assert.deepEqual(a!.steps, ['Lie on the bench.', 'Lower the bar.']);
  assert.equal(a!.media_path, '0042.gif');
  assert.equal(a!.kind, 'weights');
  const b = mapOpenGym({ title: 'Plank', body_part: 'waist', instructions: 'Get into position. Hold your core tight. Breathe.' }, 'file-7');
  assert.equal(b!.source_id, 'file-7');
  assert.equal(b!.category, 'Core');
  assert.equal(b!.kind, 'timed');
  assert.deepEqual(b!.steps, ['Get into position.', 'Hold your core tight.', 'Breathe.']);
  assert.equal(mapOpenGym({ id: 1 }), null); // no name, nothing to import
});

test('exercise import: free-exercise-db records (public domain) map exactly', () => {
  const r = mapFreeExerciseDb({ id: '3_4_Sit-Up', name: '3/4 Sit-Up', category: 'strength', equipment: 'body only', primaryMuscles: ['abdominals'], secondaryMuscles: ['quadriceps'], instructions: ['Lie down.', 'Sit up.'], images: ['3_4_Sit-Up/0.jpg', '3_4_Sit-Up/1.jpg'] });
  assert.equal(r!.source, 'free-exercise-db');
  assert.equal(r!.category, 'Core');
  assert.equal(r!.equipment, 'body weight');
  assert.equal(r!.kind, 'bodyweight');
  assert.equal(r!.media_path, '3_4_Sit-Up/0.jpg');
  assert.equal(mapFreeExerciseDb({ id: 'x', name: 'Stretch', category: 'stretching', primaryMuscles: ['hamstrings'] })!.category, 'Stretching and mobility');
});

test('exercise categories, media addresses and field report', () => {
  assert.equal(categoryFor('upper legs', []), 'Legs');
  assert.equal(categoryFor(null, ['lats']), 'Back');
  assert.equal(categoryFor(null, ['gluteus maximus']), 'Glutes');
  assert.equal(categoryFor('mystery', []), 'Other');
  assert.equal(mediaKind('a/b.MP4'), 'video');
  assert.equal(mediaKind('a/b.gif'), 'image');
  assert.equal(mediaUrl('https://cdn.example.com/media/', 'a b/0042.gif'), 'https://cdn.example.com/media/a%20b/0042.gif');
  assert.equal(mediaUrl(undefined, '0042.gif'), null); // no media base configured: nothing is shown
  assert.equal(mediaUrl(undefined, 'https://x.test/a.gif'), 'https://x.test/a.gif');
  assert.deepEqual(describeFields([{ name: 'a', foo: 1 }, { name: 'b' }]), [{ key: 'name', seen: 2 }, { key: 'foo', seen: 1 }]);
});

import { upsertExercises } from './exercise-db.ts';
import { assertCanView as assertView } from './access.ts';

test('exercise database import: merges with starter exercises, bulk-inserts the rest, arrays line up', async () => {
  const calls: { sql: string; params: unknown[] }[] = [];
  const db = {
    query: async (sql: string, params: unknown[]) => {
      calls.push({ sql, params });
      if (sql.includes('FROM exercises WHERE owner_id IS NULL AND source IS NULL')) return { rows: [{ id: 'starter-bench', name: 'Barbell Bench Press' }] };
      if (sql.includes('INSERT INTO exercises')) return { rows: (params[0] as string[]).map((_, i) => ({ inserted: i !== 1 })) }; // pretend the second one already existed
      return { rows: [] };
    },
  } as unknown as Db;
  const mk = (name: string, id: string) => mapFreeExerciseDb({ id, name, category: 'strength', primaryMuscles: ['chest'], instructions: ['Do it.'], images: [`${id}/0.jpg`] })!;
  const out = await upsertExercises(db, [mk('Bench Press (Barbell)', 'b1'), mk('Cable Crossover', 'c1'), mk('Pec Deck', 'p1')]);
  assert.deepEqual(out, { added: 1, updated: 1, merged: 1 }); // bench matched the starter by its words
  const merge = calls.find((c) => c.sql.startsWith('UPDATE exercises SET source'))!;
  assert.equal(merge.params[0], 'starter-bench');
  const insert = calls.find((c) => c.sql.includes('INSERT INTO exercises'))!;
  const arrays = insert.params as unknown[][];
  assert.equal(arrays.length, 11);
  assert.ok(arrays.every((a) => a.length === 2)); // one entry per new exercise in every column
  assert.match(insert.sql, /ON CONFLICT \(source, source_id\) WHERE source IS NOT NULL DO UPDATE/);
});

test('access: profile is its own permission, separate from workouts', async () => {
  const links = [{ trainer_id: 'T', trainee_id: 'A', status: 'active', can_view_workouts: false, can_view_profile: true }];
  const db = { query: async (_s: string, p: string[]) => ({ rows: links.filter((l) => l.trainer_id === p[0] && l.trainee_id === p[1]) }) } as unknown as Db;
  await assertView(db, 'T', 'A', 'profile');
  await assert.rejects(() => assertView(db, 'T', 'A', 'workouts'), (e: unknown) => e instanceof HttpError && e.status === 403);
});

import { THEMES, contrast, mix, resolveTokens, getTheme, rgba, type Mode } from '../../web/src/themes.ts';

test('colour maths: contrast and mixing behave', () => {
  assert.equal(contrast('#000000', '#FFFFFF').toFixed(1), '21.0');
  assert.equal(contrast('#777777', '#777777').toFixed(1), '1.0');
  assert.equal(mix('#000000', '#FFFFFF', 0.5), '#808080');
  assert.equal(mix('#102030', '#102030', 0.7), '#102030');
  assert.equal(rgba('#FF8000', 0.2), 'rgba(255, 128, 0, 0.2)');
});

test('themes: eight themes, each with its own light and dark palette, unique ids', () => {
  assert.equal(THEMES.length, 8);
  assert.equal(new Set(THEMES.map((t) => t.id)).size, 8);
  for (const t of THEMES) assert.notDeepEqual(t.light, t.dark);
  assert.equal(getTheme('nope').id, 'cobalt'); // an unknown or missing choice falls back safely
  assert.equal(getTheme(null).id, 'cobalt');
});

// Readability is a rule, not a hope: every theme must pass in both modes.
for (const theme of THEMES) {
  for (const mode of ['light', 'dark'] as Mode[]) {
    test(`theme ${theme.id} (${mode}): text, buttons and tags are readable`, () => {
      const p = theme[mode];
      const t = resolveTokens(theme, mode);
      const min = (a: string, b: string, need: number, what: string) => assert.ok(contrast(a, b) >= need, `${what}: ${contrast(a, b).toFixed(2)} is below ${need}`);
      min(p.text, p.bg, 7, 'text on background');
      min(p.text, p.surface, 7, 'text on surface');
      min(p.muted, p.bg, 4.5, 'muted text on background');
      min(p.muted, p.surface, 4.5, 'muted text on surface');
      min(p.muted, t['--surface-2'], 4.5, 'muted text on filled fields');
      min(p.onAccent, p.accent, 4.5, 'button label on accent');
      min(p.onAccent, t['--accent-press'], 4.5, 'button label when pressed');
      min(p.accentText, p.surface, 4.5, 'accent text on surface');
      min(p.accentText, p.bg, 4.5, 'accent text on background');
      min(p.accentText, p.accentSoft, 4.5, 'tag text on its tint');
      min(p.text, p.accentSoft, 7, 'text on the tinted notice');
      min(t['--danger'], p.surface, 4.5, 'danger text on surface');
      min(t['--danger'], t['--danger-soft'], 4.5, 'danger text on its tint');
      assert.equal(Object.keys(t).length, 22);
      assert.ok(Object.values(t).every((v) => typeof v === 'string' && v.length > 0));
    });
  }
}

import { parseAppearance, effectiveMode, DEFAULT_APPEARANCE } from '../../web/src/themes.ts';

test('appearance: saved choices are read safely and auto follows the system', () => {
  assert.deepEqual(parseAppearance(null), DEFAULT_APPEARANCE);
  assert.deepEqual(parseAppearance('not json'), DEFAULT_APPEARANCE);
  assert.deepEqual(parseAppearance('{"theme":"ember","mode":"dark"}'), { theme: 'ember', mode: 'dark' });
  assert.deepEqual(parseAppearance('{"theme":"gone","mode":"purple"}'), DEFAULT_APPEARANCE); // damaged values fall back
  assert.deepEqual(parseAppearance('{"theme":"forest"}'), { theme: 'forest', mode: 'auto' }); // a partial choice is completed
  assert.equal(effectiveMode('auto', true), 'dark');
  assert.equal(effectiveMode('auto', false), 'light');
  assert.equal(effectiveMode('light', true), 'light'); // an explicit choice beats the system
  assert.equal(effectiveMode('dark', false), 'dark');
});
