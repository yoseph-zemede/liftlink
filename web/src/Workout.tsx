import { Fragment, useEffect, useState } from 'react';
import { api, haptic } from './api';
import { Picker } from './Picker';
import { RestTimer, type Rest } from './Timer';
import {
  DEFAULT_REST_SECONDS, draftFromRoutine, emptyDraft, mmss, newSet, setsFromLast, summarize, toPayload, toggleWarmup,
  type Draft, type LastMap, type Routine,
} from './draft';
import { describePlates, platesFor, type Unit } from './plates';
import { flushPending, loadDraft, loadPlates, pendingCount, queueWorkout, saveDraft } from './store';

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

export function Workout({ unit }: { unit: Unit }) {
  const [draft, setDraft] = useState<Draft | null>(loadDraft);
  const [routines, setRoutines] = useState<Routine[] | null>(null);
  const [picking, setPicking] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [rest, setRest] = useState<Rest | null>(null);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [focus, setFocus] = useState<{ i: number; j: number } | null>(null);
  const plateSetup = loadPlates(unit);
  const elapsed = useElapsed(draft?.started_at);

  useEffect(() => saveDraft(draft), [draft]);
  useEffect(() => {
    if (pendingCount()) void flushPending().then((r) => r.sent && setStatus(`${r.sent} earlier workout${r.sent > 1 ? 's' : ''} synced.`));
  }, []);
  useEffect(() => {
    if (!draft && !routines) api<Routine[]>('/routines').then(setRoutines).catch(() => setRoutines([]));
  }, [draft, routines]);

  const update = (fn: (d: Draft) => void) => setDraft((d) => { if (!d) return d; const c = structuredClone(d); fn(c); return c; });

  async function startRoutine(r: Routine) {
    setBusy(true); setResult(null); setStatus('');
    const last = await fetchLast(r.exercises.map((e) => e.exercise_id));
    setDraft(draftFromRoutine(r, last));
    setBusy(false);
  }

  async function addExercise(e: { id: string; name: string; kind: string }) {
    setPicking(false);
    const last = (await fetchLast([e.id]))[e.id];
    update((d) => { d.exercises.push({ exercise_id: e.id, name: e.name, kind: e.kind, rest_seconds: null, sets: setsFromLast(last) }); });
  }

  async function finish() {
    if (!draft) return;
    const sum = summarize(draft);
    if (sum.sets === 0) { setStatus('Mark at least one set as done first.'); return; }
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
      setRest({ endAt: Date.now() + (draft!.exercises[i].rest_seconds ?? DEFAULT_REST_SECONDS) * 1000 });
    }
    update((d) => { d.exercises[i].sets[j].done = !s.done; });
  }

  // ---------- no workout in progress ----------
  if (!draft) {
    const today = routines?.find((r) => r.weekday === new Date().getDay());
    const others = routines?.filter((r) => r !== today) ?? [];
    return (
      <section>
        {result && (
          <div className="card result">
            <h2>{result.name} saved</h2>
            <p className="stats">
              <span><strong>{result.minutes}</strong> min</span>
              <span><strong>{result.sets}</strong> sets</span>
              <span><strong>{result.volume}</strong> {unit} volume</span>
            </p>
            {result.records.map((r, i) => (
              <p key={i} className="record">New record: {r.name}, {KIND_LABEL[r.kind] ?? r.kind} {r.value}{r.kind === 'reps' ? '' : ` ${unit}`}</p>
            ))}
            {result.offline && <p className="muted">Saved on this device. It will sync when you are back online.</p>}
          </div>
        )}
        {status && <p className="notice">{status}</p>}

        {today && (
          <div className="card today">
            <p className="muted">Today</p>
            <h2>{today.name}</h2>
            <p className="muted">{today.exercises.length} exercises</p>
            <button className="primary" disabled={busy} onClick={() => startRoutine(today)}>Start {today.name}</button>
          </div>
        )}
        {!today && <h2>Ready to train?</h2>}

        {others.length > 0 && <h3>Your routines</h3>}
        <ul className="list">
          {others.map((r) => (
            <li key={r.id}>
              <button className="item" disabled={busy} onClick={() => startRoutine(r)}>
                <strong>{r.name}</strong>
                <span className="muted">{r.exercises.length} exercises</span>
              </button>
            </li>
          ))}
        </ul>
        {routines && routines.length === 0 && <p className="muted">No routines yet. Build one in the Plan tab, or start an empty workout.</p>}
        <button className={today ? 'secondary' : 'primary'} disabled={busy} onClick={() => { setResult(null); setDraft(emptyDraft()); }}>Start empty workout</button>
      </section>
    );
  }

  // ---------- workout in progress ----------
  const sum = summarize(draft);
  return (
    <section className="active">
      <div className="head">
        <input className="title" value={draft.name} onChange={(e) => update((d) => { d.name = e.target.value; })} aria-label="Workout name" />
        <span className="elapsed" aria-label="Elapsed time">{mmss(elapsed)}</span>
      </div>
      <p className="muted">{sum.sets} sets done · {sum.volume} {unit} volume</p>

      {draft.exercises.map((ex, i) => (
        <div className="card" key={ex.exercise_id + i}>
          <h3>{ex.name}</h3>
          {ex.note && <p className="note">{ex.note}</p>}
          <div className="set head-row" aria-hidden="true"><span>Set</span><span>Last</span><span>{unit}</span><span>Reps</span><span /></div>
          {ex.sets.map((s, j) => (
            <Fragment key={j}>
            <div className={`set ${s.done ? 'done' : ''}`}>
              <button className={`n ${s.set_type === 'warmup' ? 'warm' : ''}`} onClick={() => update((d) => { d.exercises[i].sets[j].set_type = toggleWarmup(s.set_type); })}
                aria-label={`Set ${j + 1}, ${s.set_type === 'warmup' ? 'warm-up' : 'working'}. Tap to switch`}>
                {s.set_type === 'warmup' ? 'W' : j + 1 - ex.sets.slice(0, j).filter((x) => x.set_type === 'warmup').length}
              </button>
              <span className="prev">{s.prev ?? '–'}</span>
              <input inputMode="decimal" value={s.weight} aria-label={`Set ${j + 1} weight`}
                onFocus={() => setFocus({ i, j })}
                onChange={(e) => update((d) => { d.exercises[i].sets[j].weight = e.target.value; })} />
              <input inputMode="numeric" value={s.reps} aria-label={`Set ${j + 1} reps`}
                onChange={(e) => update((d) => { d.exercises[i].sets[j].reps = e.target.value; })} />
              <button className="check" aria-pressed={s.done} aria-label={s.done ? 'Undo set' : 'Complete set'} onClick={() => toggleDone(i, j)}>{s.done ? '✓' : ''}</button>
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
            <button className="ghost danger" onClick={() => update((d) => { d.exercises.splice(i, 1); })}>Remove</button>
          </div>
        </div>
      ))}

      <button className="secondary" onClick={() => setPicking(true)}>Add exercise</button>
      {status && <p className="notice">{status}</p>}
      <button className="primary" onClick={finish}>Finish workout</button>
      <button className="ghost danger" onClick={() => { if (confirm('Discard this workout?')) { setDraft(null); setRest(null); } }}>Discard workout</button>

      {picking && <Picker onClose={() => setPicking(false)} onPick={addExercise} />}
      {rest && <RestTimer rest={rest} onChange={setRest} />}
    </section>
  );
}
