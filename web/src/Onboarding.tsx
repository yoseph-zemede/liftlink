import { useState } from 'react';
import { api } from './api';
import type { Unit } from './plates';
import type { User } from './types';

/** First run: sets the user's weight unit (everyone starts as a trainee by default). */
export function Onboarding({ name, onDone }: { name: string; onDone: (user: User) => void }) {
  const [unit, setUnit] = useState<Unit>('kg');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  async function finish() {
    setBusy(true); setErr('');
    try {
      const user = await api<User>('/onboarding', { body: { is_trainer: false, unit } });
      onDone(user);
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  }

  return (
    <main className="onboard">
      <header className="page-head">
        <h1 className="page-title">Welcome, {name}</h1>
        <p className="page-sub">Choose your weight unit to get started. You can find a coach or turn on trainer mode anytime in Settings.</p>
      </header>
      <div className="field">
        <span>Weight unit</span>
        <div className="segmented" role="group" aria-label="Weight unit">
          {(['kg', 'lb'] as Unit[]).map((u) => (
            <button key={u} type="button" className="seg" aria-pressed={unit === u} onClick={() => setUnit(u)}>{u}</button>
          ))}
        </div>
        <p className="hint">Pick the unit you will log in. You can change this anytime in Settings.</p>
      </div>
      {err && <p className="notice" role="alert">{err}</p>}
      <div className="spacer" />
      <button className="primary" disabled={busy} onClick={finish}>{busy ? 'Saving…' : 'Start training'}</button>
    </main>
  );
}
