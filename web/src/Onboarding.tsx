import { useState } from 'react';
import { api } from './api';
import type { Unit } from './plates';
import type { User } from './types';

type Role = 'member' | 'trainer';

/** First run: who you are (member or trainer) and your weight unit. Nothing else is shown until this is done. */
export function Onboarding({ name, onDone }: { name: string; onDone: (user: User) => void }) {
  const [step, setStep] = useState<1 | 2>(1);
  const [role, setRole] = useState<Role | null>(null);
  const [unit, setUnit] = useState<Unit>('kg');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  async function finish() {
    setBusy(true); setErr('');
    try {
      const user = await api<User>('/onboarding', { body: { is_trainer: role === 'trainer', unit } });
      onDone(user);
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  }

  return (
    <main className="onboard">
      <div className="steps" role="img" aria-label={`Step ${step} of 2`}>
        <span className="on" /><span className={step === 2 ? 'on' : ''} />
      </div>

      {step === 1 && (
        <>
          <header className="page-head">
            <h1 className="page-title">Welcome, {name}</h1>
            <p className="page-sub">How will you use LiftLink?</p>
          </header>
          <div role="radiogroup" aria-label="How will you use LiftLink?">
            <button className="choice" role="radio" aria-checked={role === 'member'} onClick={() => setRole('member')}>
              <strong>I am here to train</strong>
              <span>Log workouts, follow plans and track your progress. You can share it with a trainer if you want.</span>
            </button>
            <button className="choice" role="radio" aria-checked={role === 'trainer'} onClick={() => setRole('trainer')}>
              <strong>I am a trainer</strong>
              <span>Invite clients, assign routines and follow their progress. You can train yourself too.</span>
            </button>
          </div>
          <p className="hint">Not sure yet? Choose the first one. You can become a trainer any time in Settings.</p>
          <div className="spacer" />
          <button className="primary" disabled={!role} onClick={() => setStep(2)}>Continue</button>
        </>
      )}

      {step === 2 && (
        <>
          <header className="page-head">
            <h1 className="page-title">Set your weight unit</h1>
            <p className="page-sub">You can change this and all other preferences anytime in Settings.</p>
          </header>
          <div className="field">
            <span>Weight unit</span>
            <div className="segmented" role="group" aria-label="Weight unit">
              {(['kg', 'lb'] as Unit[]).map((u) => (
                <button key={u} className="seg" aria-pressed={unit === u} onClick={() => setUnit(u)}>{u}</button>
              ))}
            </div>
            <p className="hint">Pick the unit you will log in. It labels your weights and does not convert them later.</p>
          </div>
          {err && <p className="notice" role="alert">{err}</p>}
          <div className="spacer" />
          <button className="primary" disabled={busy} onClick={finish}>{busy ? 'Saving…' : 'Start training'}</button>
          <button className="ghost" disabled={busy} onClick={() => setStep(1)}>Back</button>
        </>
      )}
    </main>
  );
}
