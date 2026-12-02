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
