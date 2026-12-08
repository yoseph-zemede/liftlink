import { useEffect, useRef, useState } from 'react';
import { api } from './api';
import { revealAndFocus } from './ui';

export interface ExerciseRow {
  id: string; name: string; category: string | null; equipment: string | null; kind: string;
  primary_muscles: string[]; has_media: boolean;
}
export interface ExerciseDetail extends ExerciseRow {
  description: string | null; steps: string[]; instructions: string | null; secondary_muscles: string[];
  media_url: string | null; media_kind: 'video' | 'youtube' | 'image' | null;
}
interface Meta { categories: { name: string; count: number }[]; equipment: { name: string; count: number }[] }

const PAGE = 40;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const CATEGORIES = ['Chest', 'Back', 'Shoulders', 'Arms', 'Legs', 'Glutes', 'Core', 'Cardio', 'Stretching and mobility', 'Full body', 'Other'];
const KINDS: ['weights' | 'bodyweight' | 'timed' | 'cardio', string][] = [
  ['weights', 'Weights'],
  ['bodyweight', 'Bodyweight'],
  ['timed', 'Timed'],
  ['cardio', 'Cardio'],
];
const MUSCLES = [
  'traps', 'shoulders', 'chest', 'upper back', 'serratus',
  'biceps', 'triceps', 'forearms', 'abs', 'obliques',
  'lower back', 'glutes', 'quads', 'hamstrings', 'adductors',
  'hip flexors', 'calves', 'shins',
];

/** The demonstration: an embedded YouTube player, looping muted video or animation, or a clear note when there is none. */
export function MediaPlayer({ url, kind, title }: { url: string | null; kind: 'video' | 'youtube' | 'image' | null; title: string }) {
  const [failed, setFailed] = useState(false);
  if (!url || failed) {
    return <div className="media none">{failed ? 'The demonstration could not be loaded.' : 'No demonstration available for this exercise yet.'}</div>;
  }
  if (kind === 'youtube') {
    return (
      <div className="media media-yt">
        <iframe
          src={url}
          title={`${title} video`}
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
          allowFullScreen
        />
      </div>
    );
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

function CreateExerciseForm({
  initialName,
  onCreated,
  onCancel,
}: {
  initialName: string;
  onCreated: (e: ExerciseRow) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(initialName);
  const [category, setCategory] = useState('Chest');
  const [kind, setKind] = useState<'weights' | 'bodyweight' | 'timed' | 'cardio'>('weights');
  const [muscles, setMuscles] = useState<string[]>([]);
  const [equipment, setEquipment] = useState('');
  const [youtubeUrl, setYoutubeUrl] = useState('');
  const [instructions, setInstructions] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [fieldErr, setFieldErr] = useState<{ name?: string; youtube?: string }>({});
  const nameRef = useRef<HTMLInputElement>(null);
  const ytRef = useRef<HTMLInputElement>(null);

  const toggleMuscle = (m: string) =>
    setMuscles((cur) => (cur.includes(m) ? cur.filter((x) => x !== m) : cur.length >= 8 ? cur : [...cur, m]));

  async function save() {
    setErr('');
    if (!name.trim()) {
      setFieldErr({ name: 'Give the exercise a name.' });
      revealAndFocus(nameRef.current);
      return;
    }
    if (youtubeUrl.trim()) {
      try {
        const u = new URL(youtubeUrl.trim());
        if (!/^https?:$/.test(u.protocol)) throw new Error('bad');
      } catch {
        setFieldErr({ youtube: 'Enter a valid YouTube link starting with https://.' });
        revealAndFocus(ytRef.current);
        return;
      }
    }
    setFieldErr({});
    setBusy(true);
    try {
      const created = await api<ExerciseRow>('/exercises', {
        body: {
          name: name.trim(),
          category,
          kind,
          primary_muscles: muscles,
          equipment: equipment.trim() || null,
          youtube_url: youtubeUrl.trim() || null,
          instructions: instructions.trim() || null,
        },
      });
      onCreated(created);
    } catch (e) {
      const msg = (e as Error).message;
      if (/youtube/i.test(msg)) {
        setFieldErr({ youtube: msg });
        revealAndFocus(ytRef.current);
      } else {
        setErr(msg);
      }
      setBusy(false);
    }
  }

  return (
    <section>
      <div className="row" style={{ marginTop: 0 }}>
        <button className="ghost" onClick={onCancel}>Cancel</button>
      </div>
      <h2>Create custom exercise</h2>
      <p className="muted">Saved to your library so you can use it in routines and workouts.</p>

      <label className="field">
        <span>Exercise name</span>
        <input
          ref={nameRef}
          className={fieldErr.name ? 'input-err' : undefined}
          aria-invalid={Boolean(fieldErr.name)}
          value={name}
          maxLength={80}
          placeholder="For example, Cable Chest Fly"
          onChange={(e) => {
            setName(e.target.value);
            if (fieldErr.name && e.target.value.trim()) setFieldErr((cur) => ({ ...cur, name: undefined }));
          }}
        />
        {fieldErr.name && <p className="field-err" role="alert">{fieldErr.name}</p>}
      </label>

      <div className="two">
        <label className="field half">
          <span>Category</span>
          <select value={category} onChange={(e) => setCategory(e.target.value)}>
            {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </label>
        <label className="field half">
          <span>Type</span>
          <select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
            {KINDS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
          </select>
        </label>
      </div>

      <label className="field">
        <span>Equipment (optional)</span>
        <input value={equipment} maxLength={40} placeholder="For example, barbell, dumbbell, machine" onChange={(e) => setEquipment(e.target.value)} />
      </label>

      <label className="field">
        <span>YouTube video link (optional)</span>
        <input
          ref={ytRef}
          type="url"
          className={fieldErr.youtube ? 'input-err' : undefined}
          aria-invalid={Boolean(fieldErr.youtube)}
          value={youtubeUrl}
          maxLength={500}
          placeholder="https://youtube.com/watch?v=..."
          onChange={(e) => {
            setYoutubeUrl(e.target.value);
            if (fieldErr.youtube) setFieldErr((cur) => ({ ...cur, youtube: undefined }));
          }}
        />
        {fieldErr.youtube
          ? <p className="field-err" role="alert">{fieldErr.youtube}</p>
          : <p className="hint">Plays inside the app when viewing this exercise.</p>}
      </label>

      <div className="field">
        <span>Main muscles worked (optional)</span>
        <div className="chips wrap" role="group" aria-label="Main muscles worked">
          {MUSCLES.map((m) => (
            <button key={m} type="button" className="chip" aria-pressed={muscles.includes(m)} onClick={() => toggleMuscle(m)}>
              {cap(m)}
            </button>
          ))}
        </div>
      </div>

      <label className="field">
        <span>Instructions (optional)</span>
        <textarea value={instructions} maxLength={4000} placeholder="Cues or setup steps" onChange={(e) => setInstructions(e.target.value)} />
      </label>

      {err && <p className="notice" role="alert">{err}</p>}
      <button className="primary" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save exercise'}</button>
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
  const [creating, setCreating] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const [err, setErr] = useState('');

  useEffect(() => { api<Meta>('/exercises/meta').then(setMeta).catch(() => undefined); }, [reloadTick]);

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
  }, [q, category, equipment, reloadTick]);

  async function loadMore() {
    setLoading(true);
    try { const rows = await query(items.length); setItems((cur) => [...cur, ...rows]); setMore(rows.length === PAGE); }
    catch (e) { setErr((e as Error).message); }
    setLoading(false);
  }

  if (creating) {
    return (
      <CreateExerciseForm
        initialName={q.trim()}
        onCancel={() => setCreating(false)}
        onCreated={(created) => {
          setCreating(false);
          setReloadTick((t) => t + 1);
          if (onPick) onPick(created);
          else setOpen(created.id);
        }}
      />
    );
  }

  if (open) return <ExerciseDetailView id={open} onBack={() => setOpen(null)} onAdd={onPick ? (e) => { setOpen(null); onPick(e); } : undefined} />;

  return (
    <div>
      <div className="library-top">
        <input type="search" placeholder="Search by name, muscle or equipment" value={q} aria-label="Search exercises" onChange={(e) => setQ(e.target.value)} />
        <button type="button" className="plus-btn" aria-label="Create custom exercise" title="Create custom exercise" onClick={() => setCreating(true)}>+</button>
      </div>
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
        <div className="empty">
          <h3>No exercises found</h3>
          <p>Try a different word, clear the filters, or add it as your own exercise.</p>
          <button className="primary fit" style={{ marginTop: 14 }} onClick={() => setCreating(true)}>
            {q.trim() ? `Create “${q.trim()}”` : 'Create custom exercise'}
          </button>
        </div>
      )}
      {more && <button className="secondary" disabled={loading} onClick={loadMore}>{loading ? 'Loading…' : 'Show more'}</button>}
      {loading && items.length === 0 && <p className="muted">Loading…</p>}
    </div>
  );
}
