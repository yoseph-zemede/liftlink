import { useEffect, useState } from 'react';
import { api } from './api';

interface Summary { id: string; name: string; started_at: string; exercise_count: number; volume: number; pr_count: number; deload?: boolean }
interface Detail {
  id: string; name: string; started_at: string; ended_at: string;
  exercises: { id: string; name: string; sets: { set_number: number; weight: number | null; reps: number | null; seconds: number | null; set_type: string; completed: boolean }[] }[];
  comments: { id: string; body: string; author_name: string; created_at: string }[];
}

const fmtDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });

export function WorkoutDetail({ id, onBack, onDeleted }: { id: string; onBack: () => void; onDeleted?: () => void }) {
  const [d, setD] = useState<Detail | null>(null);
  const [text, setText] = useState('');
  const [err, setErr] = useState('');
  const [commentErr, setCommentErr] = useState('');
  const load = () => api<Detail>(`/workouts/${id}`).then(setD).catch((e: Error) => setErr(e.message));
  useEffect(() => { void load(); }, [id]);

  async function send() {
    if (!text.trim()) { setCommentErr('Write a comment first.'); return; }
    setCommentErr('');
    try { await api(`/workouts/${id}/comments`, { body: { body: text } }); setText(''); await load(); }
    catch (e) { setCommentErr((e as Error).message); }
  }

  async function remove() {
    if (!confirm('Delete this workout? This cannot be undone.')) return;
    setErr('');
    try {
      await api(`/workouts/${id}`, { method: 'DELETE' });
      onDeleted?.();
    } catch (e) { setErr((e as Error).message); }
  }

  if (err && !d) return <section><button className="ghost" onClick={onBack}>Back</button><p className="notice" role="alert">{err}</p></section>;
  if (!d) return <section><p className="muted">Loading…</p></section>;
  return (
    <section>
      <button className="ghost" onClick={onBack}>Back</button>
      <h2 style={{ marginTop: 8 }}>{d.name}</h2>
      <p className="muted">{fmtDate(d.started_at)}</p>
      {err && <p className="notice" role="alert">{err}</p>}
      {d.exercises.map((e) => (
        <div className="card" key={e.id}>
          <h3>{e.name}</h3>
          {e.sets.map((s) => (
            <p className="line" key={s.set_number}>
              <span className="n">{s.set_number}</span>
              {s.weight != null ? `${s.weight} × ` : ''}{s.reps ?? (s.seconds != null ? `${s.seconds}s` : '–')}{s.set_type === 'warmup' ? ' (warm-up)' : ''}
            </p>
          ))}
        </div>
      ))}
      <h3>Comments</h3>
      {d.comments.length === 0 && <p className="muted">No comments yet.</p>}
      {d.comments.map((c) => <p key={c.id} className="comment"><strong>{c.author_name}</strong> {c.body}</p>)}
      <div className="row">
        <input
          className={commentErr ? 'input-err' : undefined}
          value={text}
          placeholder="Write a comment"
          onChange={(e) => {
            setText(e.target.value);
            if (commentErr) setCommentErr('');
          }}
        />
        <button className="secondary" onClick={send}>Send</button>
      </div>
      {commentErr && <p className="field-err" role="alert">{commentErr}</p>}
      {onDeleted && <button className="ghost danger" onClick={remove}>Delete workout</button>}
    </section>
  );
}

export function WorkoutList({ path, empty, readOnly }: { path: string; empty: string; readOnly?: boolean }) {
  const [items, setItems] = useState<Summary[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [err, setErr] = useState('');
  const load = () => api<Summary[]>(path).then(setItems).catch((e: Error) => setErr(e.message));
  useEffect(() => { void load(); }, [path]);

  if (open) {
    return (
      <WorkoutDetail
        id={open}
        onBack={() => setOpen(null)}
        onDeleted={readOnly ? undefined : () => { setOpen(null); void load(); }}
      />
    );
  }
  if (err) return <p className="notice" role="alert">{err}</p>;
  if (!items) return <p className="muted">Loading…</p>;
  if (items.length === 0) return <p className="muted pad">{empty}</p>;
  return (
    <ul className="list">
      {items.map((w) => (
        <li key={w.id}>
          <button className="item" onClick={() => setOpen(w.id)}>
            <span className="grow">
              <strong>{w.name} {w.deload && <span className="tag">Deload</span>}</strong>
              <span className="muted">
                {fmtDate(w.started_at)}, {w.exercise_count} {w.exercise_count === 1 ? 'exercise' : 'exercises'}, {Math.round(w.volume).toLocaleString()} lifted
                {w.pr_count ? `, ${w.pr_count} ${w.pr_count > 1 ? 'records' : 'record'}` : ''}
              </span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
