import { useEffect, useRef, useState } from 'react';
import { api, openTelegramSupport } from './api';
import { STANDARD_PLATES, type Unit } from './plates';
import {
  clearLocalData, loadDiagramPref, loadPlates, loadTrainingPrefs, saveDiagramPref, savePlates, saveTrainingPrefs,
  type DiagramPref, type PlateSetup, type SessionMode, type SpeedUnit, type TrainingPrefs, type WeightDecimals,
} from './store';
import { SESSION_SCENARIOS } from './workoutFlow';
import { MemberProfileCard } from './MemberProfile';
import { CoachProfileCard } from './CoachProfile';
import { AppearanceSettings } from './AppearanceSettings';
import { resetAppearance } from './appearance';
import { toJpegBase64, UserAvatar } from './Photos';
import { PinSheet, type PinMode } from './PinLock';
import { PageHead, revealAndFocus } from './ui';
import type { Me, User } from './types';

type SettingsTab = 'training' | 'profile' | 'coaching' | 'appearance' | 'feedback';
const SETTINGS_TABS: [SettingsTab, string][] = [
  ['training', 'Training'],
  ['profile', 'Profile'],
  ['coaching', 'Coaching'],
  ['appearance', 'Appearance'],
  ['feedback', 'Feedback'],
];

type FeedbackCategory = 'general' | 'bug' | 'feature' | 'billing';
interface MyFeedbackItem {
  id: string;
  category: FeedbackCategory;
  message: string;
  status: 'new' | 'read';
  created_at: string;
}

const REST_PRESETS = [60, 90, 120, 180];
const REST_PAUSE_PRESETS = [15, 20, 30];

export function Settings({ me, onUser, onRefresh, onReset, onLock, onOpenBilling }: {
  me: Me; onUser: (u: User) => void; onRefresh: () => void; onReset: (u: User) => void; onLock: () => void; onOpenBilling?: () => void;
}) {
  const user = me.user;
  const unit = user.unit;
  const weekStart: 0 | 1 = user.week_start === 0 ? 0 : 1;

  const [section, setSection] = useState<SettingsTab>('training');
  const [setup, setSetup] = useState<PlateSetup>(() => loadPlates(unit));
  const [bar, setBar] = useState(String(setup.bar));
  const [diagram, setDiagram] = useState<DiagramPref>(loadDiagramPref);
  const [prefs, setPrefs] = useState<TrainingPrefs>(loadTrainingPrefs);
  const [restInput, setRestInput] = useState(String(prefs.restSeconds));
  const [restPauseInput, setRestPauseInput] = useState(String(prefs.restPauseSeconds));
  const [err, setErr] = useState('');
  const [restErr, setRestErr] = useState('');
  const [restPauseErr, setRestPauseErr] = useState('');
  const [barErr, setBarErr] = useState('');
  const [fbErr, setFbErr] = useState('');
  const [saved, setSaved] = useState('');
  const [busy, setBusy] = useState(false);
  const [pinMode, setPinMode] = useState<PinMode | null>(null);
  const [fbCategory, setFbCategory] = useState<FeedbackCategory>('general');
  const [fbText, setFbText] = useState('');
  const [fbList, setFbList] = useState<MyFeedbackItem[]>([]);
  const photoInput = useRef<HTMLInputElement>(null);
  const topErrRef = useRef<HTMLParagraphElement>(null);
  const fbRef = useRef<HTMLTextAreaElement>(null);
  const showTopErr = (msg: string) => { setErr(msg); revealAndFocus(topErrRef.current); };

  useEffect(() => {
    if (section !== 'feedback') return;
    api<MyFeedbackItem[]>('/feedback').then(setFbList).catch(() => undefined);
  }, [section]);

  async function submitFeedback(e: React.FormEvent) {
    e.preventDefault();
    if (fbText.trim().length < 3) {
      setFbErr('Please write at least a short message.');
      revealAndFocus(fbRef.current);
      return;
    }
    setFbErr(''); setErr(''); setBusy(true);
    try {
      const created = await api<MyFeedbackItem>('/feedback', {
        method: 'POST',
        body: { category: fbCategory, message: fbText.trim() },
      });
      setFbText('');
      setFbList((prev) => [created, ...prev]);
      flash('Feedback sent — thank you!');
    } catch (ex) {
      setFbErr((ex as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const flash = (text: string) => { setSaved(text); setTimeout(() => setSaved(''), 2000); };
  const patch = async (body: Record<string, unknown>) => {
    setErr(''); setBusy(true);
    try { const u = await api<User>('/me', { method: 'PATCH', body }); onUser(u); return u; }
    catch (e) { showTopErr((e as Error).message); return null; }
    finally { setBusy(false); }
  };

  const updatePrefs = (next: Partial<TrainingPrefs>) => {
    const merged = { ...prefs, ...next };
    setPrefs(merged);
    saveTrainingPrefs(merged);
    setRestInput(String(merged.restSeconds));
    setRestPauseInput(String(merged.restPauseSeconds));
    setRestErr(''); setRestPauseErr('');
    flash('Saved');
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

  async function changeUnit(next: Unit) {
    if (next === unit) return;
    const ok = confirm(`Switch to ${next}? This changes labels only. Weights you already logged keep their numbers, so only switch if you will log in ${next} from now on.`);
    if (!ok) return;
    if (await patch({ unit: next })) { const fresh = loadPlates(next); setSetup(fresh); setBar(String(fresh.bar)); flash('Saved'); }
  }
  async function changeWeekStart(next: 0 | 1) {
    if (next === weekStart) return;
    if (await patch({ week_start: next })) flash('Saved');
  }
  async function setTrainer(on: boolean) {
    if (await patch({ is_trainer: on })) flash(on ? 'Trainer account is on' : 'Switched back to member');
  }

  function persistPlates(next: PlateSetup) { setSetup(next); savePlates(unit, next); flash('Saved'); }
  const togglePlate = (p: number) =>
    persistPlates({ ...setup, plates: setup.plates.includes(p) ? setup.plates.filter((x) => x !== p) : [...setup.plates, p].sort((a, b) => b - a) });

  function saveBar() {
    const v = Number(bar.replace(',', '.'));
    if (!Number.isFinite(v) || v <= 0 || v > 100) { setBarErr('Enter the bar weight, for example 20.'); return; }
    setBarErr(''); persistPlates({ ...setup, bar: v });
  }
  function saveRestSeconds() {
    const v = Math.round(Number(restInput));
    if (!Number.isFinite(v) || v < 10 || v > 600) { setRestErr('Rest timer must be between 10 and 600 seconds.'); return; }
    setRestErr(''); updatePrefs({ restSeconds: v });
  }
  function saveRestPauseSeconds() {
    const v = Math.round(Number(restPauseInput));
    if (!Number.isFinite(v) || v < 5 || v > 180) { setRestPauseErr('Rest-pause rest must be between 5 and 180 seconds.'); return; }
    setRestPauseErr(''); updatePrefs({ restPauseSeconds: v });
  }

  async function resetEverything() {
    if (!confirm('Reset everything? This permanently deletes all your workouts, routines, progress photos, body logs, profiles, coaching links and app settings. This cannot be undone.')) return;
    setErr(''); setBusy(true);
    try {
      const fresh = await api<User>('/me/reset', { method: 'POST', body: {} });
      clearLocalData();
      resetAppearance();
      onReset(fresh);
    } catch (e) { showTopErr((e as Error).message); setBusy(false); }
  }

  return (
    <section>
      <PageHead title="Settings" />
      {err && <p ref={topErrRef} className="notice" role="alert">{err}</p>}
      {saved && <p className="notice" role="status">{saved}</p>}

      <div className="card settings-hero">
        <UserAvatar id={user.id} name={user.first_name} has={user.has_photo} version={user.photo_updated_at} large />
        <div className="settings-hero-info">
          <div className="settings-hero-title">
            <h2>{user.first_name}</h2>
            <span className="tag">{user.is_trainer ? 'Trainer' : 'Member'}</span>
          </div>
          {user.username && <p className="muted">@{user.username}</p>}
        </div>
        <input ref={photoInput} type="file" accept="image/*" hidden onChange={(e) => void pickPhoto(e.target.files?.[0])} />
        <div className="settings-hero-actions">
          <button className="secondary fit" disabled={busy} onClick={() => photoInput.current?.click()}>
            {user.has_photo ? 'Change photo' : 'Add photo'}
          </button>
          {user.has_photo && <button className="ghost danger fit" disabled={busy} onClick={removePhoto}>Remove photo</button>}
        </div>
      </div>

      <div className="segmented" role="tablist" aria-label="Settings sections">
        {SETTINGS_TABS.map(([k, label]) => (
          <button key={k} role="tab" aria-selected={section === k} onClick={() => setSection(k)}>{label}</button>
        ))}
      </div>

      {section === 'training' && (
        <>
          <p className="section-label">Units & precision</p>
          <div className="settings-group">
            <div className="setting-row">
              <div className="setting-meta">
                <strong>Weight unit</strong>
                <span className="muted">Labels for exercises and body weight</span>
              </div>
              <div className="segmented seg-compact" role="group" aria-label="Weight unit">
                {(['kg', 'lb'] as Unit[]).map((u) => (
                  <button key={u} aria-pressed={unit === u} className="seg" onClick={() => changeUnit(u)}>{u}</button>
                ))}
              </div>
            </div>

            <div className="setting-row">
              <div className="setting-meta">
                <strong>Speed unit</strong>
                <span className="muted">Pace and cardio speed</span>
              </div>
              <div className="segmented seg-compact" role="group" aria-label="Speed unit">
                {(['km/h', 'mph'] as SpeedUnit[]).map((s) => (
                  <button key={s} aria-pressed={prefs.speedUnit === s} className="seg" onClick={() => updatePrefs({ speedUnit: s })}>{s}</button>
                ))}
              </div>
            </div>

            <div className="setting-row">
              <div className="setting-meta">
                <strong>Weight decimals</strong>
                <span className="muted">Decimal places shown on prefilled loads</span>
              </div>
              <div className="segmented seg-compact" role="group" aria-label="Weight decimals">
                {([0, 1, 2] as WeightDecimals[]).map((d) => (
                  <button key={d} aria-pressed={prefs.weightDecimals === d} className="seg" onClick={() => updatePrefs({ weightDecimals: d })}>{d}</button>
                ))}
              </div>
            </div>
          </div>

          <p className="section-label">Schedule & timers</p>
          <div className="settings-group">
            <div className="setting-row">
              <div className="setting-meta">
                <strong>Week starts on</strong>
                <span className="muted">First day on your weekly activity strip</span>
              </div>
              <div className="segmented seg-compact" role="group" aria-label="Week starts on">
                {([[1, 'Mon'], [0, 'Sun']] as [0 | 1, string][]).map(([val, label]) => (
                  <button key={val} aria-pressed={weekStart === val} className="seg" onClick={() => changeWeekStart(val)}>{label}</button>
                ))}
              </div>
            </div>

            <div className="setting-row col">
              <div className="setting-head">
                <div className="setting-meta">
                  <label htmlFor="rest-timer-sec"><strong>Rest timer</strong></label>
                  <span className="muted">Default countdown after completing a working set</span>
                </div>
                <label className="inline">
                  <input
                    id="rest-timer-sec"
                    inputMode="numeric"
                    className={`narrow${restErr ? ' input-err' : ''}`}
                    value={restInput}
                    onChange={(e) => { setRestInput(e.target.value); if (restErr) setRestErr(''); }}
                    onBlur={saveRestSeconds}
                  />
                  <span>s</span>
                </label>
              </div>
              {restErr && <p className="field-err" role="alert">{restErr}</p>}
              <div className="chips wrap" role="group" aria-label="Rest timer presets">
                {REST_PRESETS.map((s) => (
                  <button key={s} className="chip" aria-pressed={prefs.restSeconds === s} onClick={() => updatePrefs({ restSeconds: s })}>{s}s</button>
                ))}
              </div>
            </div>

            <div className="setting-row col">
              <div className="setting-head">
                <div className="setting-meta">
                  <label htmlFor="rest-pause-sec"><strong>Rest-pause rest</strong></label>
                  <span className="muted">Short recovery countdown for rest-pause sets</span>
                </div>
                <label className="inline">
                  <input
                    id="rest-pause-sec"
                    inputMode="numeric"
                    className={`narrow${restPauseErr ? ' input-err' : ''}`}
                    value={restPauseInput}
                    onChange={(e) => { setRestPauseInput(e.target.value); if (restPauseErr) setRestPauseErr(''); }}
                    onBlur={saveRestPauseSeconds}
                  />
                  <span>s</span>
                </label>
              </div>
              {restPauseErr && <p className="field-err" role="alert">{restPauseErr}</p>}
              <div className="chips wrap" role="group" aria-label="Rest-pause rest presets">
                {REST_PAUSE_PRESETS.map((s) => (
                  <button key={s} className="chip" aria-pressed={prefs.restPauseSeconds === s} onClick={() => updatePrefs({ restPauseSeconds: s })}>{s}s</button>
                ))}
              </div>
            </div>
          </div>

          <p className="section-label">Active session display</p>
          <div className="settings-group" role="radiogroup" aria-label="Active session display">
            {SESSION_SCENARIOS.map((sc) => {
              const selected = prefs.sessionMode === sc.id;
              return (
                <button
                  key={sc.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  className={`setting-row scenario-opt${selected ? ' on' : ''}`}
                  onClick={() => updatePrefs({ sessionMode: sc.id as SessionMode })}
                >
                  <div className="setting-meta">
                    <strong>{sc.label}</strong>
                    <span className="muted">{sc.description}</span>
                  </div>
                  <span className="scenario-radio" aria-hidden="true" />
                </button>
              );
            })}
          </div>

          <p className="section-label">Body diagram & equipment</p>
          <div className="settings-group">
            <div className="setting-row col">
              <div className="setting-meta">
                <strong>Muscle diagram</strong>
                <span className="muted">Auto follows your fitness profile gender (Male by default)</span>
              </div>
              <div className="segmented" style={{ margin: '10px 0 0' }} role="group" aria-label="Muscle diagram">
                {([['auto', 'Auto'], ['male', 'Male'], ['female', 'Female']] as [DiagramPref, string][]).map(([k, label]) => (
                  <button key={k} aria-pressed={diagram === k} className="seg" onClick={() => { setDiagram(k); saveDiagramPref(k); flash('Saved'); }}>{label}</button>
                ))}
              </div>
            </div>

            <div className="setting-row col">
              <div className="setting-head">
                <div className="setting-meta">
                  <label htmlFor="bar-weight"><strong>Bar weight ({unit})</strong></label>
                  <span className="muted">Used for the per-side plate calculator</span>
                </div>
                <input
                  id="bar-weight"
                  inputMode="decimal"
                  className={`narrow${barErr ? ' input-err' : ''}`}
                  value={bar}
                  onChange={(e) => { setBar(e.target.value); if (barErr) setBarErr(''); }}
                  onBlur={saveBar}
                />
              </div>
              {barErr && <p className="field-err" role="alert">{barErr}</p>}
              <p className="muted" style={{ marginTop: 10 }}>Plates your gym has</p>
              <div className="chips wrap" role="group" aria-label="Available plates">
                {STANDARD_PLATES[unit].map((p) => (
                  <button key={p} className="chip" aria-pressed={setup.plates.includes(p)} onClick={() => togglePlate(p)}>{p}</button>
                ))}
              </div>
              {setup.plates.length === 0 && <p className="notice" style={{ marginBottom: 0 }}>No plates selected, so the per-side hint will show only the bar.</p>}
            </div>
          </div>
        </>
      )}

      {section === 'profile' && (
        <>
          <MemberProfileCard unit={unit} onSaved={onRefresh} />

          {me.subscription && (
            <>
              <p className="section-label">Subscription</p>
              <div className="settings-group">
                <div className="setting-row col">
                  <div className="setting-meta">
                    <strong>
                      {me.subscription.status === 'active'
                        ? `Active: ${me.subscription.plan_name ?? 'Pro'}`
                        : me.subscription.status === 'trialing'
                          ? `Free trial · ${me.subscription.days_left} ${me.subscription.days_left === 1 ? 'day' : 'days'} left`
                          : 'Free trial expired'}
                    </strong>
                    <span className="muted">
                      {me.subscription.status === 'active' && me.subscription.expires_at
                        ? `Renews / valid through ${new Date(me.subscription.expires_at).toLocaleDateString()}`
                        : `Includes all features during your ${me.subscription.trial_days}-day trial.`}
                    </span>
                  </div>
                  {onOpenBilling && (
                    <button className="secondary" onClick={onOpenBilling}>
                      {me.subscription.status === 'active' ? 'Extend or view plans' : 'Subscribe now'}
                    </button>
                  )}
                </div>
              </div>
            </>
          )}

          <p className="section-label">App lock</p>
          <div className="settings-group">
            <div className="setting-row col">
              <div className="setting-meta">
                <strong>{user.has_pin ? 'PIN lock is on' : 'Protect with a PIN'}</strong>
                <span className="muted">
                  {user.has_pin
                    ? 'A 4-digit PIN is required when opening LiftLink.'
                    : 'Set a 4-digit PIN to lock your workouts, measurements and photos.'}
                </span>
              </div>
              {user.has_pin ? (
                <div className="row" style={{ marginTop: 8 }}>
                  <button className="secondary fit grow-btn" onClick={() => setPinMode('change')}>Change PIN</button>
                  <button className="ghost fit" onClick={onLock}>Lock now</button>
                  <button className="ghost danger fit" onClick={() => setPinMode('remove')}>Remove</button>
                </div>
              ) : (
                <button className="secondary" onClick={() => setPinMode('set')}>Set PIN</button>
              )}
            </div>
          </div>

          <p className="section-label">Account</p>
          <div className="card">
            <h3>Reset everything</h3>
            <p className="muted">Permanently deletes all your workouts, routines, progress photos, measurements, coaching links and device settings so you can start fresh.</p>
            <button className="ghost danger" disabled={busy} onClick={resetEverything}>{busy ? 'Resetting…' : 'Reset everything'}</button>
          </div>
        </>
      )}

      {section === 'coaching' && (
        <>
          <p className="section-label">Trainer mode & privacy</p>
          <div className="settings-group">
            <div className="setting-row col">
              {user.is_trainer ? (
                <>
                  <div className="setting-meta">
                    <strong>Trainer account active</strong>
                    <span className="muted">
                      {me.clients === 0
                        ? 'You have no clients yet. Invite them from the Clients tab.'
                        : `You coach ${me.clients} ${me.clients === 1 ? 'person' : 'people'}. End coaching links first to switch back.`}
                    </span>
                  </div>
                  <button className="ghost danger" style={{ alignSelf: 'flex-start', paddingLeft: 0 }} disabled={busy || me.clients > 0} onClick={() => setTrainer(false)}>
                    Switch back to member
                  </button>
                </>
              ) : (
                <>
                  <div className="setting-meta">
                    <strong>Become a trainer</strong>
                    <span className="muted">Invite clients, assign them routines and follow their progress. Your own training stays as it is.</span>
                  </div>
                  <button className="primary" disabled={busy} onClick={() => setTrainer(true)}>Become a trainer</button>
                </>
              )}
            </div>

            <div className="setting-row">
              <label className="switch" style={{ width: '100%' }}>
                <input type="checkbox" checked={user.discoverable} disabled={busy} onChange={(e) => patch({ discoverable: e.target.checked })} />
                <span className="grow">
                  <strong>Let people find me</strong>
                  <span className="muted">
                    {user.is_trainer
                      ? 'Trainees can search for you and trainers can find you'
                      : 'Trainers can search your name and invite you'}
                  </span>
                </span>
              </label>
            </div>
          </div>

          {user.is_trainer && <CoachProfileCard userId={user.id} name={user.first_name} photoVersion={user.photo_updated_at} onPhotoChange={onRefresh} />}

          <p className="hint" style={{ marginTop: 14 }}>
            Looking for a coach or managing what your trainer sees? Open the <strong>Coach</strong> tab in the bottom navigation bar.
          </p>
        </>
      )}

      {section === 'appearance' && <AppearanceSettings />}

      {section === 'feedback' && (
        <>
          <p className="section-label">Send Feedback</p>
          <form className="card" onSubmit={submitFeedback}>
            <p className="muted" style={{ marginTop: 0 }}>
              Share suggestions, issues, or ideas directly with our team inside the app.
            </p>
            <label className="field" style={{ marginTop: 8 }}>
              <span>Topic</span>
              <select value={fbCategory} onChange={(e) => setFbCategory(e.target.value as FeedbackCategory)}>
                <option value="general">General feedback</option>
                <option value="feature">Feature request</option>
                <option value="bug">Bug report</option>
                <option value="billing">Subscription &amp; billing</option>
              </select>
            </label>
            <label className="field">
              <span>Message</span>
              <textarea
                ref={fbRef}
                className={fbErr ? 'input-err' : undefined}
                rows={4}
                required
                minLength={3}
                maxLength={2000}
                placeholder="Tell us what works well or what we can improve…"
                value={fbText}
                onChange={(e) => { setFbText(e.target.value); if (fbErr) setFbErr(''); }}
              />
              {fbErr && <p className="field-err" role="alert">{fbErr}</p>}
            </label>
            <button className="primary" disabled={busy}>
              {busy ? 'Sending…' : 'Send Feedback'}
            </button>
          </form>

          {me.support_telegram_username && (
            <>
              <p className="section-label">Need direct support?</p>
              <div className="card">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                  <div>
                    <strong>Contact Us on Telegram</strong>
                    <p className="muted" style={{ margin: '2px 0 0', fontSize: 13.5 }}>
                      Chat directly with our support team (@{me.support_telegram_username}).
                    </p>
                  </div>
                  <button
                    type="button"
                    className="secondary fit"
                    onClick={() => openTelegramSupport(me.support_telegram_username!)}
                  >
                    Contact Us
                  </button>
                </div>
              </div>
            </>
          )}

          {fbList.length > 0 && (
            <>
              <p className="section-label">Your recent feedback</p>
              <div className="card">
                {fbList.slice(0, 5).map((item, idx) => (
                  <div
                    key={item.id}
                    style={{
                      padding: idx === 0 ? '0 0 10px' : '10px 0',
                      borderTop: idx === 0 ? 'none' : '1px solid var(--line)',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginBottom: 4 }}>
                      <span className="tag">{item.category}</span>
                      <span className="muted" style={{ fontSize: 12 }}>
                        {new Date(item.created_at).toLocaleDateString()} · {item.status === 'read' ? 'Reviewed' : 'Received'}
                      </span>
                    </div>
                    <p style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{item.message}</p>
                  </div>
                ))}
              </div>
            </>
          )}
        </>
      )}

      {pinMode && (
        <PinSheet
          mode={pinMode}
          onClose={() => setPinMode(null)}
          onDone={(hasPin, message) => {
            setPinMode(null);
            try {
              if (hasPin) sessionStorage.setItem('ll.unlocked', user.id);
              else sessionStorage.removeItem('ll.unlocked');
            } catch { /* ignore */ }
            onUser({ ...user, has_pin: hasPin });
            flash(message);
          }}
        />
      )}
    </section>
  );
}
