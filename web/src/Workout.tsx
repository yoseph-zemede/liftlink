import { Fragment, useEffect, useRef, useState } from 'react';
import { api, haptic } from './api';
import { type ExerciseDetail, MediaPlayer } from './Library';
import { MuscleDiagram, type MuscleDatum, type MuscleId } from './MuscleDiagram';
import { Picker } from './Picker';
import { RestTimer, type Rest } from './Timer';
import {
  DEFAULT_DELOAD, draftFromRoutine, emptyDraft, mmss, newSet, setsFromLast, summarize, toPayload, toggleWarmup,
  type Draft, type DraftExercise, type LastMap, type Routine,
} from './draft';
import { formatWeight, greeting, resolveDiagramVariant, weekDays } from './home';
import { describePlates, platesFor } from './plates';
import {
  flushPending, loadDiagramPref, loadDraft, loadPlates, loadTrainingPrefs, pendingCount, queueWorkout, saveDraft,
} from './store';
import { Empty, PageHead, revealAndFocus } from './ui';
import {
  isExerciseDone, nextExerciseAfterCheck, SESSION_SCENARIOS, summarizeSessionMuscles,
  type SessionExerciseStatInput,
} from './workoutFlow';
import type { User } from './types';

interface CompletedExerciseSummary {
  name: string;
  sets: number;
  volume: number;
  muscles: string[];
}

interface ExerciseCelebration {
  name: string;
  sets: number;
  volume: number;
  muscles: MuscleDatum[];
  workedLabels: string[];
  subline?: string;
}

interface Result {
  name: string;
  sets: number;
  volume: number;
  minutes: number;
  offline: boolean;
  records: { name: string; kind: string; value: number }[];
  exercises: CompletedExerciseSummary[];
  muscles: MuscleDatum[];
}

const KIND_LABEL: Record<string, string> = { e1rm: 'estimated 1RM', weight: 'heaviest weight', reps: 'most reps' };
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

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

function buildExerciseStatInput(ex: DraftExercise, detail?: ExerciseDetail): SessionExerciseStatInput {
  let sets = 0;
  let volume = 0;
  for (const s of ex.sets) {
    if (!s.done) continue;
    sets++;
    if (s.set_type !== 'warmup') volume += (Number(s.weight) || 0) * (Number(s.reps) || 0);
  }
  return {
    name: ex.name,
    sets,
    volume: Math.round(volume),
    category: detail?.category ?? null,
    primary_muscles: detail?.primary_muscles ?? [],
    secondary_muscles: detail?.secondary_muscles ?? [],
  };
}

export function Workout({ user }: { user: User }) {
  const unit = user.unit;
  const [draft, setDraft] = useState<Draft | null>(loadDraft);
  const [routines, setRoutines] = useState<Routine[] | null>(null);
  const [weekStarts, setWeekStarts] = useState<string[]>([]);
  const [picking, setPicking] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [rest, setRest] = useState<Rest | null>(null);
  const [status, setStatus] = useState('');
  const [nameErr, setNameErr] = useState('');
  const [finishErr, setFinishErr] = useState('');
  const [busy, setBusy] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const [deload, setDeload] = useState(false);
  const [focus, setFocus] = useState<{ i: number; j: number } | null>(null);
  const [activeIdx, setActiveIdx] = useState(() => {
    const initial = loadDraft();
    if (!initial || initial.exercises.length === 0) return 0;
    const unfinished = initial.exercises.findIndex((ex) => !isExerciseDone(ex));
    return unfinished >= 0 ? unfinished : 0;
  });
  const [details, setDetails] = useState<Record<string, ExerciseDetail>>({});
  const [showDemo, setShowDemo] = useState(true);
  const [showHowTo, setShowHowTo] = useState(false);
  const [exCelebrate, setExCelebrate] = useState<ExerciseCelebration | null>(null);
  const [selectedMuscle, setSelectedMuscle] = useState<MuscleId | null>(null);
  const [profileGender, setProfileGender] = useState<string | null>(null);

  const plateSetup = loadPlates(unit);
  const trainingPrefs = loadTrainingPrefs();
  const diagramVariant = resolveDiagramVariant(loadDiagramPref(), profileGender);
  const elapsed = useElapsed(draft?.started_at);
  const idle = !draft;

  useEffect(() => saveDraft(draft), [draft]);
  useEffect(() => {
    if (pendingCount()) void flushPending().then((r) => r.sent && setStatus(`${r.sent} earlier workout${r.sent > 1 ? 's' : ''} synced.`));
  }, []);
  useEffect(() => {
    api<{ profile: { gender?: string | null } | null }>('/profile')
      .then((r) => setProfileGender(r.profile?.gender ?? null))
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    if (idle && !routines) api<Routine[]>('/routines').then(setRoutines).catch(() => setRoutines([]));
  }, [idle, routines]);
  // The week strip refreshes whenever you come back to the start screen or finish a workout.
  useEffect(() => {
    if (idle) api<{ started_at: string }[]>('/workouts?limit=14').then((rows) => setWeekStarts(rows.map((r) => r.started_at))).catch(() => undefined);
  }, [idle, result]);

  // Load full exercise details (video, instructions, muscles worked) for exercises in the current draft.
  const exerciseKey = draft?.exercises.map((e) => e.exercise_id).join(',') ?? '';
  useEffect(() => {
    if (!draft) return;
    const missing = [...new Set(draft.exercises.map((e) => e.exercise_id))].filter((id) => !details[id]);
    if (missing.length === 0) return;
    let alive = true;
    Promise.all(missing.map((id) => api<ExerciseDetail>(`/exercises/${id}`).catch(() => null)))
      .then((rows) => {
        if (!alive) return;
        const patch: Record<string, ExerciseDetail> = {};
        for (const r of rows) if (r) patch[r.id] = r;
        if (Object.keys(patch).length > 0) setDetails((cur) => ({ ...cur, ...patch }));
      });
    return () => { alive = false; };
  }, [exerciseKey]);

  const update = (fn: (d: Draft) => void) => setDraft((d) => { if (!d) return d; const c = structuredClone(d); fn(c); return c; });

  function selectExercise(idx: number) {
    setActiveIdx(idx);
    setFocus(null);
    setShowHowTo(false);
  }

  async function startRoutine(r: Routine) {
    setBusy(true); setResult(null); setStatus(''); setExCelebrate(null); setActiveIdx(0); setShowHowTo(false);
    const last = await fetchLast(r.exercises.map((e) => e.exercise_id));
    const plates = loadPlates(unit).plates;
    const increment = plates.length ? 2 * Math.min(...plates) : unit === 'kg' ? 2.5 : 5;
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
    const nextIdx = draft?.exercises.length ?? 0;
    update((d) => { d.exercises.push({ exercise_id: e.id, name: e.name, kind: e.kind, rest_seconds: null, sets }); });
    selectExercise(nextIdx);
  }

  async function finish() {
    if (!draft) return;
    if (!draft.name.trim()) {
      setNameErr('Give this workout a name.');
      revealAndFocus(nameRef.current);
      return;
    }
    const sum = summarize(draft);
    if (sum.sets === 0) { setFinishErr('Tick at least one set as done first.'); return; }
    setNameErr(''); setFinishErr('');
    const names = Object.fromEntries(draft.exercises.map((e) => [e.exercise_id, e.name]));

    // Ensure exercise muscle details are available for the post-workout muscle diagram when online.
    let detailMap = details;
    const missing = [...new Set(draft.exercises.map((e) => e.exercise_id))].filter((id) => !detailMap[id]);
    if (missing.length > 0) {
      const fetched = await Promise.all(missing.map((id) => api<ExerciseDetail>(`/exercises/${id}`).catch(() => null)));
      const extra: Record<string, ExerciseDetail> = {};
      for (const item of fetched) if (item) extra[item.id] = item;
      if (Object.keys(extra).length > 0) {
        detailMap = { ...detailMap, ...extra };
        setDetails(detailMap);
      }
    }

    const statInputs = draft.exercises
      .map((ex) => buildExerciseStatInput(ex, detailMap[ex.exercise_id]))
      .filter((x) => x.sets > 0);
    const sessionMuscles = summarizeSessionMuscles(statInputs) as MuscleDatum[];
    const topMuscle = [...sessionMuscles].sort((a, b) => b.sets - a.sets)[0];
    const exercisesSummary: CompletedExerciseSummary[] = draft.exercises
      .map((ex) => {
        const input = buildExerciseStatInput(ex, detailMap[ex.exercise_id]);
        if (input.sets === 0) return null;
        const mList = summarizeSessionMuscles([input]).filter((m) => m.sets > 0).map((m) => m.label);
        return { name: ex.name, sets: input.sets, volume: input.volume, muscles: mList };
      })
      .filter((x): x is CompletedExerciseSummary => Boolean(x));

    const payload = toPayload(draft);
    const minutes = Math.max(1, Math.round((new Date(payload.ended_at).getTime() - new Date(payload.started_at).getTime()) / 60000));
    queueWorkout(payload);
    setDraft(null); setRest(null); setStatus(''); setExCelebrate(null); setBusy(true);
    const r = await flushPending();
    setBusy(false); haptic('success');
    setSelectedMuscle(topMuscle && topMuscle.sets > 0 ? topMuscle.id : null);
    setResult({
      name: payload.name,
      ...sum,
      minutes,
      offline: pendingCount() > 0,
      records: r.prs.map((p) => ({ name: names[p.exercise_id] ?? 'Exercise', kind: p.kind, value: p.value })),
      exercises: exercisesSummary,
      muscles: sessionMuscles,
    });
  }

  function toggleDone(i: number, j: number) {
    if (!draft) return;
    const s = draft.exercises[i].sets[j];
    const checking = !s.done;
    haptic();
    if (checking && s.set_type !== 'warmup') {
      const secs = s.set_type === 'rest_pause'
        ? trainingPrefs.restPauseSeconds
        : (draft.exercises[i].rest_seconds ?? trainingPrefs.restSeconds);
      setRest({ endAt: Date.now() + secs * 1000 });
    }

    const nextDraft = structuredClone(draft);
    nextDraft.exercises[i].sets[j].done = checking;
    setDraft(nextDraft);

    if (!checking) {
      setStatus('');
      return;
    }
    setFinishErr('');

    const mode = trainingPrefs.sessionMode;
    const transition = nextExerciseAfterCheck(nextDraft.exercises, i, mode);

    if (transition.completedExercise) {
      haptic('success');
      const doneEx = nextDraft.exercises[i];
      const input = buildExerciseStatInput(doneEx, details[doneEx.exercise_id]);
      const exMuscles = summarizeSessionMuscles([input]) as MuscleDatum[];
      const workedLabels = exMuscles.filter((m) => m.sets > 0).sort((a, b) => b.sets - a.sets).map((m) => m.label);
      const nextName = transition.nextIndex !== i ? nextDraft.exercises[transition.nextIndex].name : null;
      setExCelebrate({
        name: doneEx.name,
        sets: input.sets,
        volume: input.volume,
        muscles: exMuscles,
        workedLabels,
        subline: transition.completedWorkout
          ? 'All planned exercises done! Tap Finish workout below.'
          : nextName
            ? `Next up: ${nextName}`
            : undefined,
      });
    } else if (transition.nextIndex !== i) {
      const scenarioLabel = SESSION_SCENARIOS.find((x) => x.id === mode)?.shortLabel ?? mode;
      setStatus(`Switched to ${nextDraft.exercises[transition.nextIndex].name} (${scenarioLabel})`);
    } else {
      setStatus('');
    }

    if (transition.nextIndex !== i) {
      selectExercise(transition.nextIndex);
    }
  }

  function removeExercise(i: number) {
    if (!draft) return;
    const remaining = draft.exercises.length - 1;
    update((d) => { d.exercises.splice(i, 1); });
    if (remaining <= 0) setActiveIdx(0);
    else if (activeIdx >= remaining) setActiveIdx(remaining - 1);
    setFocus(null);
  }

  // ---------- home / post-session summary ----------
  if (!draft) {
    const now = new Date();
    const week = weekDays(now, weekStarts, undefined, user.week_start ?? 1);
    const trainedDays = week.filter((d) => d.done).length;
    const today = routines?.find((r) => r.weekday === now.getDay());
    const others = routines?.filter((r) => r !== today) ?? [];
    const workedMuscles = result ? result.muscles.filter((m) => m.sets > 0).sort((a, b) => b.sets - a.sets) : [];
    const activeMuscle = result?.muscles.find((m) => m.id === selectedMuscle);

    return (
      <section>
        <PageHead title={`${greeting(now)}, ${user.first_name}`} />

        {result && (
          <div className="card result celebrate" role="status">
            <span className="celebrate-pill">Session complete</span>
            <h2>Congratulations!</h2>
            <p className="muted" style={{ marginTop: 2 }}>
              {result.name} · {result.exercises.length} {result.exercises.length === 1 ? 'exercise' : 'exercises'} finished
            </p>
            <div className="stats">
              <span><strong>{result.minutes}</strong>min</span>
              <span><strong>{result.sets}</strong>sets</span>
              <span><strong>{result.volume.toLocaleString()}</strong>{unit} lifted</span>
              <span><strong>{workedMuscles.length}</strong>{workedMuscles.length === 1 ? 'muscle' : 'muscles'}</span>
            </div>

            {workedMuscles.length > 0 && (
              <div className="celebrate-diagram">
                <MuscleDiagram
                  muscles={result.muscles}
                  mode="balance"
                  variant={diagramVariant}
                  selected={selectedMuscle}
                  onSelect={setSelectedMuscle}
                />
                {activeMuscle && activeMuscle.sets > 0 && (
                  <p className="hint" style={{ marginTop: 4 }}>
                    <strong>{activeMuscle.label}</strong>: {activeMuscle.sets} {activeMuscle.sets === 1 ? 'set' : 'sets'} · {activeMuscle.volume.toLocaleString()} {unit}
                  </p>
                )}
                <div className="chips wrap" style={{ justifyContent: 'center', marginTop: 8 }}>
                  {workedMuscles.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      className="chip"
                      aria-pressed={selectedMuscle === m.id}
                      onClick={() => setSelectedMuscle(m.id)}
                    >
                      {m.label} ({m.sets})
                    </button>
                  ))}
                </div>
              </div>
            )}

            {result.exercises.length > 0 && (
              <div className="celebrate-work">
                <h3>What you worked on</h3>
                <ul className="celebrate-list">
                  {result.exercises.map((ex, i) => (
                    <li key={i}>
                      <span className="grow">
                        <strong>{ex.name}</strong>
                        {ex.muscles.length > 0 && <span className="muted">{ex.muscles.join(', ')}</span>}
                      </span>
                      <span className="tag plain">
                        {ex.sets} {ex.sets === 1 ? 'set' : 'sets'}{ex.volume > 0 ? ` · ${ex.volume.toLocaleString()} ${unit}` : ''}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {result.records.map((r, i) => (
              <p key={i} className="record">{r.name}: new {KIND_LABEL[r.kind] ?? r.kind}, {r.value}{r.kind === 'reps' ? ' reps' : ` ${unit}`}</p>
            ))}
            {result.offline && <p className="muted" style={{ marginTop: 10 }}>Saved on this device. It will sync when you are back online.</p>}
            <button className="primary" style={{ marginTop: 16 }} onClick={() => setResult(null)}>Done</button>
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
          <button className={today || others.length > 0 ? 'secondary' : 'primary'} disabled={busy} onClick={() => { setResult(null); setExCelebrate(null); setActiveIdx(0); setDraft(emptyDraft()); }}>
            Start an empty workout
          </button>
        )}
      </section>
    );
  }

  // ---------- logging a workout ----------
  const sum = summarize(draft);
  const totalSets = draft.exercises.reduce((n, e) => n + e.sets.length, 0);
  const scenarioMeta = SESSION_SCENARIOS.find((s) => s.id === trainingPrefs.sessionMode) ?? SESSION_SCENARIOS[0];
  const singleMode = trainingPrefs.sessionMode !== 'list';
  const safeIdx = draft.exercises.length ? Math.min(activeIdx, draft.exercises.length - 1) : 0;

  const renderExerciseCard = (ex: DraftExercise, i: number, focused: boolean) => {
    const detail = details[ex.exercise_id];
    const doneCount = ex.sets.filter((s) => s.done).length;
    const exComplete = isExerciseDone(ex);
    const hasHowTo = Boolean(detail && (detail.steps.length > 0 || detail.instructions));

    return (
      <div className="card" key={ex.exercise_id + i}>
        <div className="ex-head">
          <div className="grow">
            <h3 style={{ margin: 0 }}>{ex.name}</h3>
            <p className="muted" style={{ marginTop: 2, fontSize: 13 }}>
              {doneCount} of {ex.sets.length} sets checked
              {detail?.equipment ? ` · ${cap(detail.equipment)}` : ''}
            </p>
          </div>
          {exComplete && <span className="tag">Done</span>}
        </div>

        {detail && (detail.category || detail.primary_muscles.length > 0) && (
          <p className="chips-inline" style={{ marginTop: 8, marginBottom: 6 }}>
            {detail.category && <span className="tag">{detail.category}</span>}
            {detail.primary_muscles.map((m) => <span key={m} className="tag plain">{cap(m)}</span>)}
          </p>
        )}

        {focused && detail?.media_url && (
          <div className="ex-media-wrap">
            <div className="row" style={{ marginTop: 4, justifyContent: 'space-between' }}>
              <span className="muted" style={{ fontSize: 13 }}>Exercise demonstration</span>
              <button type="button" className="ghost fit" style={{ minHeight: 30, padding: '0 8px', fontSize: 13 }} onClick={() => setShowDemo((v) => !v)}>
                {showDemo ? 'Hide video' : 'Show video'}
              </button>
            </div>
            {showDemo && <MediaPlayer url={detail.media_url} kind={detail.media_kind} title={ex.name} />}
          </div>
        )}

        {focused && hasHowTo && detail && (
          <div className="ex-howto-box">
            <button type="button" className="ghost fit" style={{ minHeight: 32, paddingLeft: 0, fontSize: 13.5 }} onClick={() => setShowHowTo((v) => !v)}>
              {showHowTo ? 'Hide instructions' : 'How to do it'}
            </button>
            {showHowTo && (
              <div className="ex-howto-body">
                {detail.steps.length > 0 && <ol className="steps-list">{detail.steps.map((step, k) => <li key={k}>{step}</li>)}</ol>}
                {detail.instructions && <p style={{ marginBottom: 0 }}>{detail.instructions}</p>}
              </div>
            )}
          </div>
        )}

        {ex.note && <p className="note" style={{ marginTop: 8 }}>{ex.note}</p>}

        <div className="set head-row" aria-hidden="true"><span>Set</span><span>Last</span><span>{unit}</span><span>Reps</span><span /></div>
        {ex.sets.map((s, j) => (
          <Fragment key={j}>
            <div className={`set${s.done ? ' done' : ''}`}>
              <button
                className={`n${s.set_type === 'warmup' ? ' warm' : ''}`}
                onClick={() => update((d) => { d.exercises[i].sets[j].set_type = toggleWarmup(s.set_type); })}
                aria-label={`Set ${j + 1}, ${s.set_type === 'warmup' ? 'warm-up' : 'working'}. Tap to switch`}
              >
                {s.set_type === 'warmup' ? 'W' : j + 1 - ex.sets.slice(0, j).filter((x) => x.set_type === 'warmup').length}
              </button>
              <span className="prev">{s.prev ?? '–'}</span>
              <input
                inputMode="decimal"
                value={s.weight}
                aria-label={`Set ${j + 1} weight`}
                onFocus={() => setFocus({ i, j })}
                onChange={(e) => update((d) => { d.exercises[i].sets[j].weight = e.target.value; })}
              />
              <input
                inputMode="numeric"
                value={s.reps}
                aria-label={`Set ${j + 1} reps`}
                onChange={(e) => update((d) => { d.exercises[i].sets[j].reps = e.target.value; })}
              />
              <button
                className="check"
                aria-pressed={s.done}
                aria-label={s.done ? 'Undo set' : 'Complete set'}
                onClick={() => toggleDone(i, j)}
              />
            </div>
            {focus?.i === i && focus.j === j && ex.kind === 'weights' && Number(s.weight) > 0 && (
              <p className="plates" role="status">{describePlates(platesFor(Number(s.weight), plateSetup.bar, plateSetup.plates), plateSetup.bar, unit)}</p>
            )}
          </Fragment>
        ))}

        <div className="row">
          <button
            className="ghost"
            onClick={() => update((d) => {
              const last = d.exercises[i].sets.at(-1);
              d.exercises[i].sets.push(newSet({ weight: last?.weight ?? '', reps: last?.reps ?? '', set_type: last?.set_type === 'warmup' ? 'normal' : (last?.set_type ?? 'normal') }));
            })}
          >
            Add set
          </button>
          <button className="ghost" disabled={ex.sets.length <= 1} onClick={() => update((d) => { d.exercises[i].sets.pop(); })}>Remove set</button>
          <button className="ghost danger" onClick={() => removeExercise(i)}>Remove exercise</button>
        </div>
      </div>
    );
  };

  return (
    <section className="active">
      <div className="active-head">
        <input
          ref={nameRef}
          className={`title${nameErr ? ' input-err' : ''}`}
          placeholder="Workout name, e.g. Upper Body"
          value={draft.name}
          onChange={(e) => {
            update((d) => { d.name = e.target.value; });
            if (nameErr && e.target.value.trim()) setNameErr('');
          }}
          aria-label="Workout name"
          aria-invalid={Boolean(nameErr)}
        />
        <span className="elapsed" role="timer" aria-label="Time spent">{mmss(elapsed)}</span>
      </div>
      {nameErr && <p className="field-err" role="alert">{nameErr}</p>}
      <div className="progress" role="progressbar" aria-label="Sets completed" aria-valuemin={0} aria-valuemax={totalSets} aria-valuenow={sum.sets}>
        <span style={{ width: `${totalSets ? (sum.sets / totalSets) * 100 : 0}%` }} />
      </div>
      <div className="active-meta">
        <p className="muted" style={{ margin: 0 }}>
          {draft.deload && <span className="tag">Deload</span>} {sum.sets} of {totalSets} sets done · {sum.volume.toLocaleString()} {unit}
        </p>
        <span className="tag plain" title={scenarioMeta.description}>{scenarioMeta.shortLabel}</span>
      </div>

      {exCelebrate && (
        <div className="card ex-celebrate" role="status">
          <div className="ex-celebrate-body">
            <div className="ex-celebrate-head">
              <span className="celebrate-pill">Exercise complete!</span>
              <button type="button" className="ghost fit" style={{ minHeight: 28, padding: '0 8px' }} aria-label="Dismiss exercise summary" onClick={() => setExCelebrate(null)}>×</button>
            </div>
            <strong>{exCelebrate.name}</strong>
            <p className="muted" style={{ margin: '2px 0 6px', fontSize: 13 }}>
              {exCelebrate.sets} {exCelebrate.sets === 1 ? 'set' : 'sets'}{exCelebrate.volume > 0 ? ` · ${exCelebrate.volume.toLocaleString()} ${unit} lifted` : ''}
            </p>
            {exCelebrate.workedLabels.length > 0 && (
              <p className="chips-inline" style={{ margin: '0 0 6px' }}>
                {exCelebrate.workedLabels.map((lbl) => <span key={lbl} className="tag">{lbl}</span>)}
              </p>
            )}
            {exCelebrate.subline && <p className="muted" style={{ margin: 0, fontSize: 13 }}>{exCelebrate.subline}</p>}
          </div>
          {exCelebrate.workedLabels.length > 0 && (
            <div className="ex-celebrate-diagram">
              <MuscleDiagram
                muscles={exCelebrate.muscles}
                mode="balance"
                variant={diagramVariant}
                selected={null}
                onSelect={() => undefined}
              />
            </div>
          )}
        </div>
      )}

      {draft.exercises.length === 0 && <Empty icon="train" title="Add your first exercise">Tap “Add exercise” below to start logging sets.</Empty>}

      {draft.exercises.length > 0 && singleMode && (
        <>
          <div className="ex-stepper">
            <span className="muted" style={{ fontSize: 13 }}>Exercise {safeIdx + 1} of {draft.exercises.length}</span>
            <div className="ex-pills" role="tablist" aria-label="Session exercises">
              {draft.exercises.map((item, idx) => (
                <button
                  key={item.exercise_id + idx}
                  type="button"
                  role="tab"
                  aria-selected={idx === safeIdx}
                  className={`ex-pill${idx === safeIdx ? ' on' : ''}${isExerciseDone(item) ? ' done' : ''}`}
                  title={item.name}
                  onClick={() => selectExercise(idx)}
                >
                  {idx + 1}{isExerciseDone(item) ? ' ✓' : ''}
                </button>
              ))}
            </div>
          </div>

          {renderExerciseCard(draft.exercises[safeIdx], safeIdx, true)}

          <div className="ex-nav">
            <button
              type="button"
              className="secondary fit grow-btn"
              disabled={safeIdx <= 0}
              onClick={() => selectExercise(safeIdx - 1)}
            >
              ← Previous
            </button>
            <button
              type="button"
              className="secondary fit grow-btn"
              disabled={safeIdx >= draft.exercises.length - 1}
              onClick={() => selectExercise(safeIdx + 1)}
            >
              Next →
            </button>
          </div>
        </>
      )}

      {draft.exercises.length > 0 && !singleMode && draft.exercises.map((ex, i) => renderExerciseCard(ex, i, false))}

      <button className="secondary" onClick={() => setPicking(true)}>Add exercise</button>
      {status && <p className="notice" role="status">{status}</p>}
      {finishErr && <p className="notice" role="alert">{finishErr}</p>}
      <button className="primary" onClick={finish}>Finish workout</button>
      <button className="ghost danger" onClick={() => { if (confirm('Discard this workout?')) { setDraft(null); setRest(null); setExCelebrate(null); } }}>Discard workout</button>

      {picking && <Picker onClose={() => setPicking(false)} onPick={addExercise} />}
      {rest && <RestTimer rest={rest} onChange={setRest} />}
    </section>
  );
}
