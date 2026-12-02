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
