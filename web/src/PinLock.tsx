import { useEffect, useState } from 'react';
import { api, haptic } from './api';
import { UserAvatar } from './Photos';
import type { User } from './types';

function PinPad({
  title,
  sub,
  busy,
  err,
  onComplete,
}: {
  title: string;
  sub?: string;
  busy?: boolean;
  err?: string;
  onComplete: (pin: string) => void;
}) {
  const [digits, setDigits] = useState('');

  useEffect(() => {
    if (err) setDigits('');
  }, [err]);

  useEffect(() => {
    setDigits('');
  }, [title]);

  const push = (d: string) => {
    if (busy) return;
    haptic();
    setDigits((cur) => {
      if (cur.length >= 4) return cur;
      const next = cur + d;
      if (next.length === 4) setTimeout(() => onComplete(next), 60);
      return next;
    });
  };
  const back = () => {
    if (busy) return;
    haptic();
    setDigits((cur) => cur.slice(0, -1));
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (/^\d$/.test(e.key)) push(e.key);
      else if (e.key === 'Backspace') back();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, title]);

  return (
    <div className="pin-box">
      <h2>{title}</h2>
      {sub && <p className="muted">{sub}</p>}
      <div className="pin-dots" role="status" aria-label={`${digits.length} of 4 digits entered`}>
        {[0, 1, 2, 3].map((i) => (
          <span key={i} className={`pin-dot${i < digits.length ? ' on' : ''}`} />
        ))}
      </div>
      {err && <p className="notice" role="alert">{err}</p>}
      <div className="pin-pad">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
          <button key={d} type="button" className="pin-key" disabled={busy} onClick={() => push(d)}>{d}</button>
        ))}
        <button type="button" className="pin-key pin-fn" disabled={busy || digits.length === 0} onClick={() => setDigits('')}>Clear</button>
        <button type="button" className="pin-key" disabled={busy} onClick={() => push('0')}>0</button>
        <button type="button" className="pin-key pin-fn" disabled={busy || digits.length === 0} aria-label="Backspace" onClick={back}>⌫</button>
      </div>
    </div>
  );
}

/** Full-screen PIN lock shown when the user opens the app with a PIN configured. */
export function PinLock({ user, onUnlock }: { user: User; onUnlock: () => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  async function verify(pin: string) {
    setBusy(true); setErr('');
    try {
      await api('/me/pin/verify', { body: { pin } });
      haptic('success');
      onUnlock();
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <main className="pin-screen">
      <div className="pin-head">
        <UserAvatar id={user.id} name={user.first_name} has={user.has_photo} version={user.photo_updated_at} large />
        <p className="muted" style={{ marginTop: 10 }}>{user.first_name}</p>
      </div>
      <PinPad title="Enter PIN" sub="LiftLink is locked" busy={busy} err={err} onComplete={verify} />
    </main>
  );
}

export type PinMode = 'set' | 'change' | 'remove';

/** Modal sheet for setting, changing, or removing the 4-digit app PIN. */
export function PinSheet({
  mode,
  onDone,
  onClose,
}: {
  mode: PinMode;
  onDone: (hasPin: boolean, message: string) => void;
  onClose: () => void;
}) {
  const [step, setStep] = useState<'current' | 'new' | 'confirm'>(mode === 'set' ? 'new' : 'current');
  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  async function handlePin(pin: string) {
    setErr('');
    if (step === 'current') {
      setBusy(true);
      try {
        if (mode === 'remove') {
          await api('/me/pin/remove', { body: { current_pin: pin } });
          haptic('success');
          onDone(false, 'PIN removed');
          return;
        }
        await api('/me/pin/verify', { body: { pin } });
        setCurrentPin(pin);
        setStep('new');
      } catch (e) {
        setErr((e as Error).message);
      } finally {
        setBusy(false);
      }
      return;
    }

    if (step === 'new') {
      setNewPin(pin);
      setStep('confirm');
      return;
    }

    if (pin !== newPin) {
      setErr('PINs did not match. Try again.');
      setNewPin('');
      setStep('new');
      return;
    }

    setBusy(true);
    try {
      await api('/me/pin', {
        method: 'PUT',
        body: mode === 'change' ? { pin, current_pin: currentPin } : { pin },
      });
      haptic('success');
      onDone(true, mode === 'change' ? 'PIN changed' : 'PIN set');
    } catch (e) {
      setErr((e as Error).message);
      setStep(mode === 'change' ? 'current' : 'new');
    } finally {
      setBusy(false);
    }
  }

  const title = step === 'current'
    ? 'Enter current PIN'
    : step === 'new'
      ? (mode === 'change' ? 'Enter new PIN' : 'Choose a 4-digit PIN')
      : 'Confirm your PIN';

  const sub = step === 'current'
    ? (mode === 'remove' ? 'Confirm your current PIN to turn off app lock' : 'Verify your current PIN first')
    : step === 'new'
      ? 'Use 4 digits you will remember'
      : 'Enter the same 4 digits again';

  return (
    <div className="sheet" role="dialog" aria-label={title}>
      <div className="row" style={{ marginTop: 0 }}>
        <button className="ghost" disabled={busy} onClick={onClose}>Cancel</button>
      </div>
      <div className="pin-sheet-body">
        <PinPad title={title} sub={sub} busy={busy} err={err} onComplete={handlePin} />
      </div>
    </div>
  );
}
