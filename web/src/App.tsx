import { useEffect, useState } from 'react';
import { api, tg } from './api';
import { Workout } from './Workout';
import { WorkoutList } from './History';
import { Coach } from './Coach';

interface Me { user: { first_name: string; unit: string }; clients: number; trainers: number; startParam: string | null }
type Tab = 'train' | 'history' | 'coach';

export function App() {
  const [me, setMe] = useState<Me | null>(null);
  const [err, setErr] = useState('');
  const startParam = tg?.initDataUnsafe.start_param ?? null;
  const [tab, setTab] = useState<Tab>(startParam?.startsWith('invite_') ? 'coach' : 'train');

  useEffect(() => { api<Me>('/me').then(setMe).catch((e: Error) => setErr(e.message)); }, []);

  if (err) return <main><p className="notice">{err}</p><p className="muted">Open this app from Telegram, or set VITE_DEV_USER for local testing.</p></main>;
  if (!me) return <main><p className="muted">Loading…</p></main>;

  const tabs: [Tab, string][] = [['train', 'Train'], ['history', 'History'], ['coach', 'Coach']];
  return (
    <>
      <main>
        {tab === 'train' && <Workout unit={me.user.unit} />}
        {tab === 'history' && <section><h2>History</h2><WorkoutList path="/workouts" empty="No workouts yet. Finish one and it shows up here." /></section>}
        {tab === 'coach' && <Coach startParam={startParam} />}
      </main>
      <nav>
        {tabs.map(([key, label]) => (
          <button key={key} aria-current={tab === key} onClick={() => setTab(key)}>{label}</button>
        ))}
      </nav>
    </>
  );
}
