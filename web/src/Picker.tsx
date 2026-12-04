import { useEffect, useState } from 'react';
import { api } from './api';

export interface Exercise { id: string; name: string; kind: string; primary_muscles: string[] }

const MUSCLES = ['chest', 'back', 'lats', 'shoulders', 'biceps', 'triceps', 'quads', 'hamstrings', 'glutes', 'calves', 'core'];

/** Full-screen exercise search with a muscle filter. */
export function Picker({ onPick, onClose }: { onPick: (e: Exercise) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [muscle, setMuscle] = useState('');
  const [items, setItems] = useState<Exercise[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    const t = setTimeout(() => {
      const params = new URLSearchParams();
      if (q) params.set('q', q);
      if (muscle) params.set('muscle', muscle);
      api<Exercise[]>(`/exercises?${params}`).then(setItems).catch(() => setItems([])).finally(() => setLoading(false));
    }, 150);
    return () => clearTimeout(t);
  }, [q, muscle]);

  return (
    <div className="sheet" role="dialog" aria-label="Choose an exercise">
      <div className="row">
        <input autoFocus placeholder="Search exercises" value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="ghost" onClick={onClose}>Close</button>
      </div>
      <div className="chips" role="group" aria-label="Filter by muscle">
        {MUSCLES.map((m) => (
          <button key={m} className="chip" aria-pressed={muscle === m} onClick={() => setMuscle(muscle === m ? '' : m)}>{m}</button>
        ))}
      </div>
      <ul className="list">
        {items.map((e) => (
          <li key={e.id}>
            <button className="item" onClick={() => onPick(e)}>
              <span className="grow"><strong>{e.name}</strong><span className="muted">{e.primary_muscles.join(', ')}</span></span>
            </button>
          </li>
        ))}
        {!loading && items.length === 0 && <li className="muted pad" style={{ padding: 16 }}>No exercises match.</li>}
      </ul>
    </div>
  );
}
