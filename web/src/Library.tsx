import { useEffect, useState } from 'react';
import { api } from './api';

export interface ExerciseRow {
  id: string; name: string; category: string | null; equipment: string | null; kind: string;
  primary_muscles: string[]; has_media: boolean;
}
interface ExerciseDetail extends ExerciseRow {
  description: string | null; steps: string[]; instructions: string | null; secondary_muscles: string[];
  media_url: string | null; media_kind: 'video' | 'image' | null;
}
interface Meta { categories: { name: string; count: number }[]; equipment: { name: string; count: number }[] }

const PAGE = 40;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The demonstration: a looping muted video or animation, or a clear note when there is none. */
export function MediaPlayer({ url, kind, title }: { url: string | null; kind: 'video' | 'image' | null; title: string }) {
  const [failed, setFailed] = useState(false);
  if (!url || failed) {
    return <div className="media none">{failed ? 'The demonstration could not be loaded.' : 'No demonstration available for this exercise yet.'}</div>;
  }
  return (
    <div className="media">
      {kind === 'video' ? (
        <video src={url} autoPlay loop muted playsInline controls preload="metadata" aria-label={`${title} demonstration`} onError={() => setFailed(true)} />
      ) : (
        <img src={url} alt={`${title} demonstration`} loading="lazy" onError={() => setFailed(true)} />
      )}
    </div>
  );
}

export function ExerciseDetailView({ id, onBack, onAdd }: { id: string; onBack: () => void; onAdd?: (e: ExerciseRow) => void }) {
  const [d, setD] = useState<ExerciseDetail | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => { api<ExerciseDetail>(`/exercises/${id}`).then(setD).catch((e: Error) => setErr(e.message)); }, [id]);

  if (err) return <section><button className="ghost" onClick={onBack}>Back</button><p className="notice" role="alert">{err}</p></section>;
  if (!d) return <section><p className="muted">Loading…</p></section>;
  const hasHowTo = d.steps.length > 0 || d.instructions;
  return (
    <section>
      <button className="ghost" onClick={onBack}>Back</button>
      <h2 style={{ marginTop: 6 }}>{d.name}</h2>
      <p className="chips-inline">
        {d.category && <span className="tag">{d.category}</span>}
        {d.equipment && <span className="tag plain">{cap(d.equipment)}</span>}
      </p>
      <MediaPlayer url={d.media_url} kind={d.media_kind} title={d.name} />
      {d.description && <p className="lead">{d.description}</p>}
      <h3>How to do it</h3>
      {d.steps.length > 0 && <ol className="steps-list">{d.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>}
      {d.instructions && <p>{d.instructions}</p>}
      {!hasHowTo && <p className="muted">No instructions have been added for this exercise yet.</p>}
      {(d.primary_muscles.length > 0 || d.secondary_muscles.length > 0) && (
        <>
          <h3>Muscles worked</h3>
          <p className="chips-inline">
            {d.primary_muscles.map((m) => <span key={m} className="tag">{cap(m)}</span>)}
            {d.secondary_muscles.map((m) => <span key={m} className="tag plain">{cap(m)}</span>)}
          </p>
          {d.secondary_muscles.length > 0 && <p className="hint">Filled tags are the main muscles, outlined tags help.</p>}
        </>
      )}
      {onAdd && <button className="primary" onClick={() => onAdd(d)}>Add this exercise</button>}
    </section>
  );
}

/**
 * Browse and search the whole library by category, equipment and name. With `onPick`, tapping an exercise adds it
 * (and a small Info button opens the details); without it, tapping opens the details.
 */
export function ExerciseBrowser({ onPick }: { onPick?: (e: ExerciseRow) => void }) {
  const [meta, setMeta] = useState<Meta | null>(null);
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('');
  const [equipment, setEquipment] = useState('');
  const [items, setItems] = useState<ExerciseRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [more, setMore] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [err, setErr] = useState('');

  useEffect(() => { api<Meta>('/exercises/meta').then(setMeta).catch(() => undefined); }, []);

  const query = (offset: number) => {
    const p = new URLSearchParams({ limit: String(PAGE), offset: String(offset) });
    if (q.trim()) p.set('q', q.trim());
    if (category) p.set('category', category);
    if (equipment) p.set('equipment', equipment);
    return api<ExerciseRow[]>(`/exercises?${p}`);
  };

  useEffect(() => {
    setLoading(true); setErr('');
    const t = setTimeout(() => {
      query(0).then((rows) => { setItems(rows); setMore(rows.length === PAGE); }).catch((e: Error) => { setErr(e.message); setItems([]); }).finally(() => setLoading(false));
    }, 200);
    return () => clearTimeout(t);
  }, [q, category, equipment]);

  async function loadMore() {
    setLoading(true);
    try { const rows = await query(items.length); setItems((cur) => [...cur, ...rows]); setMore(rows.length === PAGE); }
    catch (e) { setErr((e as Error).message); }
    setLoading(false);
  }

  if (open) return <ExerciseDetailView id={open} onBack={() => setOpen(null)} onAdd={onPick ? (e) => { setOpen(null); onPick(e); } : undefined} />;

  return (
    <div>
      <input type="search" placeholder="Search by name, muscle or equipment" value={q} aria-label="Search exercises" onChange={(e) => setQ(e.target.value)} />
      <div className="chips" role="group" aria-label="Category">
        <button className="chip" aria-pressed={category === ''} onClick={() => setCategory('')}>All</button>
        {meta?.categories.map((c) => (
          <button key={c.name} className="chip" aria-pressed={category === c.name} onClick={() => setCategory(category === c.name ? '' : c.name)}>{c.name}</button>
        ))}
      </div>
      {meta && meta.equipment.length > 1 && (
        <select value={equipment} aria-label="Equipment" onChange={(e) => setEquipment(e.target.value)} style={{ width: '100%', marginBottom: 8 }}>
          <option value="">Any equipment</option>
          {meta.equipment.map((e) => <option key={e.name} value={e.name}>{cap(e.name)}</option>)}
        </select>
      )}
      {err && <p className="notice" role="alert">{err}</p>}
      {items.length > 0 && (
        <ul className="list">
          {items.map((e) => (
            <li key={e.id} className={onPick ? 'pick-row' : undefined}>
              <button className={`item${onPick ? ' no-chevron' : ''}`} onClick={() => (onPick ? onPick(e) : setOpen(e.id))}>
                <span className="grow">
                  <strong>{e.name}</strong>
                  <span className="muted">{[e.category, e.equipment && cap(e.equipment)].filter(Boolean).join(', ') || e.primary_muscles.join(', ')}</span>
                </span>
                {e.has_media && !onPick && <span className="tag">Demo</span>}
              </button>
              {onPick && <button className="info" aria-label={`Details for ${e.name}`} onClick={() => setOpen(e.id)}>Info</button>}
            </li>
          ))}
        </ul>
      )}
      {!loading && items.length === 0 && !err && (
        <div className="empty"><h3>No exercises found</h3><p>Try a different word, or clear the filters.</p></div>
      )}
      {more && <button className="secondary" disabled={loading} onClick={loadMore}>{loading ? 'Loading…' : 'Show more'}</button>}
      {loading && items.length === 0 && <p className="muted">Loading…</p>}
    </div>
  );
}
