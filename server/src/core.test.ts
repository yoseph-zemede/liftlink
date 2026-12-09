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

import { exerciseKey } from './exercise-db.ts';

test('exerciseKey matches equivalent exercise names regardless of order or punctuation', () => {
  assert.equal(exerciseKey('Bench Press (Barbell)'), exerciseKey('Barbell Bench Press'));
  assert.notEqual(exerciseKey('Bench Press (Dumbbell)'), exerciseKey('Barbell Bench Press'));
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
import { cleanCoachProfile, summarizeRatings, cleanReview, reviewEligibility, inviteDecision, requestDecision, profileCompleteness, CoachError } from './coach.ts';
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
    full_name: ' Abel  Tesfaye ', gym_name: ' Iron  Temple ', location: ' Addis Ababa ', bio: 'Strength coach with a focus on beginners.', specializations: ['strength', 'rehab'],
    expertise: ['Powerlifting', 'powerlifting', ' Kettlebells '], years_experience: '8', approach: 'Simple plans that you can keep doing.',
    qualifications: [{ title: 'NSCA-CPT', issuer: 'NSCA', year: 2019 }, { title: '', issuer: '', year: '' }], languages: ['Amharic', 'English'], formats: ['online'], availability: 'Weekdays after 5pm',
  }, TODAY);
  assert.equal(p.full_name, 'Abel Tesfaye'.replace(' ', ' ').replace('Abel Tesfaye', 'Abel Tesfaye'));
  assert.equal(p.gym_name, 'Iron Temple');
  assert.equal(p.location, 'Addis Ababa');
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
  bad({ gym_name: 'A' }, /at least 2/);
  bad({ location: 'X' }, /at least 2/);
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
  assert.deepEqual(inviteDecision({ status: 'requested', responded_at: null }, 0, TODAY), { action: 'accept_existing' });

  // Trainee requesting a coach follows the symmetric cooldown, cap, and mutual-match rules.
  assert.deepEqual(requestDecision(null, 0, TODAY), { action: 'create' });
  assert.equal(requestDecision({ status: 'active', responded_at: null }, 0, TODAY).action, 'blocked');
  assert.equal(requestDecision({ status: 'requested', responded_at: null }, 0, TODAY).action, 'blocked');
  assert.equal(requestDecision(null, 20, TODAY).action, 'blocked');
  assert.equal(requestDecision({ status: 'declined', responded_at: new Date(TODAY.getTime() - 3 * day) }, 0, TODAY).action, 'blocked');
  assert.deepEqual(requestDecision({ status: 'declined', responded_at: new Date(TODAY.getTime() - 20 * day) }, 0, TODAY), { action: 'refresh' });
  assert.deepEqual(requestDecision({ status: 'ended', responded_at: null }, 0, TODAY), { action: 'refresh' });
  assert.deepEqual(requestDecision({ status: 'invited', responded_at: null }, 0, TODAY), { action: 'accept_existing' });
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
  const c = mapOpenGym({ id: '0100', name: '3/4 sit-up', bodyPart: 'waist', target: 'abs', equipment: 'body weight', category: 'calisthenics' });
  assert.equal(c!.name, '3/4 Sit-up');
  const d = mapOpenGym({ id: '0200', name: 'hip flexor stretch', bodyPart: 'upper legs', target: 'hip flexors', category: 'stretching', hold: true });
  assert.equal(d!.category, 'Stretching and mobility');
  assert.equal(d!.kind, 'timed');
  const e = mapOpenGym({ id: '0300', name: 'barbell hip thrust', bodyPart: 'upper legs', target: 'glutes', equipment: 'barbell', category: 'strength' });
  assert.equal(e!.category, 'Glutes');
  const f = mapOpenGym({ id: '0400', name: 'jump rope', bodyPart: 'full body', target: 'cardiovascular system', category: 'cardio' });
  assert.equal(f!.category, 'Cardio');
  assert.equal(f!.kind, 'cardio');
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

test('exercise database import: merges with starter/legacy exercises, bulk-inserts the rest, arrays line up', async () => {
  const calls: { sql: string; params: unknown[] }[] = [];
  const db = {
    query: async (sql: string, params: unknown[]) => {
      calls.push({ sql, params });
      if (sql.includes('FROM exercises WHERE owner_id IS NULL')) return { rows: [{ id: 'starter-bench', name: 'Barbell Bench Press' }] };
      if (sql.includes('UPDATE exercises SET source')) return { rows: [], rowCount: 1 };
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
  assert.equal(arrays.length, 13);
  assert.ok(arrays.every((a) => a.length === 2)); // one entry per new exercise in every column
  assert.match(insert.sql, /ON CONFLICT \(source, source_id\) WHERE source IS NOT NULL DO UPDATE/);
});

import { decodeVideoCatalog, VIDEO_CATALOG_COUNT } from './video-catalog.ts';
import { VIDEO_SEED_COUNT, seedExercises } from './seed.ts';

test('video exercise catalog: 1,100 YouTube-backed exercises, seeded cleanly and prunes unreferenced video-less rows', async () => {
  assert.equal(VIDEO_CATALOG_COUNT, VIDEO_SEED_COUNT);
  assert.equal(VIDEO_CATALOG_COUNT, 1100);
  const catalog = decodeVideoCatalog();
  assert.equal(catalog.length, 1100);

  const sourceIds = new Set<string>();
  const nameKeys = new Set<string>();
  for (const e of catalog) {
    assert.equal(e.source, 'unbroken');
    assert.ok(e.name.length > 0);
    assert.notEqual(e.category, 'Other');
    assert.ok(e.primary_muscles.length > 0);
    assert.ok(e.media_url && e.media_url.startsWith('https://www.youtube.com/watch?v='));
    assert.equal(mediaKind(e.media_url), 'youtube');
    assert.equal(mediaUrl(undefined, e.media_url), `https://www.youtube-nocookie.com/embed/${e.source_id}?rel=0&playsinline=1`);
    assert.ok(!sourceIds.has(e.source_id), `duplicate source_id: ${e.source_id}`);
    sourceIds.add(e.source_id);
    const k = exerciseKey(e.name);
    assert.ok(!nameKeys.has(k), `duplicate exerciseKey: ${e.name}`);
    nameKeys.add(k);
  }

  let insertedTotal = 0;
  let prunedVideoLess = false;
  const dbMissing = {
    query: async (sql: string, params: unknown[] = []) => {
      if (sql.includes("source = 'unbroken'")) return { rows: [{ n: 0 }] };
      if (sql.includes('FROM exercises WHERE owner_id IS NULL')) return { rows: [] };
      if (sql.includes('INSERT INTO exercises (owner_id')) {
        const names = params[0] as string[];
        insertedTotal += names.length;
        return { rows: names.map(() => ({ inserted: true })) };
      }
      if (sql.includes('DELETE FROM exercises e')) {
        assert.match(sql, /media_url IS NULL/);
        assert.match(sql, /workout_exercises/);
        assert.match(sql, /routine_exercises/);
        assert.match(sql, /personal_records/);
        prunedVideoLess = true;
      }
      return { rows: [] };
    },
  } as unknown as Db;
  await seedExercises(dbMissing);
  assert.equal(insertedTotal, 1100);
  assert.equal(prunedVideoLess, true);

  let ranBulk = false;
  let ranPrune = false;
  const dbReady = {
    query: async (sql: string) => {
      if (sql.includes("source = 'unbroken'")) return { rows: [{ n: 1100 }] };
      if (sql.includes('INSERT INTO exercises (owner_id')) ranBulk = true;
      if (sql.includes('DELETE FROM exercises e')) ranPrune = true;
      return { rows: [] };
    },
  } as unknown as Db;
  await seedExercises(dbReady);
  assert.equal(ranBulk, false);
  assert.equal(ranPrune, true);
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

test('toPayload handles decimal commas, whitespace and non-integer reps safely', () => {
  const d = draftFromRoutine(routine, {});
  d.exercises[0].sets[0].done = true;
  d.exercises[0].sets[0].weight = '62,5 ';
  d.exercises[0].sets[0].reps = '8.6';
  d.exercises[0].sets[1].done = true;
  d.exercises[0].sets[1].weight = 'abc';
  d.exercises[0].sets[1].reps = '';
  const p = toPayload(d, new Date('2026-12-02T10:00:00Z'));
  assert.equal(p.exercises[0].sets[0].weight, 62.5);
  assert.equal(p.exercises[0].sets[0].reps, 9);
  assert.equal(p.exercises[0].sets[1].weight, null);
  assert.equal(p.exercises[0].sets[1].reps, null);
});

test('API routes: DELETE with content-type application/json and empty body works, import/export removed, errors stay accurate', async (t) => {
  process.env.DATABASE_URL ??= 'postgres://test:test@localhost:5432/liftlink_test';
  process.env.BOT_TOKEN ??= TOKEN;
  process.env.ALLOW_DEV_AUTH = '1';
  process.env.NODE_ENV = 'test';

  const { pool } = await import('./db.ts');
  const { buildApp } = await import('./app.ts');

  const USER_ID = '11111111-1111-4111-8111-111111111111';
  const ROUTINE_ID = '22222222-2222-4222-8222-222222222222';
  const PHOTO_ID = '33333333-3333-4333-8333-333333333333';
  const LINK_ID = '44444444-4444-4444-8444-444444444444';
  const INVITE_ID = '55555555-5555-4555-8555-555555555555';
  const COACH_ID = '66666666-6666-4666-8666-666666666666';
  const WORKOUT_ID = '77777777-7777-4777-8777-777777777777';
  const routines = new Set([ROUTINE_ID]);
  const photos = new Set([PHOTO_ID]);
  const workouts = new Set([WORKOUT_ID]);
  const userPhotos = new Map<string, Buffer>();
  const pinState = new Map<string, { pin_hash: string | null; pin_failed_attempts: number; pin_locked_until: Date | null }>();
  const adminUsers: { id: string; email: string; name: string; role: string; password_hash: string; active: boolean }[] = [];
  let billingRow = {
    trial_days: 14,
    enforced: true,
    verify_et_enabled: true,
    verify_et_api_key_enc: null as string | null,
    verify_et_webhook_secret_enc: null as string | null,
    verify_et_telebirr: null as string | null,
    verify_et_cbe_account: null as string | null,
    verify_et_account_name: null as string | null,
    verify_et_instructions: null as string | null,
    verify_et_accounts: [] as unknown[],
    support_telegram_username: null as string | null,
    chapa_enabled: false,
    chapa_mode: 'test',
    chapa_public_key: '',
    chapa_secret_enc: null as string | null,
    chapa_encryption_enc: null as string | null,
    chapa_webhook_secret_enc: null as string | null,
  };
  const billingPlans: Record<string, unknown>[] = [];
  const feedbackRows: Record<string, unknown>[] = [];
  const paymentRows: Record<string, unknown>[] = [
    {
      id: WORKOUT_ID,
      user_id: PHOTO_ID,
      plan_id: ROUTINE_ID,
      plan_name: 'Annual Pro',
      tx_ref: 'vet-manual-001',
      chapa_ref: null,
      provider: 'verify_et',
      bank: 'telebirr',
      external_ref: 'CE25MANUAL1',
      amount: 2499,
      currency: 'ETB',
      interval_unit: 'year',
      interval_count: 1,
      status: 'failed',
      failure_reason: 'Upstream bank timeout',
      review_note: null,
    },
    {
      id: LINK_ID,
      user_id: PHOTO_ID,
      plan_id: ROUTINE_ID,
      plan_name: 'Annual Pro',
      tx_ref: 'vet-manual-002',
      chapa_ref: null,
      provider: 'verify_et',
      bank: 'cbe',
      external_ref: 'FT26MANUAL2',
      amount: 2499,
      currency: 'ETB',
      interval_unit: 'year',
      interval_count: 1,
      status: 'failed',
      failure_reason: 'Reference not synced yet',
      review_note: null,
    },
  ];

  const origQuery = pool.query.bind(pool);
  const origConnect = pool.connect.bind(pool);
  (pool as unknown as { query: (sql: string, params?: unknown[]) => Promise<{ rows: unknown[]; rowCount?: number }> }).query = async (
    sql: string,
    params: unknown[] = [],
  ) => {
    if (sql.includes('INSERT INTO users')) {
      const tgId = Number(params[0]);
      const uid = tgId === 43 ? COACH_ID : tgId === 44 ? PHOTO_ID : USER_ID;
      const expired = tgId === 44;
      return {
        rows: [{
          id: uid, telegram_id: tgId, first_name: tgId === 43 ? 'Member' : tgId === 44 ? 'Expired' : 'Anna', username: 'anna', language: 'en',
          unit: 'kg', week_start: 1, is_trainer: tgId === 42, gym_name: 'Iron', location: 'City',
          onboarded_at: expired ? '2026-11-01T00:00:00Z' : '2026-12-01T00:00:00Z',
          trial_started_at: expired ? '2026-11-01T00:00:00Z' : '2026-12-01T00:00:00Z',
          subscription_expires_at: null, subscription_plan_name: null,
          discoverable: true, suspended: false,
          has_photo: userPhotos.has(uid), photo_updated_at: userPhotos.has(uid) ? '2026-12-07T10:00:00Z' : null,
          has_pin: Boolean(pinState.get(uid)?.pin_hash),
        }],
      };
    }
    if (sql.startsWith('UPDATE users SET photo = $2')) {
      const uid = String(params[0]);
      userPhotos.set(uid, params[1] as Buffer);
      return { rows: [{ photo_updated_at: '2026-12-07T11:00:00Z' }], rowCount: 1 };
    }
    if (sql.startsWith('UPDATE users SET photo = NULL')) {
      userPhotos.delete(String(params[0]));
      return { rows: [], rowCount: 1 };
    }
    if (sql.startsWith('SELECT photo FROM users WHERE id = $1')) {
      const p = userPhotos.get(String(params[0]));
      return { rows: p ? [{ photo: p }] : [] };
    }
    if (sql.startsWith('DELETE FROM routines')) {
      const id = String(params[0]);
      const existed = routines.delete(id);
      return { rows: [], rowCount: existed ? 1 : 0 };
    }
    if (sql.startsWith('DELETE FROM workouts')) {
      const id = String(params[0]);
      const existed = workouts.delete(id);
      return { rows: [], rowCount: existed ? 1 : 0 };
    }
    if (sql.startsWith('DELETE FROM progress_photos')) {
      const id = String(params[0]);
      const existed = photos.delete(id);
      return { rows: [], rowCount: existed ? 1 : 0 };
    }
    if (sql.includes('UPDATE coach_links SET status = $3, responded_at = now()') && sql.includes('RETURNING trainee_id')) {
      return { rows: [{ trainee_id: COACH_ID }], rowCount: 1 };
    }
    if (sql.startsWith('UPDATE coach_links SET status')) return { rows: [], rowCount: 1 };
    if (sql.includes('FROM coach_links WHERE id = $1 AND trainer_id = $2')) return { rows: [{ accepted_at: null }], rowCount: 1 };
    if (sql.startsWith('DELETE FROM coach_links')) return { rows: [], rowCount: 1 };
    if (sql.startsWith('DELETE FROM coach_reviews')) return { rows: [], rowCount: 1 };
    if (sql.startsWith('UPDATE coach_profiles SET photo = NULL')) return { rows: [], rowCount: 1 };
    if (sql.includes('INSERT INTO member_profiles (user_id, target_weight_kg')) return { rows: [], rowCount: 1 };
    if (sql.startsWith('SELECT target_weight_kg FROM member_profiles')) return { rows: [{ target_weight_kg: 72.5 }], rowCount: 1 };
    if (sql.startsWith('SELECT gender FROM member_profiles')) return { rows: [{ gender: 'female' }], rowCount: 1 };
    if (sql.startsWith('UPDATE users SET is_trainer = $2')) {
      return {
        rows: [{
          id: String(params[0]), telegram_id: 43, first_name: 'Member', username: 'member', language: 'en',
          unit: params[4] ?? 'kg', week_start: 1, is_trainer: Boolean(params[1]), gym_name: params[2] ?? null, location: params[3] ?? null,
          onboarded_at: '2026-12-07T12:00:00Z', discoverable: true, has_photo: false, photo_updated_at: null, has_pin: false,
        }],
      };
    }
    if (sql.startsWith('UPDATE users SET unit = COALESCE')) {
      return {
        rows: [{
          id: String(params[0]), telegram_id: 42, first_name: 'Anna', username: 'anna', language: 'en',
          unit: params[1] ?? 'kg', week_start: params[2] ?? 1, is_trainer: true, gym_name: 'Iron', location: 'City',
          onboarded_at: '2026-12-01T00:00:00Z', discoverable: true, has_photo: false, photo_updated_at: null,
        }],
      };
    }
    if (sql.includes('FROM sets s') && sql.includes('e.primary_muscles')) {
      return {
        rows: [{
          started_at: new Date().toISOString(),
          exercise_id: PHOTO_ID,
          exercise_name: 'Barbell Bench Press',
          kind: 'weights',
          category: 'Chest',
          primary_muscles: ['chest'],
          secondary_muscles: ['triceps', 'shoulders'],
          weight: 80,
          reps: 8,
          seconds: null,
        }],
      };
    }
    if (sql.startsWith('INSERT INTO exercises')) {
      return {
        rows: [{
          id: ROUTINE_ID,
          owner_id: params[0],
          name: params[1],
          category: params[2],
          primary_muscles: params[3],
          secondary_muscles: params[4],
          equipment: params[5],
          kind: params[6],
          per_side: params[7],
          instructions: params[8],
          media_url: params[9],
          has_media: Boolean(params[9]),
        }],
      };
    }
    if (sql.includes('FROM exercises WHERE id = $2')) {
      return {
        rows: [{
          id: params[1],
          owner_id: params[0],
          name: 'Cable Chest Fly',
          category: 'Chest',
          description: null,
          steps: [],
          instructions: 'Keep elbows soft.',
          equipment: 'cable',
          kind: 'weights',
          per_side: false,
          primary_muscles: ['chest'],
          secondary_muscles: [],
          media_path: null,
          media_url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
          source: null,
        }],
      };
    }
    if (sql.includes('WHERE cl.trainer_id = $1 AND cl.status = \'active\'')) {
      return {
        rows: [{
          link_id: ROUTINE_ID, user_id: COACH_ID, first_name: 'Mila', username: 'mila_fit', telegram_id: '777',
          unit: 'kg', gym_name: null, location: null, has_photo: false, photo_updated_at: null,
          can_view_workouts: true, can_view_body: false, can_view_photos: false, can_view_profile: false,
          accepted_at: '2026-12-01T00:00:00Z', last_workout: null, workouts_7d: 0,
        }],
      };
    }
    if (sql.includes('WHERE cl.trainee_id = $1 AND cl.status IN (\'requested\', \'declined\')')) {
      return {
        rows: [{
          id: ROUTINE_ID, status: 'requested', invited_at: '2026-12-09T00:00:00Z', responded_at: null,
          coach_id: USER_ID, first_name: 'Anna', full_name: 'Anna Coach', gym_name: 'Iron', location: 'City',
          has_photo: false, photo_updated_at: null,
        }],
      };
    }
    if (sql.includes('FROM coach_links cl') && sql.includes('JOIN users u ON u.id = cl.trainer_id')) {
      return {
        rows: [{
          link_id: ROUTINE_ID, user_id: USER_ID, first_name: 'Anna', username: 'anna_coach', telegram_id: '42',
          gym_name: 'Iron', location: 'City', has_photo: false, photo_updated_at: null,
          can_view_workouts: true, can_view_body: false, can_view_photos: false, can_view_profile: false,
          rating_average: 5.0, rating_count: 1,
        }],
      };
    }
    if (sql.includes('FROM users WHERE id = $1 AND is_trainer')) {
      return {
        rows: [{
          id: USER_ID, first_name: 'Anna', username: 'anna_coach', telegram_id: '42',
          gym_name: 'Iron', location: 'City', has_photo: false, photo_updated_at: null,
        }],
      };
    }
    if (sql.includes('FROM coach_links WHERE trainer_id = $1 AND trainee_id = $2') && sql.includes('accepted_at')) {
      return { rows: params[1] === COACH_ID ? [{ id: ROUTINE_ID, status: 'active', accepted_at: '2026-12-01T00:00:00Z' }] : [] };
    }
    if (sql.includes('SELECT id, first_name, telegram_id FROM users WHERE id = $1 AND is_trainer = true')) {
      return { rows: params[0] === USER_ID ? [{ id: USER_ID, first_name: 'Anna', telegram_id: 42 }] : [] };
    }
    if (sql.includes('WHERE u.is_trainer = true')) {
      return {
        rows: [{
          user_id: USER_ID, first_name: 'Anna', username: 'anna_coach', full_name: 'Anna Coach',
          gym_name: 'Iron', location: 'City', bio: 'Strength & conditioning coach',
          specializations: ['strength'], formats: ['in_person'], years_experience: 5, availability: null,
          has_photo: false, photo_updated_at: null, relation: 'none', link_id: null,
          rating_average: 5.0, rating_count: 1,
        }],
      };
    }
    if (sql.includes('SELECT id, status, responded_at FROM coach_links WHERE trainer_id = $1 AND trainee_id = $2')) {
      return { rows: [] };
    }
    if (sql.includes('SELECT count(*)::int AS n FROM coach_links WHERE trainee_id = $1 AND status = \'requested\'')) {
      return { rows: [{ n: 0 }] };
    }
    if (sql.includes('INSERT INTO coach_links (trainer_id, trainee_id, invite_token, status, invited_at)')) {
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes('WHERE cl.trainer_id = $1 AND cl.status = \'requested\'')) {
      return {
        rows: [{
          id: ROUTINE_ID, invited_at: '2026-12-09T00:00:00Z', trainee_id: COACH_ID,
          first_name: 'Mila', username: 'mila_fit', gym_name: null, location: null,
          has_photo: false, photo_updated_at: null,
        }],
      };
    }
    if (sql.includes('SELECT telegram_id FROM users WHERE id = $1')) {
      return { rows: [{ telegram_id: 43 }] };
    }
    if (sql.includes('SELECT pin_hash, pin_failed_attempts, pin_locked_until FROM users')) {
      const s = pinState.get(String(params[0]));
      return { rows: s ? [s] : [{ pin_hash: null, pin_failed_attempts: 0, pin_locked_until: null }] };
    }
    if (sql.includes('UPDATE users SET pin_failed_attempts = $2')) {
      const uid = String(params[0]);
      const cur = pinState.get(uid) ?? { pin_hash: null, pin_failed_attempts: 0, pin_locked_until: null };
      pinState.set(uid, {
        pin_hash: cur.pin_hash,
        pin_failed_attempts: Number(params[1]),
        pin_locked_until: params[2] ? new Date(Date.now() + 60_000) : null,
      });
      return { rows: [], rowCount: 1 };
    }
    if (sql.startsWith('UPDATE users SET pin_failed_attempts = 0, pin_locked_until = NULL')) {
      const uid = String(params[0]);
      const cur = pinState.get(uid) ?? { pin_hash: null, pin_failed_attempts: 0, pin_locked_until: null };
      pinState.set(uid, { pin_hash: cur.pin_hash, pin_failed_attempts: 0, pin_locked_until: null });
      return { rows: [], rowCount: 1 };
    }
    if (sql.startsWith('UPDATE users SET pin_hash = $2')) {
      pinState.set(String(params[0]), { pin_hash: String(params[1]), pin_failed_attempts: 0, pin_locked_until: null });
      return { rows: [], rowCount: 1 };
    }
    if (sql.startsWith('UPDATE users SET pin_hash = NULL')) {
      pinState.set(String(params[0]), { pin_hash: null, pin_failed_attempts: 0, pin_locked_until: null });
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes('SELECT count(*)::int AS n FROM admin_users')) {
      return { rows: [{ n: adminUsers.length }] };
    }
    if (sql.startsWith('INSERT INTO admin_users')) {
      const id = adminUsers.length === 0 ? USER_ID : COACH_ID;
      const isBootstrap = sql.includes("'owner'");
      const row = isBootstrap
        ? { id, email: String(params[0]), name: String(params[1]), role: 'owner', password_hash: String(params[2]), active: true }
        : { id, email: String(params[0]), name: String(params[1]), role: String(params[2]), password_hash: String(params[3]), active: true };
      adminUsers.push(row);
      return { rows: [row] };
    }
    if (sql.includes('FROM admin_users WHERE email = $1')) {
      const u = adminUsers.find((x) => x.email === String(params[0]));
      return { rows: u ? [u] : [] };
    }
    if (sql.includes('FROM admin_users WHERE id = $1')) {
      const u = adminUsers.find((x) => x.id === String(params[0]));
      return { rows: u ? [u] : [] };
    }
    if (sql.includes('FROM admin_users') && sql.includes('ORDER BY')) {
      return { rows: adminUsers };
    }
    if (sql.startsWith('SELECT id, first_name') && sql.includes('FROM users WHERE id = $1')) {
      return { rows: [{ id: String(params[0]), first_name: 'Anna', subscription_expires_at: null }] };
    }
    if (sql.includes('FROM admin_audit_logs')) {
      return { rows: [] };
    }
    if (sql.includes('FROM billing_settings WHERE id = 1')) {
      return { rows: [billingRow] };
    }
    if (sql.startsWith('UPDATE billing_settings SET support_telegram_username = $1')) {
      billingRow.support_telegram_username = params[0] == null ? null : String(params[0]);
      return { rows: [], rowCount: 1 };
    }
    if (sql.startsWith('UPDATE billing_settings SET')) {
      if (params[0] != null) billingRow.trial_days = Number(params[0]);
      if (params[1] != null) billingRow.enforced = Boolean(params[1]);
      if (params[2] != null) billingRow.verify_et_enabled = Boolean(params[2]);
      if (params[3] != null) billingRow.verify_et_api_key_enc = String(params[3]);
      if (params[4] != null) billingRow.verify_et_webhook_secret_enc = String(params[4]);
      if (params[5]) billingRow.verify_et_telebirr = params[6] == null ? null : String(params[6]);
      if (params[7]) billingRow.verify_et_cbe_account = params[8] == null ? null : String(params[8]);
      if (params[9]) billingRow.verify_et_account_name = params[10] == null ? null : String(params[10]);
      if (params[11]) billingRow.verify_et_instructions = params[12] == null ? null : String(params[12]);
      if (params[13]) billingRow.verify_et_accounts = JSON.parse(String(params[14] ?? '[]'));
      if (params[15] != null) billingRow.chapa_enabled = Boolean(params[15]);
      if (params[16] != null) billingRow.chapa_mode = String(params[16]);
      if (params[17]) billingRow.chapa_public_key = String(params[18] ?? '');
      if (params[19] != null) billingRow.chapa_secret_enc = String(params[19]);
      if (params[20] != null) billingRow.chapa_encryption_enc = String(params[20]);
      if (params[21] != null) billingRow.chapa_webhook_secret_enc = String(params[21]);
      return { rows: [], rowCount: 1 };
    }
    if (sql.startsWith('INSERT INTO subscription_plans')) {
      const plan = {
        id: ROUTINE_ID, name: params[0], description: params[1], price: params[2], currency: params[3],
        interval_unit: params[4], interval_count: params[5], badge: params[6], features: params[7],
        active: params[8], sort_order: params[9],
      };
      billingPlans.push(plan);
      return { rows: [plan] };
    }
    if (sql.includes('FROM subscription_plans WHERE active')) {
      return { rows: billingPlans.filter((p) => p.active !== false) };
    }
    if (sql.includes('FROM subscription_plans')) {
      return { rows: billingPlans };
    }
    if (sql.includes('AS pending_reviews') && sql.includes('AS unread_feedback')) {
      const wantBilling = Boolean(params[0]);
      const wantFeedback = Boolean(params[1]);
      return {
        rows: [{
          pending_reviews: wantBilling ? paymentRows.filter((r) => r.status === 'pending_review').length : 0,
          unread_feedback: wantFeedback ? feedbackRows.filter((f) => f.status === 'new').length : 0,
        }],
      };
    }
    if (sql.startsWith('INSERT INTO user_feedback')) {
      const row = {
        id: WORKOUT_ID,
        user_id: String(params[0]),
        category: String(params[1]),
        message: String(params[2]),
        status: 'new',
        read_by: null as string | null,
        read_at: null as string | null,
        created_at: new Date().toISOString(),
        user_name: 'Anna',
        username: 'anna',
        is_trainer: false,
        read_by_email: null as string | null,
      };
      feedbackRows.push(row);
      return { rows: [row] };
    }
    if (sql.includes('SELECT count(*)::int AS n FROM user_feedback')) {
      return { rows: [{ n: feedbackRows.filter((f) => f.status === 'new').length }] };
    }
    if (sql.includes('FROM user_feedback WHERE user_id = $1')) {
      return { rows: feedbackRows.filter((f) => f.user_id === String(params[0])) };
    }
    if (sql.includes('FROM user_feedback')) {
      const status = String(params[0] ?? 'all');
      return { rows: status === 'all' ? feedbackRows : feedbackRows.filter((f) => f.status === status) };
    }
    if (sql.startsWith('UPDATE user_feedback')) {
      const f = feedbackRows.find((r) => r.id === String(params[0]));
      if (!f) return { rows: [], rowCount: 0 };
      f.status = String(params[1]);
      f.read_at = f.status === 'read' ? new Date().toISOString() : null;
      return { rows: [{ id: f.id, status: f.status, read_at: f.read_at }], rowCount: 1 };
    }
    if (sql.includes("status = 'paid' AND lower(bank)")) {
      const bank = String(params[0]).toLowerCase();
      const ref = String(params[1]).toLowerCase();
      const found = paymentRows.find((r) => r.status === 'paid' && String(r.bank ?? '').toLowerCase() === bank && String(r.external_ref ?? '').toLowerCase() === ref);
      return { rows: found ? [found] : [] };
    }
    if (sql.startsWith('INSERT INTO payments')) {
      const p = {
        id: `pay-${paymentRows.length + 1}`,
        user_id: params[0],
        plan_id: params[1],
        plan_name: params[2],
        tx_ref: params[3],
        chapa_ref: null,
        provider: 'verify_et',
        bank: params[4],
        external_ref: params[5],
        amount: params[6],
        currency: params[7],
        interval_unit: params[8],
        interval_count: params[9],
        status: 'pending',
        failure_reason: null,
        review_note: null,
      };
      paymentRows.push(p);
      return { rows: [p] };
    }
    if (sql.includes('FROM payments WHERE tx_ref = $1')) {
      const p = paymentRows.find((r) => r.tx_ref === String(params[0]));
      return { rows: p ? [p] : [] };
    }
    if (sql.startsWith('UPDATE payments') && sql.includes("status = 'pending_review'")) {
      const p = paymentRows.find((r) => r.id === String(params[0]));
      if (p) {
        p.status = 'pending_review';
        p.review_note = params[1] ?? p.review_note;
      }
      return { rows: [], rowCount: p ? 1 : 0 };
    }
    if (sql.startsWith('UPDATE payments') && sql.includes("status = 'rejected'")) {
      const p = paymentRows.find((r) => r.id === String(params[0]));
      if (p) {
        p.status = 'rejected';
        p.review_note = params[1];
      }
      return { rows: [], rowCount: p ? 1 : 0 };
    }
    if (sql.includes('FROM payments')) {
      return {
        rows: sql.includes('AS paid_subscribers')
          ? [{ paid_subscribers: 0, paid_transactions: paymentRows.filter((r) => r.status === 'paid').length, pending_reviews: paymentRows.filter((r) => r.status === 'pending_review').length, total_revenue: 0 }]
          : paymentRows,
      };
    }
    return { rows: [], rowCount: 0 };
  };
  const deletedSql: string[] = [];
  (pool as unknown as { connect: () => Promise<{ query: (sql: string, params?: unknown[]) => Promise<{ rows: unknown[] }>; release: () => void }> }).connect = async () => ({
    query: async (sql: string, params: unknown[] = []) => {
      deletedSql.push(sql);
      if (sql.startsWith('INSERT INTO routines')) return { rows: [{ id: ROUTINE_ID }] };
      if (sql.startsWith('INSERT INTO routine_exercises')) throw Object.assign(new Error('fk'), { code: '23503' });
      if (sql.includes('FROM payments WHERE tx_ref = $1')) {
        const p = paymentRows.find((r) => r.tx_ref === String(params[0]));
        return { rows: p ? [p] : [] };
      }
      if (sql.startsWith('UPDATE payments')) {
        const p = paymentRows.find((r) => r.id === String(params[0]));
        if (p) p.status = 'paid';
        return { rows: [] };
      }
      if (sql.includes('SELECT subscription_expires_at FROM users')) {
        return { rows: [{ subscription_expires_at: null }] };
      }
      if (sql.includes('UPDATE users') && sql.includes('onboarded_at = NULL')) {
        return {
          rows: [{
            id: String(params[0]), telegram_id: 42, first_name: 'Anna', username: 'anna', language: 'en',
            unit: 'kg', week_start: 1, is_trainer: false, gym_name: null, location: null,
            onboarded_at: null, discoverable: true, has_photo: false, photo_updated_at: null,
          }],
        };
      }
      return { rows: [] };
    },
    release: () => {},
  });
  t.after(() => {
    (pool as unknown as { query: typeof origQuery }).query = origQuery;
    (pool as unknown as { connect: typeof origConnect }).connect = origConnect;
  });

  const app = buildApp();
  await app.ready();
  t.after(() => app.close());

  const headers = { 'content-type': 'application/json', 'x-dev-user': '42' };

  // Health and auth
  const health = await app.inject({ method: 'GET', url: '/api/health' });
  assert.equal(health.statusCode, 200);
  assert.deepEqual(health.json(), { ok: true });

  const unauth = await app.inject({ method: 'GET', url: '/api/routines' });
  assert.equal(unauth.statusCode, 401);

  const badDev = await app.inject({ method: 'GET', url: '/api/routines', headers: { 'x-dev-user': 'not-a-number' } });
  assert.equal(badDev.statusCode, 401);

  // DELETE routine with Content-Type: application/json and empty body (the exact bug scenario)
  const delRoutine = await app.inject({ method: 'DELETE', url: `/api/routines/${ROUTINE_ID}`, headers });
  assert.equal(delRoutine.statusCode, 204);
  assert.equal(routines.has(ROUTINE_ID), false);

  // Deleting again returns 404 (not 500)
  const delMissing = await app.inject({ method: 'DELETE', url: `/api/routines/${ROUTINE_ID}`, headers });
  assert.equal(delMissing.statusCode, 404);
  assert.deepEqual(delMissing.json(), { error: 'Routine not found' });

  // Invalid UUID returns 400 (not 500)
  const delBadId = await app.inject({ method: 'DELETE', url: '/api/routines/not-a-uuid', headers });
  assert.equal(delBadId.statusCode, 400);

  // Other DELETE routes with Content-Type: application/json and empty body
  assert.equal((await app.inject({ method: 'DELETE', url: `/api/workouts/${WORKOUT_ID}`, headers })).statusCode, 204);
  assert.equal((await app.inject({ method: 'DELETE', url: `/api/photos/${PHOTO_ID}`, headers })).statusCode, 204);
  assert.equal((await app.inject({ method: 'DELETE', url: `/api/coach/links/${LINK_ID}`, headers })).statusCode, 204);
  assert.equal((await app.inject({ method: 'DELETE', url: `/api/coach/invitations/${INVITE_ID}`, headers })).statusCode, 204);
  assert.equal((await app.inject({ method: 'DELETE', url: `/api/coaches/${COACH_ID}/review`, headers })).statusCode, 204);
  assert.equal((await app.inject({ method: 'DELETE', url: '/api/coach/profile/photo', headers })).statusCode, 204);

  // Unknown exercise_id in routine returns 400 (not 500)
  const badEx = await app.inject({
    method: 'POST', url: '/api/routines', headers,
    payload: { name: 'Push', exercises: [{ exercise_id: PHOTO_ID, sets: [] }] },
  });
  assert.equal(badEx.statusCode, 400);
  assert.deepEqual(badEx.json(), { error: 'Unknown exercise' });

  // Invalid JSON still returns 400 rather than 500 Something went wrong
  const badJson = await app.inject({ method: 'POST', url: '/api/routines', headers, payload: '{broken' });
  assert.equal(badJson.statusCode, 400);

  // Unified profile photo works for both members (trainees) and trainers
  const jpegBase64 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]).toString('base64');
  const memberHeaders = { 'content-type': 'application/json', 'x-dev-user': '43' };
  const putMemberPhoto = await app.inject({ method: 'PUT', url: '/api/me/photo', headers: memberHeaders, payload: { image_base64: jpegBase64 } });
  assert.equal(putMemberPhoto.statusCode, 200);
  assert.equal(putMemberPhoto.json().has_photo, true);

  const getUserPhoto = await app.inject({ method: 'GET', url: `/api/users/${COACH_ID}/photo`, headers });
  assert.equal(getUserPhoto.statusCode, 200);
  assert.equal(getUserPhoto.headers['content-type'], 'image/jpeg');

  const putTrainerPhoto = await app.inject({ method: 'PUT', url: '/api/me/photo', headers, payload: { image_base64: jpegBase64 } });
  assert.equal(putTrainerPhoto.statusCode, 200);
  assert.equal((await app.inject({ method: 'GET', url: `/api/coaches/${USER_ID}/photo`, headers: memberHeaders })).statusCode, 200);
  assert.equal((await app.inject({ method: 'GET', url: `/api/users/${USER_ID}/photo`, headers: memberHeaders })).statusCode, 200);

  assert.equal((await app.inject({ method: 'DELETE', url: '/api/me/photo', headers: memberHeaders })).statusCode, 204);
  assert.equal((await app.inject({ method: 'GET', url: `/api/users/${COACH_ID}/photo`, headers })).statusCode, 404);

  // Account reset clears user data in a transaction and returns reset user
  deletedSql.length = 0;
  const resetRes = await app.inject({ method: 'POST', url: '/api/me/reset', headers, payload: {} });
  assert.equal(resetRes.statusCode, 200);

  // Onboarding succeeds without requiring gym_name or location
  const onboardRes = await app.inject({
    method: 'POST', url: '/api/onboarding', headers: memberHeaders, payload: { is_trainer: false, unit: 'lb' },
  });
  assert.equal(onboardRes.statusCode, 200);
  assert.equal(onboardRes.json().unit, 'lb');
  assert.equal(onboardRes.json().gym_name, null);
  assert.equal(resetRes.json().onboarded_at, null);
  assert.equal(resetRes.json().is_trainer, false);
  assert.equal(resetRes.json().has_photo, false);
  assert.ok(deletedSql.some((s) => s.includes('DELETE FROM workouts')));
  assert.ok(deletedSql.some((s) => s.includes('DELETE FROM routines')));
  assert.ok(deletedSql.some((s) => s.includes('DELETE FROM progress_photos')));
  assert.ok(deletedSql.some((s) => s.includes('DELETE FROM coach_links')));
  assert.ok(deletedSql.some((s) => s.includes('COMMIT')));

  // Import and export routes are removed
  const imp = await app.inject({ method: 'POST', url: '/api/import', headers, payload: '{}' });
  assert.equal(imp.statusCode, 404);
  const exp = await app.inject({ method: 'GET', url: '/api/export', headers });
  assert.equal(exp.statusCode, 404);

  // Muscle analytics and body weight goal endpoints
  const musclesRes = await app.inject({ method: 'GET', url: '/api/muscles?range=week', headers });
  assert.equal(musclesRes.statusCode, 200);
  const musclesJson = musclesRes.json();
  assert.equal(musclesJson.muscles.length, 18);
  assert.equal(musclesJson.gender, 'female');
  assert.equal(musclesJson.muscles.find((m: { id: string }) => m.id === 'chest').sets, 1);
  assert.equal(musclesJson.muscles.find((m: { id: string }) => m.id === 'triceps').sets, 0.5);

  assert.equal((await app.inject({ method: 'GET', url: '/api/muscles?range=bad', headers })).statusCode, 400);

  const putGoal = await app.inject({ method: 'PUT', url: '/api/body/goal', headers, payload: { target_weight_kg: 72.54 } });
  assert.equal(putGoal.statusCode, 200);
  assert.deepEqual(putGoal.json(), { target_weight_kg: 72.5 });
  const getGoal = await app.inject({ method: 'GET', url: '/api/body/goal', headers });
  assert.equal(getGoal.statusCode, 200);
  assert.deepEqual(getGoal.json(), { target_weight_kg: 72.5 });

  const patchWeekStart = await app.inject({ method: 'PATCH', url: '/api/me', headers, payload: { week_start: 0 } });
  assert.equal(patchWeekStart.statusCode, 200);
  assert.equal(patchWeekStart.json().week_start, 0);

  // Custom exercise with YouTube link (for both clients and trainers)
  const badYt = await app.inject({
    method: 'POST', url: '/api/exercises', headers: memberHeaders,
    payload: { name: 'Bad Link', youtube_url: 'https://example.com/video.mp4' },
  });
  assert.equal(badYt.statusCode, 400);

  const createEx = await app.inject({
    method: 'POST', url: '/api/exercises', headers: memberHeaders,
    payload: {
      name: 'Cable Chest Fly',
      category: 'Chest',
      primary_muscles: ['chest'],
      equipment: 'cable',
      kind: 'weights',
      youtube_url: 'https://youtu.be/dQw4w9WgXcQ?t=12',
    },
  });
  assert.equal(createEx.statusCode, 201);
  assert.equal(createEx.json().media_url, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.equal(createEx.json().has_media, true);

  const getEx = await app.inject({ method: 'GET', url: `/api/exercises/${ROUTINE_ID}`, headers: memberHeaders });
  assert.equal(getEx.statusCode, 200);
  assert.equal(getEx.json().media_kind, 'youtube');
  assert.equal(getEx.json().media_url, 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0&playsinline=1');

  // Trainer <-> trainee Telegram chat metadata
  const clientsRes = await app.inject({ method: 'GET', url: '/api/coach/clients', headers });
  assert.equal(clientsRes.statusCode, 200);
  assert.equal(clientsRes.json()[0].username, 'mila_fit');
  assert.equal(clientsRes.json()[0].telegram_id, '777');

  const trainersRes = await app.inject({ method: 'GET', url: '/api/coach/trainers', headers: memberHeaders });
  assert.equal(trainersRes.statusCode, 200);
  assert.equal(trainersRes.json()[0].username, 'anna_coach');
  assert.equal(trainersRes.json()[0].telegram_id, '42');

  const linkedCoachRes = await app.inject({ method: 'GET', url: `/api/coaches/${USER_ID}`, headers: memberHeaders });
  assert.equal(linkedCoachRes.statusCode, 200);
  assert.equal(linkedCoachRes.json().coach.username, 'anna_coach');
  assert.equal(linkedCoachRes.json().coach.telegram_id, '42');

  const unlinkedCoachRes = await app.inject({ method: 'GET', url: `/api/coaches/${USER_ID}`, headers });
  assert.equal(unlinkedCoachRes.statusCode, 200);
  assert.equal(unlinkedCoachRes.json().coach.username, null);
  assert.equal(unlinkedCoachRes.json().coach.telegram_id, null);

  // Onboarding defaults new users to trainee (is_trainer: false) even when omitted.
  const defaultOnboarding = await app.inject({ method: 'POST', url: '/api/onboarding', headers: memberHeaders, payload: { unit: 'kg' } });
  assert.equal(defaultOnboarding.statusCode, 200);

  // Trainee (and trainer seeking a coach) searches trainers and sends/manages coaching requests.
  const searchCoaches = await app.inject({ method: 'GET', url: '/api/coaches/search?q=Anna&specialization=strength', headers: memberHeaders });
  assert.equal(searchCoaches.statusCode, 200);
  assert.equal(searchCoaches.json()[0].user_id, USER_ID);

  const sendReq = await app.inject({ method: 'POST', url: '/api/coach-requests', headers: memberHeaders, payload: { coach_id: USER_ID } });
  assert.equal(sendReq.statusCode, 201);
  assert.equal(sendReq.json().status, 'requested');

  const outReqs = await app.inject({ method: 'GET', url: '/api/coach-requests', headers: memberHeaders });
  assert.equal(outReqs.statusCode, 200);
  assert.equal(outReqs.json()[0].coach_id, USER_ID);

  const inReqs = await app.inject({ method: 'GET', url: '/api/coach/requests', headers });
  assert.equal(inReqs.statusCode, 200);
  assert.equal(inReqs.json()[0].trainee_id, COACH_ID);

  const acceptReq = await app.inject({ method: 'POST', url: `/api/coach/requests/${ROUTINE_ID}/accept`, headers, payload: {} });
  assert.equal(acceptReq.statusCode, 200);
  assert.deepEqual(acceptReq.json(), { ok: true });

  const forbiddenCoachReqs = await app.inject({ method: 'GET', url: '/api/coach/requests', headers: memberHeaders });
  assert.equal(forbiddenCoachReqs.statusCode, 403);

  // Optional 4-digit app lock PIN: set, verify, change, remove, and cooldown on wrong guesses.
  const badPin = await app.inject({ method: 'PUT', url: '/api/me/pin', headers: memberHeaders, payload: { pin: '12ab' } });
  assert.equal(badPin.statusCode, 400);

  const setPin = await app.inject({ method: 'PUT', url: '/api/me/pin', headers: memberHeaders, payload: { pin: '1234' } });
  assert.equal(setPin.statusCode, 200);
  assert.deepEqual(setPin.json(), { ok: true, has_pin: true });

  const meWithPin = await app.inject({ method: 'GET', url: '/api/me', headers: memberHeaders });
  assert.equal(meWithPin.statusCode, 200);
  assert.equal(meWithPin.json().user.has_pin, true);

  const verifyOk = await app.inject({ method: 'POST', url: '/api/me/pin/verify', headers: memberHeaders, payload: { pin: '1234' } });
  assert.equal(verifyOk.statusCode, 200);

  const verifyWrong = await app.inject({ method: 'POST', url: '/api/me/pin/verify', headers: memberHeaders, payload: { pin: '0000' } });
  assert.equal(verifyWrong.statusCode, 401);

  const changeWrongCurrent = await app.inject({
    method: 'PUT', url: '/api/me/pin', headers: memberHeaders, payload: { current_pin: '0000', pin: '4321' },
  });
  assert.equal(changeWrongCurrent.statusCode, 401);

  const changeOk = await app.inject({
    method: 'PUT', url: '/api/me/pin', headers: memberHeaders, payload: { current_pin: '1234', pin: '4321' },
  });
  assert.equal(changeOk.statusCode, 200);

  const removeWrong = await app.inject({
    method: 'POST', url: '/api/me/pin/remove', headers: memberHeaders, payload: { current_pin: '1234' },
  });
  assert.equal(removeWrong.statusCode, 401);

  const removeOk = await app.inject({
    method: 'POST', url: '/api/me/pin/remove', headers: memberHeaders, payload: { current_pin: '4321' },
  });
  assert.equal(removeOk.statusCode, 200);
  assert.deepEqual(removeOk.json(), { ok: true, has_pin: false });

  // Verify brute-force lockout after 5 wrong PIN guesses on trainer account.
  await app.inject({ method: 'PUT', url: '/api/me/pin', headers, payload: { pin: '7788' } });
  for (let i = 0; i < 4; i++) {
    const r = await app.inject({ method: 'POST', url: '/api/me/pin/verify', headers, payload: { pin: '0000' } });
    assert.equal(r.statusCode, 401);
  }
  const lockedRes = await app.inject({ method: 'POST', url: '/api/me/pin/verify', headers, payload: { pin: '0000' } });
  assert.equal(lockedRes.statusCode, 429);

  // Admin Console API: bootstrap Owner, login, RBAC for Support & Developer, and PIN recovery action
  const st0 = await app.inject({ method: 'GET', url: '/api/admin/status' });
  assert.equal(st0.statusCode, 200);
  assert.equal(st0.json().initialized, false);

  const badBoot = await app.inject({
    method: 'POST', url: '/api/admin/bootstrap', headers: { 'content-type': 'application/json' },
    payload: { name: 'Owner', email: 'owner@liftlink.local', password: 'password123', setup_key: 'wrong-token' },
  });
  assert.equal(badBoot.statusCode, 401);

  const goodBoot = await app.inject({
    method: 'POST', url: '/api/admin/bootstrap', headers: { 'content-type': 'application/json' },
    payload: { name: 'Owner', email: 'owner@liftlink.local', password: 'password123', setup_key: TOKEN },
  });
  assert.equal(goodBoot.statusCode, 201);
  const ownerToken = goodBoot.json().token as string;
  assert.equal(goodBoot.json().admin.role, 'owner');

  const secondBoot = await app.inject({
    method: 'POST', url: '/api/admin/bootstrap', headers: { 'content-type': 'application/json' },
    payload: { name: 'Owner2', email: 'owner2@liftlink.local', password: 'password123', setup_key: TOKEN },
  });
  assert.equal(secondBoot.statusCode, 409);

  const supportCreate = await app.inject({
    method: 'POST', url: '/api/admin/team',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${ownerToken}` },
    payload: { name: 'Sara Support', email: 'support@liftlink.local', role: 'support', password: 'password123' },
  });
  assert.equal(supportCreate.statusCode, 201);

  const supportLogin = await app.inject({
    method: 'POST', url: '/api/admin/login', headers: { 'content-type': 'application/json' },
    payload: { email: 'support@liftlink.local', password: 'password123' },
  });
  assert.equal(supportLogin.statusCode, 200);
  const supportToken = supportLogin.json().token as string;

  // Support cannot access Team or System Telemetry, but CAN unlock PIN cooldowns and view Audit logs
  const forbiddenTeam = await app.inject({
    method: 'GET', url: '/api/admin/team', headers: { authorization: `Bearer ${supportToken}` },
  });
  assert.equal(forbiddenTeam.statusCode, 403);

  const forbiddenSys = await app.inject({
    method: 'GET', url: '/api/admin/system', headers: { authorization: `Bearer ${supportToken}` },
  });
  assert.equal(forbiddenSys.statusCode, 403);

  const unlockPin = await app.inject({
    method: 'POST', url: `/api/admin/users/${USER_ID}/support`,
    headers: { 'content-type': 'application/json', authorization: `Bearer ${supportToken}` },
    payload: { action: 'unlock_pin', note: 'Verified user on Telegram' },
  });
  assert.equal(unlockPin.statusCode, 200);

  const auditRes = await app.inject({
    method: 'GET', url: '/api/admin/audit', headers: { authorization: `Bearer ${supportToken}` },
  });
  assert.equal(auditRes.statusCode, 200);

  // Admin configures Verify.et + Chapa toggles & keys + subscription plans; expired 2-week trial user is gated (402) except billing
  const saveCfg = await app.inject({
    method: 'PUT', url: '/api/admin/billing/settings',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${ownerToken}` },
    payload: {
      trial_days: 14,
      enforced: true,
      verify_et_enabled: true,
      verify_et_api_key: 'VERIFY_BANK_ET_demo_key_9988',
      verify_et_accounts: [
        { bank: 'telebirr', enabled: true, account_number: '0911223344', account_name: 'Abebe T. Wallet' },
        { bank: 'cbe', enabled: true, account_number: '1000123456789', account_name: 'Abebe Bekele Kebede' },
        { bank: 'boa', enabled: false, account_number: '', account_name: '' },
      ],
      chapa_enabled: true,
      chapa_mode: 'test',
      chapa_public_key: 'CHAPUBK_TEST-demo123456',
      chapa_secret_key: 'CHASECK_TEST-secret987654',
      chapa_encryption_key: '123456789012345678901234',
    },
  });
  assert.equal(saveCfg.statusCode, 200);
  assert.equal(saveCfg.json().verify_et_enabled, true);
  assert.equal(saveCfg.json().verify_et_ready, true);
  assert.equal(saveCfg.json().chapa_enabled, true);
  assert.equal(saveCfg.json().chapa_ready, true);
  assert.equal(saveCfg.json().has_secret_key, true);
  assert.equal(saveCfg.json().secret_key_masked.includes('secret987654'), false);
  assert.equal(saveCfg.json().verify_et_api_key_masked.includes('demo_key_9988'), false);

  const createPlan = await app.inject({
    method: 'POST', url: '/api/admin/billing/plans',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${ownerToken}` },
    payload: {
      name: 'Annual Pro', price: 2499, currency: 'ETB', interval_unit: 'year', interval_count: 1, badge: 'Best value',
    },
  });
  assert.equal(createPlan.statusCode, 201);

  const expiredHeaders = { 'content-type': 'application/json', 'x-dev-user': '44' };
  const meExpired = await app.inject({ method: 'GET', url: '/api/me', headers: expiredHeaders });
  assert.equal(meExpired.statusCode, 200);
  assert.equal(meExpired.json().subscription.status, 'expired');
  assert.equal(meExpired.json().subscription.access_allowed, false);

  const blockedWorkouts = await app.inject({ method: 'GET', url: '/api/workouts', headers: expiredHeaders });
  assert.equal(blockedWorkouts.statusCode, 402);

  const plansForExpired = await app.inject({ method: 'GET', url: '/api/billing/plans', headers: expiredHeaders });
  assert.equal(plansForExpired.statusCode, 200);
  assert.equal(plansForExpired.json().providers.verify_et.enabled, true);
  assert.equal(plansForExpired.json().providers.verify_et.ready, true);
  assert.deepEqual(
    plansForExpired.json().providers.verify_et.banks.map((b: { id: string; account_name: string }) => ({ id: b.id, account_name: b.account_name })),
    [
      { id: 'telebirr', account_name: 'Abebe T. Wallet' },
      { id: 'cbe', account_name: 'Abebe Bekele Kebede' },
    ],
  );
  const disabledBankAttempt = await app.inject({
    method: 'POST', url: '/api/billing/verify-et', headers: expiredHeaders,
    payload: { plan_id: ROUTINE_ID, bank: 'boa', reference: 'FT99887766' },
  });
  assert.equal(disabledBankAttempt.statusCode, 400);
  assert.equal(plansForExpired.json().providers.chapa.enabled, true);
  assert.equal(plansForExpired.json().chapa_ready, true);
  assert.equal(plansForExpired.json().plans.length, 1);

  // Admin disables Chapa, leaving only Verify.et active
  const disableChapa = await app.inject({
    method: 'PUT', url: '/api/admin/billing/settings',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${ownerToken}` },
    payload: { chapa_enabled: false },
  });
  assert.equal(disableChapa.statusCode, 200);
  assert.equal(disableChapa.json().chapa_enabled, false);
  const chapaDisabledCheckout = await app.inject({
    method: 'POST', url: '/api/billing/checkout', headers: expiredHeaders,
    payload: { plan_id: ROUTINE_ID, email: 'test@example.com' },
  });
  assert.equal(chapaDisabledCheckout.statusCode, 400);

  const badWebhook = await app.inject({
    method: 'POST', url: '/api/webhooks/chapa',
    headers: { 'content-type': 'application/json', 'chapa-signature': 'deadbeef' },
    payload: { tx_ref: 'll-123' },
  });
  assert.equal(badWebhook.statusCode, 401);

  const badVetWebhook = await app.inject({
    method: 'POST', url: '/api/webhooks/verify-et',
    headers: { 'content-type': 'application/json', 'x-webhook-timestamp': String(Math.floor(Date.now() / 1000)), 'x-webhook-signature': 'sha256=deadbeef' },
    payload: { verificationId: 'v-1' },
  });
  assert.equal(badVetWebhook.statusCode, 401);

  // Manual verification flow when Verify.et fails: customer requests review -> Admin approves or rejects
  const reqReview = await app.inject({
    method: 'POST', url: '/api/billing/payments/vet-manual-001/manual-review',
    headers: expiredHeaders, payload: { note: 'Sent from Telebirr 0911...' },
  });
  assert.equal(reqReview.statusCode, 200);
  assert.equal(reqReview.json().status, 'pending_review');

  const rejectRes = await app.inject({
    method: 'POST', url: '/api/admin/billing/payments/vet-manual-001/review',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${ownerToken}` },
    payload: { decision: 'reject', note: 'Reference not matched' },
  });
  assert.equal(rejectRes.statusCode, 200);
  assert.equal(rejectRes.json().status, 'rejected');

  const approveRes = await app.inject({
    method: 'POST', url: '/api/admin/billing/payments/vet-manual-002/review',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${ownerToken}` },
    payload: { decision: 'approve', note: 'Verified in CBE statement' },
  });
  assert.equal(approveRes.statusCode, 200);
  assert.equal(approveRes.json().status, 'paid');

  const doubleApprove = await app.inject({
    method: 'POST', url: '/api/admin/billing/payments/vet-manual-002/review',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${ownerToken}` },
    payload: { decision: 'approve' },
  });
  assert.equal(doubleApprove.statusCode, 409);

  // When Verify.et cannot verify automatically, payment automatically enters pending_review and notifies admin
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async () => ({
    ok: false,
    status: 404,
    json: async () => ({ success: false, error: 'Transaction not found' }),
  })) as unknown as typeof fetch;
  try {
    const autoReview = await app.inject({
      method: 'POST', url: '/api/billing/verify-et',
      headers: expiredHeaders,
      payload: { plan_id: ROUTINE_ID, bank: 'telebirr', reference: 'CE25MISSING1' },
    });
    assert.equal(autoReview.statusCode, 200);
    assert.equal(autoReview.json().paid, false);
    assert.equal(autoReview.json().sent_for_review, true);
    assert.equal(autoReview.json().status, 'pending_review');
  } finally {
    globalThis.fetch = origFetch;
  }

  // Admin Contact Us handle + Customer Feedback inbox + unread/review notifications
  const setSupportContact = await app.inject({
    method: 'PUT', url: '/api/admin/support-contact',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${ownerToken}` },
    payload: { support_telegram_username: '@LiftLinkSupport' },
  });
  assert.equal(setSupportContact.statusCode, 200);
  assert.equal(setSupportContact.json().support_telegram_username, 'LiftLinkSupport');

  const meWithSupport = await app.inject({ method: 'GET', url: '/api/me', headers });
  assert.equal(meWithSupport.statusCode, 200);
  assert.equal(meWithSupport.json().support_telegram_username, 'LiftLinkSupport');

  const plansWithSupport = await app.inject({ method: 'GET', url: '/api/billing/plans', headers: expiredHeaders });
  assert.equal(plansWithSupport.json().support_telegram_username, 'LiftLinkSupport');

  const submitFb = await app.inject({
    method: 'POST', url: '/api/feedback',
    headers,
    payload: { category: 'bug', message: 'Rest timer notification could be louder.' },
  });
  assert.equal(submitFb.statusCode, 201);
  assert.equal(submitFb.json().status, 'new');

  const notifBefore = await app.inject({
    method: 'GET', url: '/api/admin/notifications',
    headers: { authorization: `Bearer ${ownerToken}` },
  });
  assert.equal(notifBefore.statusCode, 200);
  assert.ok(notifBefore.json().pending_reviews >= 1);
  assert.equal(notifBefore.json().unread_feedback, 1);

  const inboxRes = await app.inject({
    method: 'GET', url: '/api/admin/feedback?status=new',
    headers: { authorization: `Bearer ${ownerToken}` },
  });
  assert.equal(inboxRes.statusCode, 200);
  assert.equal(inboxRes.json().support_telegram_username, 'LiftLinkSupport');
  assert.equal(inboxRes.json().items.length, 1);

  const markRead = await app.inject({
    method: 'PATCH', url: `/api/admin/feedback/${submitFb.json().id}`,
    headers: { 'content-type': 'application/json', authorization: `Bearer ${ownerToken}` },
    payload: { status: 'read' },
  });
  assert.equal(markRead.statusCode, 200);
  assert.equal(markRead.json().status, 'read');

  const notifAfter = await app.inject({
    method: 'GET', url: '/api/admin/notifications',
    headers: { authorization: `Bearer ${ownerToken}` },
  });
  assert.equal(notifAfter.json().unread_feedback, 0);
});

import { computeWeekStreaks, MUSCLE_GROUPS, resolveMuscles, summarizeMuscles } from './analytics.ts';

test('analytics: all 18 muscle groups resolve cleanly and summarize balance, fatigue and strength', () => {
  assert.equal(MUSCLE_GROUPS.length, 18);
  const mapped = resolveMuscles(['pectorals', 'trapezius'], ['pectorals', 'triceps', 'serratus anterior'], 'Chest');
  assert.deepEqual(mapped.primary, ['chest', 'traps']);
  assert.deepEqual(mapped.secondary, ['triceps', 'serratus']);

  const now = new Date('2026-12-07T12:00:00Z');
  const rows = [
    {
      started_at: '2026-12-06T12:00:00Z',
      exercise_id: 'bench',
      exercise_name: 'Bench Press',
      kind: 'weights' as const,
      category: 'Chest',
      primary_muscles: ['chest'],
      secondary_muscles: ['triceps', 'shoulders'],
      weight: 100,
      reps: 5,
      seconds: null,
    },
    {
      started_at: '2026-10-15T12:00:00Z',
      exercise_id: 'squat',
      exercise_name: 'Back Squat',
      kind: 'weights' as const,
      category: 'Legs',
      primary_muscles: ['quads'],
      secondary_muscles: ['glutes'],
      weight: 140,
      reps: 5,
      seconds: null,
    },
  ];

  const week = summarizeMuscles(rows, 'week', now);
  assert.equal(week.muscles.length, 18);
  assert.equal(week.muscles.find((m) => m.id === 'chest')!.sets, 1);
  assert.equal(week.muscles.find((m) => m.id === 'triceps')!.sets, 0.5);
  assert.equal(week.muscles.find((m) => m.id === 'quads')!.sets, 0);
  assert.ok(week.muscles.find((m) => m.id === 'chest')!.fatigue > 0);
  assert.equal(week.muscles.find((m) => m.id === 'chest')!.strength_e1rm, 116.67);

  const ninety = summarizeMuscles(rows, '90d', now);
  assert.equal(ninety.muscles.find((m) => m.id === 'quads')!.sets, 1);
  assert.equal(ninety.muscles.find((m) => m.id === 'glutes')!.sets, 0.5);
  assert.equal(ninety.upper_sets, 2);
  assert.equal(ninety.lower_sets, 1.5);
});

test('analytics: week streaks count consecutive Monday-start weeks and stay alive until first session', () => {
  const now = new Date('2026-12-07T10:00:00Z'); // Monday
  assert.deepEqual(computeWeekStreaks([], now), { current: 0, best: 0 });
  const streaks = computeWeekStreaks([
    '2026-10-14T10:00:00Z', // older 1-week run
    '2026-11-18T10:00:00Z', // 3 weeks ago
    '2026-11-25T10:00:00Z', // 2 weeks ago
    '2026-12-02T10:00:00Z', // last week (still alive on Monday!)
  ], now);
  assert.deepEqual(streaks, { current: 3, best: 3 });

  const broken = computeWeekStreaks(['2026-11-18T10:00:00Z'], now);
  assert.deepEqual(broken, { current: 0, best: 1 });
});

import { formatWeight, resolveDiagramVariant } from '../../web/src/home.ts';

test('muscle diagram variant resolves from Settings override and client gender with male default', () => {
  assert.equal(resolveDiagramVariant('auto', 'female'), 'female');
  assert.equal(resolveDiagramVariant('auto', 'male'), 'male');
  assert.equal(resolveDiagramVariant('auto', 'other'), 'male');
  assert.equal(resolveDiagramVariant('auto', null), 'male');
  assert.equal(resolveDiagramVariant('male', 'female'), 'male');
  assert.equal(resolveDiagramVariant('female', 'male'), 'female');
  assert.equal(resolveDiagramVariant('female', null), 'female');
});

test('weekDays supports Sunday start and formatWeight respects decimal precision', () => {
  const wed = new Date(2026, 11, 9, 12, 0); // Wednesday 9 Dec 2026
  const sunWeek = weekDays(wed, [new Date(2026, 11, 6, 9, 0).toISOString()], 'en', 0);
  assert.deepEqual(sunWeek.map((d) => d.key), ['2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12']);
  assert.equal(sunWeek[0].done, true);
  assert.equal(sunWeek[3].today, true);

  assert.equal(formatWeight(62.55, 0), '63');
  assert.equal(formatWeight(62.55, 1), '62.6');
  assert.equal(formatWeight(62.55, 2), '62.55');
  assert.equal(formatWeight(60, 2), '60');
});

import { parseYouTubeId } from './exercise-import.ts';

test('YouTube URL parser accepts watch, short, shorts and embed URLs and rejects other hosts', () => {
  assert.equal(parseYouTubeId('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10'), 'dQw4w9WgXcQ');
  assert.equal(parseYouTubeId('https://youtu.be/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(parseYouTubeId('https://youtube.com/shorts/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(parseYouTubeId('https://m.youtube.com/embed/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(mediaKind('https://youtu.be/dQw4w9WgXcQ'), 'youtube');
  assert.equal(mediaUrl(undefined, 'https://youtu.be/dQw4w9WgXcQ'), 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0&playsinline=1');
  assert.equal(parseYouTubeId('https://vimeo.com/123456'), null);
  assert.equal(parseYouTubeId('not a url'), null);
});

import { hashPin, verifyPin } from './pin.ts';

test('scrypt PIN hashing verifies matching 4-digit PINs and rejects mismatches or malformed hashes', () => {
  const h1 = hashPin('2468');
  const h2 = hashPin('2468');
  assert.notEqual(h1, h2);
  assert.equal(verifyPin('2468', h1), true);
  assert.equal(verifyPin('2468', h2), true);
  assert.equal(verifyPin('1357', h1), false);
  assert.equal(verifyPin('246', h1), false);
  assert.equal(verifyPin('2468', 'malformed'), false);
});

import { nextExerciseAfterCheck, summarizeSessionMuscles } from '../../web/src/workoutFlow.ts';

test('workout flow scenarios: auto-advance, shuffle by sets, rotate by sets, and manual navigation', () => {
  const mk = (doneFlags: boolean[]) => ({ sets: doneFlags.map((done) => ({ done })) });

  // Scenario 1 (auto_advance): stays until all sets of current exercise are done, then moves to next unfinished.
  assert.deepEqual(nextExerciseAfterCheck([mk([true, false]), mk([false, false]), mk([false])], 0, 'auto_advance'), {
    nextIndex: 0, completedExercise: false, completedWorkout: false,
  });
  assert.deepEqual(nextExerciseAfterCheck([mk([true, true]), mk([true, true]), mk([false])], 0, 'auto_advance'), {
    nextIndex: 2, completedExercise: true, completedWorkout: false,
  });

  // Scenario 2 (shuffle_sets): picks another unfinished exercise after any set, even when current exercise has remaining sets.
  assert.deepEqual(nextExerciseAfterCheck([mk([true, false]), mk([true, true]), mk([false, false])], 0, 'shuffle_sets', () => 0.9), {
    nextIndex: 2, completedExercise: false, completedWorkout: false,
  });

  // Circuit (cycle_sets): rotates in order skipping already-finished exercises.
  assert.deepEqual(nextExerciseAfterCheck([mk([true, false]), mk([true, true]), mk([false, false])], 0, 'cycle_sets'), {
    nextIndex: 2, completedExercise: false, completedWorkout: false,
  });

  // Manual and list keep focus on current exercise.
  assert.deepEqual(nextExerciseAfterCheck([mk([true, true]), mk([false, false])], 0, 'manual'), {
    nextIndex: 0, completedExercise: true, completedWorkout: false,
  });

  // When every set in the workout is finished, report completedWorkout cleanly without jumping away.
  assert.deepEqual(nextExerciseAfterCheck([mk([true]), mk([true])], 1, 'auto_advance'), {
    nextIndex: 1, completedExercise: true, completedWorkout: true,
  });
});

test('summarizeSessionMuscles highlights primary (1x) and secondary (0.5x) muscles across all 18 groups', () => {
  const stats = summarizeSessionMuscles([
    { name: 'Bench Press', sets: 3, volume: 1800, category: 'Chest', primary_muscles: ['pectorals'], secondary_muscles: ['triceps', 'shoulders'] },
    { name: 'Cable Fly', sets: 2, volume: 400, category: 'Chest', primary_muscles: [], secondary_muscles: [] },
  ]);
  assert.equal(stats.length, 18);
  assert.equal(stats.find((m) => m.id === 'chest')!.sets, 5);
  assert.equal(stats.find((m) => m.id === 'triceps')!.sets, 1.5);
  assert.equal(stats.find((m) => m.id === 'shoulders')!.sets, 1.5);
  assert.equal(stats.find((m) => m.id === 'quads')!.sets, 0);
});

import {
  deriveSigningSecret, hashPassword, hasPermission, signAdminToken, verifyAdminToken, verifyPassword, verifySetupSecret,
} from './admin.ts';

test('admin security: password hashing, signed tokens, setup key check and role RBAC matrix', () => {
  const hash = hashPassword('Str0ngPass!');
  assert.equal(verifyPassword('Str0ngPass!', hash), true);
  assert.equal(verifyPassword('WrongPass!', hash), false);
  assert.equal(verifyPassword('Str0ngPass!', 'invalid'), false);

  const secret = deriveSigningSecret('', 'bot-token', 'postgres://localhost/db');
  const token = signAdminToken({ sub: '111', email: 'dev@liftlink.local', role: 'developer' }, secret, 600);
  const ok = verifyAdminToken(token, secret, Math.floor(Date.now() / 1000));
  assert.equal(ok?.role, 'developer');
  assert.equal(verifyAdminToken(token + 'x', secret), null);
  assert.equal(verifyAdminToken(token, secret, Math.floor(Date.now() / 1000) + 700), null);

  assert.equal(verifySetupSecret('secret-123', 'secret-123'), true);
  assert.equal(verifySetupSecret('secret-124', 'secret-123'), false);

  assert.equal(hasPermission('owner', 'manage_team'), true);
  assert.equal(hasPermission('sysadmin', 'suspend_users'), true);
  assert.equal(hasPermission('support', 'support_actions'), true);
  assert.equal(hasPermission('support', 'view_telemetry'), false);
  assert.equal(hasPermission('developer', 'view_telemetry'), true);
  assert.equal(hasPermission('developer', 'suspend_users'), false);
});

import { computeExtendedExpiry, evaluateSubscriptionAccess } from './subscription.ts';
import { decryptSecret, encryptChapaDirectPayload, encryptSecret, maskApiKey, verifyChapaWebhookSignature } from './chapa.ts';

test('subscription: 2-week trial, expiry gating, and calendar extensions', () => {
  const now = new Date('2026-12-15T12:00:00Z');
  const trialing = evaluateSubscriptionAccess(
    { onboarded_at: '2026-12-05T12:00:00Z', trial_started_at: '2026-12-05T12:00:00Z' },
    { trial_days: 14, enforced: true },
    now,
  );
  assert.equal(trialing.status, 'trialing');
  assert.equal(trialing.access_allowed, true);
  assert.equal(trialing.days_left, 4);

  const expired = evaluateSubscriptionAccess(
    { onboarded_at: '2026-11-30T12:00:00Z', trial_started_at: '2026-11-30T12:00:00Z' },
    { trial_days: 14, enforced: true },
    now,
  );
  assert.equal(expired.status, 'expired');
  assert.equal(expired.access_allowed, false);

  const active = evaluateSubscriptionAccess(
    { onboarded_at: '2026-11-01T12:00:00Z', trial_started_at: '2026-11-01T12:00:00Z', subscription_expires_at: '2027-01-15T12:00:00Z', subscription_plan_name: 'Annual Pro' },
    { trial_days: 14, enforced: true },
    now,
  );
  assert.equal(active.status, 'active');
  assert.equal(active.access_allowed, true);
  assert.equal(active.plan_name, 'Annual Pro');

  const plusMonth = computeExtendedExpiry(null, 'month', 1, now);
  assert.equal(plusMonth.toISOString(), '2027-01-15T12:00:00.000Z');
  const stackedYear = computeExtendedExpiry(plusMonth, 'year', 1, now);
  assert.equal(stackedYear.toISOString(), '2028-01-15T12:00:00.000Z');
});

test('chapa helpers: AES-GCM key encryption, webhook signature verification, and 3DES payload encryption', () => {
  const seed = Buffer.from('test-seed-key-32bytes-minimum-len');
  const cipher = encryptSecret('CHASECK_TEST-abcdef1234', seed);
  assert.notEqual(cipher, 'CHASECK_TEST-abcdef1234');
  assert.equal(decryptSecret(cipher, seed), 'CHASECK_TEST-abcdef1234');
  assert.match(maskApiKey('CHASECK_TEST-abcdef1234'), /••••1234$/);

  const payload = JSON.stringify({ tx_ref: 'll-1', status: 'success' });
  const sig = createHmac('sha256', 'hook-secret').update(payload).digest('hex');
  assert.equal(verifyChapaWebhookSignature(payload, sig, 'hook-secret'), true);
  assert.equal(verifyChapaWebhookSignature(payload, sig, 'wrong-secret'), false);

  const encrypted3des = encryptChapaDirectPayload({ amount: 100 }, '123456789012345678901234');
  assert.ok(encrypted3des.length > 0);
});

import {
  activeVerifyEtOptions,
  buildVerifyEtPayload,
  normalizeVerifyEtResponse,
  resolveVerifyEtAccounts,
  verifyVerifyEtWebhookSignature,
} from './verify-et.ts';

test('verify.et helpers: Telebirr/CBE payload mapping, per-bank accounts, HMAC webhook verification and response normalization', () => {
  const configured = resolveVerifyEtAccounts([
    { bank: 'telebirr', enabled: true, account_number: '0911223344', account_name: 'Abebe T.' },
    { bank: 'cbe', enabled: true, account_number: '1000123456789', account_name: 'Abebe Kebede' },
    { bank: 'awash', enabled: false, account_number: '0130000', account_name: 'Unused' },
  ]);
  const activeOpts = activeVerifyEtOptions(configured);
  assert.deepEqual(activeOpts.map((o) => [o.id, o.account_name, o.account_number]), [
    ['telebirr', 'Abebe T.', '0911223344'],
    ['cbe', 'Abebe Kebede', '1000123456789'],
  ]);
  const legacyOpts = activeVerifyEtOptions(resolveVerifyEtAccounts([], {
    telebirr: '0911000111', cbe: '1000999888777', accountName: 'Legacy Owner',
  }));
  assert.deepEqual(legacyOpts.map((o) => [o.id, o.account_name]), [
    ['telebirr', 'Legacy Owner'],
    ['cbe', 'Legacy Owner'],
  ]);
  assert.deepEqual(buildVerifyEtPayload({ bank: 'telebirr', reference: ' CE2513001 ' }), {
    bank: 'telebirr', transactionNumber: 'CE2513001',
  });
  assert.deepEqual(buildVerifyEtPayload({ bank: 'cbe', reference: 'FT26123', cbeAccount: '1000123456789' }), {
    bank: 'cbe', reference: 'FT26123', accountNumber: '1000123456789',
  });
  assert.deepEqual(buildVerifyEtPayload({ bank: 'cbe', reference: 'FT26123', cbeAccount: '12345678' }), {
    bank: 'cbe', reference: 'FT26123', accountSuffix: '12345678',
  });

  const nowSec = Math.floor(Date.now() / 1000);
  const raw = JSON.stringify({ verified: true, amount: 299 });
  const digest = createHmac('sha256', 'whsec_test_123').update(`${nowSec}.${raw}`).digest('hex');
  assert.equal(verifyVerifyEtWebhookSignature(raw, String(nowSec), `sha256=${digest}`, 'whsec_test_123', nowSec * 1000), true);
  assert.equal(verifyVerifyEtWebhookSignature(raw, String(nowSec - 600), `sha256=${digest}`, 'whsec_test_123', nowSec * 1000), false);
  assert.equal(verifyVerifyEtWebhookSignature(raw, String(nowSec), 'sha256=bad', 'whsec_test_123', nowSec * 1000), false);

  const ok = normalizeVerifyEtResponse({
    success: true,
    data: { verified: true, amount: '299', currency: 'ETB', senderName: 'Abebe', referenceNumber: 'FT26123', verificationId: 'v-99' },
  }, 'FT26123');
  assert.equal(ok.verified, true);
  assert.equal(ok.status, 'paid');
  assert.equal(ok.amount, 299);
  assert.equal(ok.verificationId, 'v-99');
});
