import { useRef, useState } from 'react';
import { api } from './api';
import { STANDARD_PLATES, type Unit } from './plates';
import { clearLocalData, loadDiagramPref, loadPlates, saveDiagramPref, savePlates, type DiagramPref, type PlateSetup } from './store';
import { Trainers } from './Trainers';
import { MemberProfileCard } from './MemberProfile';
import { CoachProfileCard } from './CoachProfile';
import { AppearanceSettings } from './AppearanceSettings';
import { resetAppearance } from './appearance';
import { toJpegBase64, UserAvatar } from './Photos';
import { PageHead } from './ui';
import type { Me, User } from './types';

export function Settings({ me, onUser, onRefresh, onReset }: { me: Me; onUser: (u: User) => void; onRefresh: () => void; onReset: (u: User) => void }) {
  const user = me.user;
  const unit = user.unit;
  const [editing, setEditing] = useState(false);
  const [gym, setGym] = useState(user.gym_name ?? '');
  const [location, setLocation] = useState(user.location ?? '');
  const [setup, setSetup] = useState<PlateSetup>(() => loadPlates(unit));
  const [bar, setBar] = useState(String(setup.bar));
  const [diagram, setDiagram] = useState<DiagramPref>(loadDiagramPref);
  const [err, setErr] = useState('');
  const [saved, setSaved] = useState('');
  const [busy, setBusy] = useState(false);
  const photoInput = useRef<HTMLInputElement>(null);

  const flash = (text: string) => { setSaved(text); setTimeout(() => setSaved(''), 2000); };
  const patch = async (body: Record<string, unknown>) => {
    setErr(''); setBusy(true);
    try { const u = await api<User>('/me', { method: 'PATCH', body }); onUser(u); return u; }
    catch (e) { setErr((e as Error).message); return null; }
    finally { setBusy(false); }
  };

  async function pickPhoto(file: File | undefined) {
    if (!file) return;
    setErr(''); setBusy(true);
    try {
      const image_base64 = await toJpegBase64(file, 400, 0.8);
      const res = await api<{ has_photo: boolean; photo_updated_at: string | null }>('/me/photo', { method: 'PUT', body: { image_base64 } });
      onUser({ ...user, has_photo: res.has_photo, photo_updated_at: res.photo_updated_at });
      flash('Picture saved');
    } catch (e) { setErr((e as Error).message); }
    finally {
      setBusy(false);
      if (photoInput.current) photoInput.current.value = '';
    }
  }
  async function removePhoto() {
    setErr(''); setBusy(true);
    try {
      await api('/me/photo', { method: 'DELETE' });
      onUser({ ...user, has_photo: false, photo_updated_at: null });
      flash('Picture removed');
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  }

  async function saveProfile() {
    if (await patch({ gym_name: gym, location })) { setEditing(false); flash('Details saved'); }
  }
  async function changeUnit(next: Unit) {
    if (next === unit) return;
    const ok = confirm(`Switch to ${next}? This changes labels only. Weights you already logged keep their numbers, so only switch if you will log in ${next} from now on.`);
    if (!ok) return;
    if (await patch({ unit: next })) { const fresh = loadPlates(next); setSetup(fresh); setBar(String(fresh.bar)); }
  }
  async function setTrainer(on: boolean) {
    if (await patch({ is_trainer: on })) flash(on ? 'Trainer account is on' : 'Switched back to member');
  }

  function persist(next: PlateSetup) { setSetup(next); savePlates(unit, next); flash('Saved'); }
  const togglePlate = (p: number) =>
    persist({ ...setup, plates: setup.plates.includes(p) ? setup.plates.filter((x) => x !== p) : [...setup.plates, p].sort((a, b) => b - a) });
  function saveBar() {
    const v = Number(bar.replace(',', '.'));
    if (!Number.isFinite(v) || v <= 0 || v > 100) { setErr('Enter the bar weight, for example 20.'); return; }
    setErr(''); persist({ ...setup, bar: v });
  }
  async function resetEverything() {
    if (!confirm('Reset everything? This permanently deletes all your workouts, routines, progress photos, body logs, profiles, coaching links and app settings. This cannot be undone.')) return;
    setErr(''); setBusy(true);
    try {
      const fresh = await api<User>('/me/reset', { method: 'POST', body: {} });
      clearLocalData();
      resetAppearance();
      onReset(fresh);
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  }

  return (
    <section>
      <PageHead title="Settings" />
      {err && <p className="notice" role="alert">{err}</p>}
      {saved && <p className="notice" role="status">{saved}</p>}

      <div className="card">
        <div className="profile">
          <UserAvatar id={user.id} name={user.first_name} has={user.has_photo} version={user.photo_updated_at} large />
          <div>
            <h2>{user.first_name}</h2>
            <span className="tag">{user.is_trainer ? 'Trainer' : 'Member'}</span>
          </div>
        </div>
        <input ref={photoInput} type="file" accept="image/*" hidden onChange={(e) => void pickPhoto(e.target.files?.[0])} />
        <div className="row">
          <button className="ghost" disabled={busy} onClick={() => photoInput.current?.click()}>
            {user.has_photo ? 'Change picture' : 'Add profile picture'}
          </button>
          {user.has_photo && <button className="ghost danger" disabled={busy} onClick={removePhoto}>Remove</button>}
        </div>
        {!editing ? (
          <>
            <p style={{ marginTop: 14 }}><strong>{user.gym_name}</strong></p>
            <p className="muted">{user.location}</p>
            <button className="ghost" onClick={() => { setGym(user.gym_name ?? ''); setLocation(user.location ?? ''); setEditing(true); }}>Edit gym and location</button>
          </>
        ) : (
          <>
            <label className="field"><span>Gym name</span><input value={gym} maxLength={80} onChange={(e) => setGym(e.target.value)} /></label>
            <label className="field"><span>Location</span><input value={location} maxLength={80} onChange={(e) => setLocation(e.target.value)} /></label>
            <button className="primary" disabled={busy || gym.trim().length < 2 || location.trim().length < 2} onClick={saveProfile}>Save changes</button>
            <button className="ghost" onClick={() => setEditing(false)}>Cancel</button>
          </>
        )}
      </div>

      <AppearanceSettings />

      <MemberProfileCard unit={unit} onSaved={onRefresh} />

      {user.is_trainer && <CoachProfileCard userId={user.id} name={user.first_name} photoVersion={user.photo_updated_at} onPhotoChange={onRefresh} />}

      {user.is_trainer ? (
        <div className="card">
          <h3>Trainer account</h3>
          <p>{me.clients === 0 ? 'You have no clients yet. Invite them from the Clients tab.' : `You coach ${me.clients} ${me.clients === 1 ? 'person' : 'people'}.`}</p>
          {me.clients > 0 && <p className="muted">To switch back to a member account, end your coaching links with your clients first.</p>}
          <button className="ghost danger" disabled={busy || me.clients > 0} onClick={() => setTrainer(false)}>Switch back to member</button>
        </div>
      ) : (
        <div className="card">
          <h3>Become a trainer</h3>
          <p className="muted">Invite clients, assign them routines and follow their progress. Your own training stays exactly as it is.</p>
          <button className="primary" disabled={busy} onClick={() => setTrainer(true)}>Become a trainer</button>
        </div>
      )}

      <ul className="list">
        <li>
          <label className="switch">
            <input type="checkbox" checked={user.discoverable} disabled={busy} onChange={(e) => patch({ discoverable: e.target.checked })} />
            <span className="grow"><strong>Let trainers find me</strong><span className="muted">Trainers can search for your name and invite you. You always choose whether to accept.</span></span>
          </label>
        </li>
      </ul>

      <Trainers />

      <h2>Training</h2>
      <p className="muted">Weight unit</p>
      <div className="segmented" role="group" aria-label="Weight unit">
        {(['kg', 'lb'] as Unit[]).map((u) => (
          <button key={u} aria-pressed={unit === u} className="seg" onClick={() => changeUnit(u)}>{u}</button>
        ))}
      </div>
      <p className="muted">Muscle diagram</p>
      <div className="segmented" role="group" aria-label="Muscle diagram">
        {([['auto', 'Auto'], ['male', 'Male'], ['female', 'Female']] as [DiagramPref, string][]).map(([k, label]) => (
          <button key={k} aria-pressed={diagram === k} className="seg" onClick={() => { setDiagram(k); saveDiagramPref(k); flash('Saved'); }}>{label}</button>
        ))}
      </div>
      <p className="hint" style={{ marginTop: -10, marginBottom: 16 }}>Auto follows your fitness profile gender (Male by default).</p>
      <div className="card">
        <h3>Barbell and plates</h3>
        <p className="muted">Used for the per-side hint while you log. Saved on this device.</p>
        <div className="row">
          <label className="grow" htmlFor="bar-weight"><strong>Bar weight ({unit})</strong></label>
          <input id="bar-weight" inputMode="decimal" className="narrow" value={bar} onChange={(e) => setBar(e.target.value)} onBlur={saveBar} />
        </div>
        <p className="muted" style={{ marginTop: 14 }}>Plates your gym has</p>
        <div className="chips wrap" role="group" aria-label="Available plates">
          {STANDARD_PLATES[unit].map((p) => (
            <button key={p} className="chip" aria-pressed={setup.plates.includes(p)} onClick={() => togglePlate(p)}>{p}</button>
          ))}
        </div>
        {setup.plates.length === 0 && <p className="notice">No plates selected, so the per-side hint will show only the bar.</p>}
      </div>

      <h2>Reset</h2>
      <div className="card">
        <h3>Reset everything</h3>
        <p className="muted">Permanently deletes all your workouts, routines, progress photos, measurements, coaching links and device settings so you can start fresh.</p>
        <button className="ghost danger" disabled={busy} onClick={resetEverything}>{busy ? 'Resetting…' : 'Reset everything'}</button>
      </div>
    </section>
  );
}
