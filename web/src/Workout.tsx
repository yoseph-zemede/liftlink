import { useEffect, useState } from 'react';
import { api, haptic } from './api';
import { flushPending, loadDraft, newDraft, pendingCount, queueWorkout, saveDraft, toPayload, type Draft, type Pr } from './store';

interface Exercise { id: string; name: string; kind: string; primary_muscles: string[] }

function Picker({ onPick, onClose }: { onPick: (e: Exercise) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [items, setItems] = useState<Exercise[]>([]);
  useEffect(() => {
    const t = setTimeout(() => api<Exercise[]>(`/exercises?q=${encodeURIComponent(q)}`).then(setItems).catch(() => setItems([])), 150);
    return () => clearTimeout(t);
  }, [q]);
  return (
    <div className="sheet">
      <div className="row">
        <input autoFocus placeholder="Search exercises" value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="ghost" onClick={onClose}>Close</button>
      </div>
      <ul className="list">
        {items.map((e) => (
          <li key={e.id}>
            <button className="item" onClick={() => onPick(e)}>
              <strong>{e.name}</strong>
              <span className="muted">{e.primary_muscles.join(', ')}</span>
            </button>
          </li>
        ))}
        {items.length === 0 && <li className="muted pad">No exercises match “{q}”.</li>}
      </ul>
    </div>
  );
}

export function Workout({ unit }: { unit: string }) {
  const [draft, setDraft] = useState<Draft | null>(loadDraft);
  const [picking, setPicking] = useState(false);
  const [prs, setPrs] = useState<Pr[]>([]);
  const [status, setStatus] = useState('');

  useEffect(() => saveDraft(draft), [draft]);
  useEffect(() => { if (pendingCount()) void flushPending().then((r) => r.prs.length && setPrs(r.prs)); }, []);

  const update = (fn: (d: Draft) => void) =>
    setDraft((d) => { if (!d) return d; const c = structuredClone(d); fn(c); return c; });

  async function finish() {
    if (!draft) return;
    const payload = toPayload(draft);
    if (payload.exercises.length === 0) { setStatus('Mark at least one set as done first.'); return; }
    queueWorkout(payload);
    setDraft(null);
    setStatus('Saving…');
    const r = await flushPending();
    haptic('success');
    setPrs(r.prs);
    setStatus(pendingCount() ? 'Saved on this device. It will sync when you are back online.' : 'Workout saved.');
  }

  if (!draft) {
    return (
      <section>
        {status && <p className="notice">{status}</p>}
        {prs.length > 0 && <p className="notice pr">New records: {prs.length}. Nice work.</p>}
        <button className="primary" onClick={() => { setStatus(''); setPrs([]); setDraft(newDraft()); }}>Start workout</button>
        <p className="muted">Routines and assigned programs arrive in the next step. For now, build the session as you go.</p>
      </section>
    );
  }

  return (
    <section>
      <input className="title" value={draft.name} onChange={(e) => update((d) => { d.name = e.target.value; })} aria-label="Workout name" />
      {draft.exercises.map((ex, i) => (
        <div className="card" key={ex.exercise_id + i}>
          <h3>{ex.name}</h3>
          {ex.sets.map((s, j) => (
            <div className={`set ${s.done ? 'done' : ''}`} key={j}>
              <span className="n">{j + 1}</span>
              <input inputMode="decimal" placeholder={unit} value={s.weight} aria-label={`Set ${j + 1} weight`}
                onChange={(e) => update((d) => { d.exercises[i].sets[j].weight = e.target.value; })} />
              <input inputMode="numeric" placeholder="reps" value={s.reps} aria-label={`Set ${j + 1} reps`}
                onChange={(e) => update((d) => { d.exercises[i].sets[j].reps = e.target.value; })} />
              <button className="check" aria-pressed={s.done} aria-label={s.done ? 'Undo set' : 'Complete set'}
                onClick={() => { haptic(); update((d) => { d.exercises[i].sets[j].done = !s.done; }); }}>
                {s.done ? '✓' : ''}
              </button>
            </div>
          ))}
          <div className="row">
            <button className="ghost" onClick={() => update((d) => {
              const last = d.exercises[i].sets.at(-1);
              d.exercises[i].sets.push({ weight: last?.weight ?? '', reps: last?.reps ?? '', done: false });
            })}>Add set</button>
            <button className="ghost" onClick={() => update((d) => { d.exercises.splice(i, 1); })}>Remove</button>
          </div>
        </div>
      ))}
      <button className="secondary" onClick={() => setPicking(true)}>Add exercise</button>
      {status && <p className="notice">{status}</p>}
      <button className="primary" onClick={finish}>Finish workout</button>
      <button className="ghost danger" onClick={() => setDraft(null)}>Discard workout</button>
      {picking && (
        <Picker onClose={() => setPicking(false)} onPick={(e) => {
          update((d) => { d.exercises.push({ exercise_id: e.id, name: e.name, kind: e.kind, sets: [{ weight: '', reps: '', done: false }] }); });
          setPicking(false);
        }} />
      )}
    </section>
  );
}
