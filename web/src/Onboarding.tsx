import { useState } from 'react';
import { api } from './api';
import type { Unit } from './plates';
import type { User } from './types';

type Role = 'member' | 'trainer';

/** First run: who you are (member or trainer), where you train, and your unit. Nothing else is shown until this is done. */
export function Onboarding({ name, onDone }: { name: string; onDone: (user: User) => void }) {
  const [step, setStep] = useState<1 | 2>(1);
  const [role, setRole] = useState<Role | null>(null);
  const [gym, setGym] = useState('');
  const [location, setLocation] = useState('');
  const [unit, setUnit] = useState<Unit>('kg');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const gymOk = gym.trim().length >= 2;
  const locationOk = location.trim().length >= 2;

  async function finish() {
    setBusy(true); setErr('');
    try {
      const user = await api<User>('/onboarding', { body: { is_trainer: role === 'trainer', gym_name: gym, location, unit } });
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
            <h1 className="page-title">Where do you train?</h1>
            <p className="page-sub">{role === 'trainer' ? 'Your clients see this next to your name.' : 'Your trainer, if you have one, sees this next to your name.'}</p>
          </header>
          <label className="field">
            <span>Gym name</span>
            <input value={gym} maxLength={80} autoComplete="organization" placeholder="For example, Iron Temple Gym" onChange={(e) => setGym(e.target.value)} />
          </label>
          <label className="field">
            <span>Location</span>
            <input value={location} maxLength={80} autoComplete="address-level2" placeholder="For example, Bole, Addis Ababa" onChange={(e) => setLocation(e.target.value)} />
            <p className="hint">A city or neighbourhood is enough.</p>
          </label>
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
          <button className="primary" disabled={busy || !gymOk || !locationOk} onClick={finish}>{busy ? 'Saving…' : 'Start training'}</button>
          <button className="ghost" disabled={busy} onClick={() => setStep(1)}>Back</button>
        </>
      )}
    </main>
  );
}
