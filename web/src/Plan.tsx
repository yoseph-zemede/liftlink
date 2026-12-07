import { useEffect, useState } from 'react';
import { api } from './api';
import { Picker, type Exercise } from './Picker';
import { Empty, PageHead } from './ui';
import { ExerciseBrowser } from './Library';
import type { Routine, SetType } from './draft';

const DAYS: [number, string][] = [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [0, 'Sun']];
const dayName = (d: number | null) => DAYS.find(([v]) => v === d)?.[1];

interface EdSet { set_type: SetType; reps: string; weight: string }
type Prog = 'none' | 'linear' | 'double';
interface EdExercise { exercise_id: string; name: string; kind: string; rest: string; prog: Prog; step: string; repMin: string; sets: EdSet[] }
interface Editing { id: string | null; name: string; weekday: number | null; exercises: EdExercise[] }

const num = (v: string) => {
  const s = v.trim().replace(',', '.');
  if (s === '') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};

function fromRoutine(r: Routine): Editing {
  return {
    id: r.id, name: r.name, weekday: r.weekday,
    exercises: r.exercises.map((e) => ({
      exercise_id: e.exercise_id, name: e.exercise_name, kind: e.kind, rest: e.rest_seconds == null ? '' : String(e.rest_seconds),
      prog: e.progression === 'linear' || e.progression === 'double' ? e.progression : 'none', step: e.progression_step == null ? '2.5' : String(e.progression_step),
      repMin: e.rep_min == null ? '' : String(e.rep_min),
      sets: e.sets.map((s) => ({ set_type: s.set_type, reps: s.target_reps == null ? '' : String(s.target_reps), weight: s.target_weight == null ? '' : String(s.target_weight) })),
    })),
  };
}

export function Editor({ initial, onClose }: { initial: Editing; onClose: (saved: boolean) => void }) {
  const [ed, setEd] = useState<Editing>(initial);
  const [picking, setPicking] = useState(false);
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);
  const update = (fn: (e: Editing) => void) => setEd((cur) => { const c = structuredClone(cur); fn(c); return c; });

  async function save() {
    if (!ed.name.trim()) { setErr('Give the routine a name.'); return; }
    if (ed.exercises.length === 0) { setErr('Add at least one exercise.'); return; }
    for (const e of ed.exercises) {
      const rest = num(e.rest);
      if (rest != null && (!Number.isInteger(rest) || rest < 0 || rest > 900)) {
        setErr(`${e.name}: rest must be a whole number of seconds between 0 and 900.`);
        return;
      }
      if (e.prog === 'none') continue;
      const step = num(e.step);
      if (step == null || step <= 0 || step > 100) {
        setErr(`${e.name}: enter a positive weight increment (up to 100).`);
        return;
      }
      const working = e.sets.filter((s) => s.set_type !== 'warmup');
      if (working.length === 0 || working.some((s) => { const r = num(s.reps); return r == null || !Number.isInteger(r) || r < 1; })) {
        setErr(`${e.name}: enter target reps for every working set to use automatic progression.`);
        return;
      }
      if (e.prog === 'double') {
        const low = num(e.repMin);
        const top = Math.max(0, ...working.map((s) => num(s.reps) ?? 0));
        if (low == null || !Number.isInteger(low) || low < 1) { setErr(`${e.name}: enter the lowest reps for the rep range.`); return; }
        if (top <= low) { setErr(`${e.name}: the reps in each set are the top of the range, so they must be higher than ${low}.`); return; }
      }
    }
    const body = {
      name: ed.name.trim(),
      weekday: ed.weekday,
      exercises: ed.exercises.map((e) => ({
        exercise_id: e.exercise_id,
        rest_seconds: num(e.rest),
        progression: e.prog === 'none' ? null : e.prog,
        progression_step: e.prog === 'none' ? null : num(e.step) ?? 2.5,
        rep_min: e.prog === 'double' ? num(e.repMin) : null,
        sets: e.sets.map((s) => ({ set_type: s.set_type, target_reps: num(s.reps), target_weight: num(s.weight) })),
      })),
    };
    setSaving(true); setErr('');
    try {
      if (ed.id) await api(`/routines/${ed.id}`, { method: 'PUT', body });
      else await api('/routines', { body });
      onClose(true);
    } catch (e) { setErr((e as Error).message); setSaving(false); }
  }

  const add = (e: Exercise) => {
    setPicking(false);
    update((d) => { d.exercises.push({ exercise_id: e.id, name: e.name, kind: e.kind, rest: '', prog: 'none', step: '2.5', repMin: '', sets: [1, 2, 3].map(() => ({ set_type: 'normal' as const, reps: '', weight: '' })) }); });
  };
  const move = (i: number, by: number) => update((d) => { const [x] = d.exercises.splice(i, 1); d.exercises.splice(i + by, 0, x); });

  return (
    <section>
      <div className="row"><button className="ghost" onClick={() => onClose(false)}>Cancel</button></div>
      <input className="title" placeholder="Routine name, e.g. Push A" value={ed.name} onChange={(e) => update((d) => { d.name = e.target.value; })} aria-label="Routine name" />

      <p className="muted">Day (optional)</p>
      <div className="chips" role="group" aria-label="Day of the week">
        {DAYS.map(([v, label]) => (
          <button key={v} className="chip" aria-pressed={ed.weekday === v} onClick={() => update((d) => { d.weekday = d.weekday === v ? null : v; })}>{label}</button>
        ))}
      </div>

      {ed.exercises.map((ex, i) => (
        <div className="card" key={ex.exercise_id + i}>
          <h3>{ex.name}</h3>
          <div className="plan-set head-row" aria-hidden="true"><span>Set</span><span>Reps</span><span>Weight</span><span /></div>
          {ex.sets.map((s, j) => (
            <div className="plan-set" key={j}>
              <button className={`n ${s.set_type === 'warmup' ? 'warm' : ''}`} aria-label={`Set ${j + 1}, ${s.set_type === 'warmup' ? 'warm-up' : 'working'}. Tap to switch`}
                onClick={() => update((d) => { d.exercises[i].sets[j].set_type = s.set_type === 'warmup' ? 'normal' : 'warmup'; })}>{s.set_type === 'warmup' ? 'W' : j + 1}</button>
              <input inputMode="numeric" placeholder="reps" value={s.reps} aria-label={`Set ${j + 1} target reps`} onChange={(e) => update((d) => { d.exercises[i].sets[j].reps = e.target.value; })} />
              <input inputMode="decimal" placeholder="optional" value={s.weight} aria-label={`Set ${j + 1} target weight`} onChange={(e) => update((d) => { d.exercises[i].sets[j].weight = e.target.value; })} />
              <button className="ghost" aria-label={`Remove set ${j + 1}`} onClick={() => update((d) => { d.exercises[i].sets.splice(j, 1); })}>✕</button>
            </div>
          ))}
          <div className="row">
            <button className="ghost" onClick={() => update((d) => { const l = d.exercises[i].sets.at(-1); d.exercises[i].sets.push({ set_type: 'normal', reps: l?.reps ?? '', weight: l?.weight ?? '' }); })}>Add set</button>
            <label className="inline">Rest <input inputMode="numeric" className="narrow" placeholder="90" value={ex.rest} aria-label="Rest seconds" onChange={(e) => update((d) => { d.exercises[i].rest = e.target.value; })} /> s</label>
          </div>
          {ex.kind === 'weights' && (
            <>
              <div className="row">
                <select value={ex.prog} aria-label="Automatic progression" onChange={(e) => update((d) => { d.exercises[i].prog = e.target.value as Prog; })}>
                  <option value="none">No automatic progression</option>
                  <option value="linear">Add weight when all reps are hit</option>
                  <option value="double">Rep range: add weight at the top</option>
                </select>
              </div>
              {ex.prog !== 'none' && (
                <div className="row">
                  <label className="inline">Add <input inputMode="decimal" className="narrow" value={ex.step} aria-label="Weight to add" onChange={(e) => update((d) => { d.exercises[i].step = e.target.value; })} /></label>
                  {ex.prog === 'double' && (
                    <label className="inline">From <input inputMode="numeric" className="narrow" value={ex.repMin} aria-label="Lowest reps in the range" onChange={(e) => update((d) => { d.exercises[i].repMin = e.target.value; })} /> reps</label>
                  )}
                </div>
              )}
              {ex.prog === 'double' && <p className="muted">Type the top of the range as the reps for each set (for example 12). When you reach it on every set, the weight goes up and the reps start again at the lowest number.</p>}
            </>
          )}
          <div className="row">
            <button className="ghost" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up">Up</button>
            <button className="ghost" disabled={i === ed.exercises.length - 1} onClick={() => move(i, 1)} aria-label="Move down">Down</button>
            <button className="ghost danger" onClick={() => update((d) => { d.exercises.splice(i, 1); })}>Remove</button>
          </div>
        </div>
      ))}

      <button className="secondary" onClick={() => setPicking(true)}>Add exercise</button>
      {err && <p className="notice">{err}</p>}
      <button className="primary" disabled={saving} onClick={save}>{saving ? 'Saving…' : 'Save routine'}</button>
      {picking && <Picker onClose={() => setPicking(false)} onPick={add} />}
    </section>
  );
}

function RoutinesView({ onEditing }: { onEditing: (editing: boolean) => void }) {
  const [routines, setRoutines] = useState<Routine[] | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [err, setErr] = useState('');
  const load = () => api<Routine[]>('/routines').then((r) => { setErr(''); setRoutines(r); }).catch((e: Error) => setErr(e.message));
  useEffect(() => { void load(); }, []);
  useEffect(() => { onEditing(Boolean(editing)); }, [editing]);

  async function remove(r: Routine) {
    if (!confirm(`Delete “${r.name}”? Past workouts stay in your history.`)) return;
    setErr('');
    try {
      await api(`/routines/${r.id}`, { method: 'DELETE' });
      void load();
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  if (editing) return <Editor initial={editing} onClose={(saved) => { setEditing(null); if (saved) void load(); }} />;
  return (
    <section>
      {err && <p className="notice" role="alert">{err}</p>}
      {routines && routines.length === 0 && (
        <Empty icon="plan" title="No routines yet">Build one and it appears on the Train tab, prefilled from your last session.</Empty>
      )}
      {routines?.map((r) => (
        <div className="card" key={r.id}>
          <h3>{r.name} {r.weekday != null && <span className="tag">{dayName(r.weekday)}</span>}</h3>
          {r.assigned_by_name && <p className="muted">Assigned by {r.assigned_by_name}</p>}
          <p className="muted">{r.exercises.map((e) => e.exercise_name).join(', ') || 'No exercises'}</p>
          <div className="row">
            <button className="ghost" onClick={() => setEditing(fromRoutine(r))}>Edit</button>
            <button className="ghost danger" onClick={() => remove(r)}>Delete</button>
          </div>
        </div>
      ))}
      <button className="primary" onClick={() => setEditing({ id: null, name: '', weekday: null, exercises: [] })}>New routine</button>
    </section>
  );
}

/** Plan: your routines, and the full exercise library with demonstrations and instructions. */
export function Plan() {
  const [view, setView] = useState<'routines' | 'library'>('routines');
  const [editing, setEditing] = useState(false);
  return (
    <section>
      {!editing && (
        <>
          <PageHead title="Plan" sub={view === 'routines' ? 'Routines you train with' : 'Learn how to do each exercise'} />
          <div className="segmented" role="tablist" aria-label="Plan sections">
            <button role="tab" aria-selected={view === 'routines'} onClick={() => setView('routines')}>Routines</button>
            <button role="tab" aria-selected={view === 'library'} onClick={() => setView('library')}>Exercises</button>
          </div>
        </>
      )}
      {view === 'routines' ? <RoutinesView onEditing={setEditing} /> : <ExerciseBrowser />}
    </section>
  );
}
