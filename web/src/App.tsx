import { useEffect, useState } from 'react';
import { api, tg } from './api';
import { Workout } from './Workout';
import { Plan } from './Plan';
import { Progress } from './Progress';
import { Coach } from './Coach';
import { Settings } from './Settings';
import type { Unit } from './plates';

interface Me { user: { first_name: string; unit: Unit }; clients: number; trainers: number; startParam: string | null }
type Tab = 'train' | 'plan' | 'progress' | 'coach' | 'settings';

function Diagnostics({ err }: { err: string }) {
  const [health, setHealth] = useState('checking…');
  useEffect(() => {
    fetch('/api/health')
      .then(async (r) => setHealth(`${r.status} ${(await r.text()).slice(0, 400)}`))
      .catch((e: Error) => setHealth(`could not reach the server (${e.message})`));
  }, []);
  const inTelegram = Boolean(tg?.initData);
  return (
    <main>
      <h2>Could not sign in</h2>
      <p className="notice">{err}</p>
      {!inTelegram ? (
        <p>
          This page was not opened as a Telegram Mini App, so there is no sign-in data. Open it from Telegram using your
          bot's Mini App link (t.me/your_bot/short_name) instead of the website address.
        </p>
      ) : (
        <p>Telegram sign-in data was sent, but the server did not accept it. See the details below.</p>
      )}
      <p className="muted">
        Opened inside Telegram: {inTelegram ? 'yes' : 'no'}
        <br />
        Server health check: {health}
      </p>
    </main>
  );
}

export function App() {
  const [me, setMe] = useState<Me | null>(null);
  const [err, setErr] = useState('');
  const startParam = tg?.initDataUnsafe.start_param ?? null;
  const [tab, setTab] = useState<Tab>(startParam?.startsWith('invite_') ? 'coach' : 'train');

  useEffect(() => { api<Me>('/me').then(setMe).catch((e: Error) => setErr(e.message)); }, []);

  if (err) return <Diagnostics err={err} />;
  if (!me) return <main><p className="muted">Loading…</p></main>;

  const tabs: [Tab, string][] = [['train', 'Train'], ['plan', 'Plan'], ['progress', 'Progress'], ['coach', 'Coach'], ['settings', 'Settings']];
  return (
    <>
      <main>
        {tab === 'train' && <Workout unit={me.user.unit} />}
        {tab === 'plan' && <Plan />}
        {tab === 'progress' && <Progress unit={me.user.unit} />}
        {tab === 'coach' && <Coach startParam={startParam} />}
        {tab === 'settings' && <Settings unit={me.user.unit} onUnit={(unit) => setMe({ ...me, user: { ...me.user, unit } })} />}
      </main>
      <nav>
        {tabs.map(([key, label]) => (
          <button key={key} aria-current={tab === key} onClick={() => setTab(key)}>{label}</button>
        ))}
      </nav>
    </>
  );
}
