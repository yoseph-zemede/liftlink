import { Fragment, useEffect, useState } from 'react';
import { api, haptic } from './api';
import { Picker } from './Picker';
import { RestTimer, type Rest } from './Timer';
import {
  DEFAULT_DELOAD, draftFromRoutine, emptyDraft, mmss, newSet, setsFromLast, summarize, toPayload, toggleWarmup,
  type Draft, type LastMap, type Routine,
} from './draft';
import { formatWeight, greeting, placeLine, weekDays } from './home';
import { describePlates, platesFor } from './plates';
import { flushPending, loadDraft, loadPlates, loadTrainingPrefs, pendingCount, queueWorkout, saveDraft } from './store';
import { Empty, PageHead } from './ui';
import type { User } from './types';

interface Result {
  name: string; sets: number; volume: number; minutes: number; offline: boolean;
  records: { name: string; kind: string; value: number }[];
}

const KIND_LABEL: Record<string, string> = { e1rm: 'estimated 1RM', weight: 'heaviest weight', reps: 'most reps' };

function useElapsed(startIso: string | undefined) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!startIso) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [startIso]);
  return startIso ? Math.max(0, Math.floor((now - new Date(startIso).getTime()) / 1000)) : 0;
}

const fetchLast = (ids: string[]) =>
  ids.length ? api<LastMap>(`/last?ids=${ids.join(',')}`).catch(() => ({}) as LastMap) : Promise.resolve({} as LastMap);

export function Workout({ user }: { user: User }) {
  const unit = user.unit;
  const [draft, setDraft] = useState<Draft | null>(loadDraft);
  const [routines, setRoutines] = useState<Routine[] | null>(null);
  const [weekStarts, setWeekStarts] = useState<string[]>([]);
  const [picking, setPicking] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [rest, setRest] = useState<Rest | null>(null);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [deload, setDeload] = useState(false);
  const [focus, setFocus] = useState<{ i: number; j: number } | null>(null);
  const plateSetup = loadPlates(unit);
  const trainingPrefs = loadTrainingPrefs();
  const elapsed = useElapsed(draft?.started_at);
  const idle = !draft;

  useEffect(() => saveDraft(draft), [draft]);
  useEffect(() => {
    if (pendingCount()) void flushPending().then((r) => r.sent && setStatus(`${r.sent} earlier workout${r.sent > 1 ? 's' : ''} synced.`));
  }, []);
  useEffect(() => {
    if (idle && !routines) api<Routine[]>('/routines').then(setRoutines).catch(() => setRoutines([]));
  }, [idle, routines]);
  // The week strip refreshes whenever you come back to the start screen or finish a workout.
  useEffect(() => {
    if (idle) api<{ started_at: string }[]>('/workouts?limit=14').then((rows) => setWeekStarts(rows.map((r) => r.started_at))).catch(() => undefined);
  }, [idle, result]);

  const update = (fn: (d: Draft) => void) => setDraft((d) => { if (!d) return d; const c = structuredClone(d); fn(c); return c; });

  async function startRoutine(r: Routine) {
    setBusy(true); setResult(null); setStatus('');
    const last = await fetchLast(r.exercises.map((e) => e.exercise_id));
    const plates = loadPlates(unit).plates;
    const increment = plates.length ? 2 * Math.min(...plates) : unit === 'kg' ? 2.5 : 5; // the smallest pair of plates
    const next = draftFromRoutine(r, last, deload ? { ...DEFAULT_DELOAD, increment } : undefined);
    for (const ex of next.exercises) {
      for (const s of ex.sets) {
        if (s.weight !== '') s.weight = formatWeight(Number(s.weight), trainingPrefs.weightDecimals);
      }
    }
    setDraft(next);
    setBusy(false);
  }

  async function addExercise(e: { id: string; name: string; kind: string }) {
    setPicking(false);
    const last = (await fetchLast([e.id]))[e.id];
    const sets = setsFromLast(last).map((s) => (
      s.weight !== '' ? { ...s, weight: formatWeight(Number(s.weight), trainingPrefs.weightDecimals) } : s
    ));
    update((d) => { d.exercises.push({ exercise_id: e.id, name: e.name, kind: e.kind, rest_seconds: null, sets }); });
  }

  async function finish() {
    if (!draft) return;
    const sum = summarize(draft);
    if (sum.sets === 0) { setStatus('Tick at least one set as done first.'); return; }
    const names = Object.fromEntries(draft.exercises.map((e) => [e.exercise_id, e.name]));
    const payload = toPayload(draft);
    const minutes = Math.max(1, Math.round((new Date(payload.ended_at).getTime() - new Date(payload.started_at).getTime()) / 60000));
    queueWorkout(payload);
    setDraft(null); setRest(null); setStatus(''); setBusy(true);
    const r = await flushPending();
    setBusy(false); haptic('success');
    setResult({
      name: payload.name, ...sum, minutes, offline: pendingCount() > 0,
      records: r.prs.map((p) => ({ name: names[p.exercise_id] ?? 'Exercise', kind: p.kind, value: p.value })),
    });
  }

  function toggleDone(i: number, j: number) {
    const s = draft!.exercises[i].sets[j];
    haptic();
    if (!s.done && s.set_type !== 'warmup') {
      const secs = s.set_type === 'rest_pause'
        ? trainingPrefs.restPauseSeconds
        : (draft!.exercises[i].rest_seconds ?? trainingPrefs.restSeconds);
      setRest({ endAt: Date.now() + secs * 1000 });
    }
    update((d) => { d.exercises[i].sets[j].done = !s.done; });
  }

  // ---------- home: no workout in progress ----------
  if (!draft) {
    const now = new Date();
    const week = weekDays(now, weekStarts, undefined, user.week_start ?? 1);
    const trainedDays = week.filter((d) => d.done).length;
    const today = routines?.find((r) => r.weekday === now.getDay());
    const others = routines?.filter((r) => r !== today) ?? [];
    return (
      <section>
        <PageHead title={`${greeting(now)}, ${user.first_name}`} sub={placeLine(user.gym_name, user.location) || undefined} />

        {result && (
          <div className="card result" role="status">
            <h2>{result.name} saved</h2>
            <div className="stats">
              <span><strong>{result.minutes}</strong>min</span>
              <span><strong>{result.sets}</strong>sets</span>
              <span><strong>{result.volume.toLocaleString()}</strong>{unit} lifted</span>
            </div>
            {result.records.map((r, i) => (
              <p key={i} className="record">{r.name}: new {KIND_LABEL[r.kind] ?? r.kind}, {r.value}{r.kind === 'reps' ? ' reps' : ` ${unit}`}</p>
            ))}
            {result.offline && <p className="muted" style={{ marginTop: 10 }}>Saved on this device. It will sync when you are back online.</p>}
          </div>
        )}
        {status && <p className="notice" role="status">{status}</p>}

        <div className="week" role="img" aria-label={`This week: trained on ${trainedDays} ${trainedDays === 1 ? 'day' : 'days'}`}>
          {week.map((d) => (
            <div key={d.key} className={`day${d.done ? ' done' : ''}${d.today ? ' today' : ''}`}>
              <span>{d.label}</span><span className="dot" />
            </div>
          ))}
        </div>

        {today && (
          <div className="hero">
            <p className="sub">Today’s session</p>
            <h2>{today.name}</h2>
            <p className="sub">{today.exercises.length} {today.exercises.length === 1 ? 'exercise' : 'exercises'}{deload ? ', deload' : ''}</p>
            <button className="primary" disabled={busy} onClick={() => startRoutine(today)}>Start workout</button>
          </div>
        )}

        {routines && routines.length === 0 && (
          <Empty icon="plan" title="No routines yet">Build one in the Plan tab and it shows up here, prefilled from your last session. Or just start training.</Empty>
        )}

        {routines && routines.length > 0 && (
          <ul className="list">
            <li>
              <label className="switch">
                <input type="checkbox" checked={deload} onChange={(e) => setDeload(e.target.checked)} />
                <span className="grow"><strong>Deload session</strong><span className="muted">10% lighter, one set fewer</span></span>
              </label>
            </li>
          </ul>
        )}

        {others.length > 0 && (
          <>
            <h3>{today ? 'Other routines' : 'Your routines'}</h3>
            <ul className="list">
              {others.map((r) => (
                <li key={r.id}>
                  <button className="item" disabled={busy} onClick={() => startRoutine(r)}>
                    <span className="grow"><strong>{r.name}</strong><span className="muted">{r.exercises.length} {r.exercises.length === 1 ? 'exercise' : 'exercises'}</span></span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
        {routines && (
          <button className={today || others.length > 0 ? 'secondary' : 'primary'} disabled={busy} onClick={() => { setResult(null); setDraft(emptyDraft()); }}>Start an empty workout</button>
        )}
      </section>
    );
  }

  // ---------- logging a workout ----------
  const sum = summarize(draft);
  const totalSets = draft.exercises.reduce((n, e) => n + e.sets.length, 0);
  return (
    <section className="active">
      <div className="active-head">
        <input className="title" value={draft.name} onChange={(e) => update((d) => { d.name = e.target.value; })} aria-label="Workout name" />
        <span className="elapsed" role="timer" aria-label="Time spent">{mmss(elapsed)}</span>
      </div>
      <div className="progress" role="progressbar" aria-label="Sets completed" aria-valuemin={0} aria-valuemax={totalSets} aria-valuenow={sum.sets}>
        <span style={{ width: `${totalSets ? (sum.sets / totalSets) * 100 : 0}%` }} />
      </div>
      <p className="muted">{draft.deload && <span className="tag">Deload</span>} {sum.sets} of {totalSets} sets done, {sum.volume.toLocaleString()} {unit} lifted</p>

      {draft.exercises.length === 0 && <Empty icon="train" title="Add your first exercise">Tap “Add exercise” below to start logging sets.</Empty>}

      {draft.exercises.map((ex, i) => (
        <div className="card" key={ex.exercise_id + i}>
          <h3>{ex.name}</h3>
          {ex.note && <p className="note">{ex.note}</p>}
          <div className="set head-row" aria-hidden="true"><span>Set</span><span>Last</span><span>{unit}</span><span>Reps</span><span /></div>
          {ex.sets.map((s, j) => (
            <Fragment key={j}>
              <div className={`set${s.done ? ' done' : ''}`}>
                <button className={`n${s.set_type === 'warmup' ? ' warm' : ''}`} onClick={() => update((d) => { d.exercises[i].sets[j].set_type = toggleWarmup(s.set_type); })}
                  aria-label={`Set ${j + 1}, ${s.set_type === 'warmup' ? 'warm-up' : 'working'}. Tap to switch`}>
                  {s.set_type === 'warmup' ? 'W' : j + 1 - ex.sets.slice(0, j).filter((x) => x.set_type === 'warmup').length}
                </button>
                <span className="prev">{s.prev ?? '–'}</span>
                <input inputMode="decimal" value={s.weight} aria-label={`Set ${j + 1} weight`}
                  onFocus={() => setFocus({ i, j })}
                  onChange={(e) => update((d) => { d.exercises[i].sets[j].weight = e.target.value; })} />
                <input inputMode="numeric" value={s.reps} aria-label={`Set ${j + 1} reps`}
                  onChange={(e) => update((d) => { d.exercises[i].sets[j].reps = e.target.value; })} />
                <button className="check" aria-pressed={s.done} aria-label={s.done ? 'Undo set' : 'Complete set'} onClick={() => toggleDone(i, j)} />
              </div>
              {focus?.i === i && focus.j === j && ex.kind === 'weights' && Number(s.weight) > 0 && (
                <p className="plates" role="status">{describePlates(platesFor(Number(s.weight), plateSetup.bar, plateSetup.plates), plateSetup.bar, unit)}</p>
              )}
            </Fragment>
          ))}
          <div className="row">
            <button className="ghost" onClick={() => update((d) => {
              const last = d.exercises[i].sets.at(-1);
              d.exercises[i].sets.push(newSet({ weight: last?.weight ?? '', reps: last?.reps ?? '', set_type: last?.set_type === 'warmup' ? 'normal' : (last?.set_type ?? 'normal') }));
            })}>Add set</button>
            <button className="ghost" disabled={ex.sets.length <= 1} onClick={() => update((d) => { d.exercises[i].sets.pop(); })}>Remove set</button>
            <button className="ghost danger" onClick={() => update((d) => { d.exercises.splice(i, 1); })}>Remove exercise</button>
          </div>
        </div>
      ))}

      <button className="secondary" onClick={() => setPicking(true)}>Add exercise</button>
      {status && <p className="notice" role="alert">{status}</p>}
      <button className="primary" onClick={finish}>Finish workout</button>
      <button className="ghost danger" onClick={() => { if (confirm('Discard this workout?')) { setDraft(null); setRest(null); } }}>Discard workout</button>

      {picking && <Picker onClose={() => setPicking(false)} onPick={addExercise} />}
      {rest && <RestTimer rest={rest} onChange={setRest} />}
    </section>
  );
}
