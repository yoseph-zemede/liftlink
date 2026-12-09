import { useEffect, useRef, useState } from 'react';
import { api, openTelegramChat } from './api';
import { FORMAT_LABELS, SPECIALIZATION_LABELS } from './fitness';
import { toJpegBase64, UserAvatar } from './Photos';
import { placeLine } from './home';
import { revealAndFocus } from './ui';

interface Qualification { title: string; issuer: string | null; year: number | null }
export interface CoachData {
  full_name: string | null; gym_name: string | null; location: string | null; bio: string | null; specializations: string[]; expertise: string[]; qualifications: Qualification[];
  years_experience: number | null; approach: string | null; languages: string[]; formats: string[]; availability: string | null;
}
interface Rating { count: number; average: number | null; distribution: number[] }
interface Review { id: string; rating: number; body: string | null; created_at: string; mine: boolean; author: string; verified: boolean }
interface PublicCoach {
  coach: { id: string; first_name: string; username?: string | null; telegram_id?: string | number | null; gym_name: string | null; location: string | null };
  profile: CoachData; has_photo: boolean; photo_updated_at?: string | null;
  relation?: string; link_id?: string | null;
  rating: Rating; reviews: Review[];
  my_review: { rating: number; body: string | null; anonymous: boolean } | null;
  can_review: { allowed: boolean; reason?: string };
}

const STAR = 'M12 2.5l2.9 6.1 6.6.8-4.9 4.6 1.3 6.6L12 17.3 6.1 20.6l1.3-6.6L2.5 9.4l6.6-.8z';

/** Five stars, filled to the nearest whole star. The exact average is always shown as a number beside it. */
export function Stars({ value, label }: { value: number | null; label?: string }) {
  const filled = Math.round(value ?? 0);
  return (
    <span className="stars" role="img" aria-label={label ?? (value == null ? 'No ratings yet' : `${value} out of 5 stars`)}>
      {[0, 1, 2, 3, 4].map((i) => (
        <svg key={i} viewBox="0 0 24 24" className={i < filled ? 'on' : ''} aria-hidden="true"><path d={STAR} /></svg>
      ))}
    </span>
  );
}

export const RatingLine = ({ average, count }: { average: number | null; count: number }) =>
  count === 0 ? <span className="muted">No reviews yet</span> : <span className="rating-line"><Stars value={average} /> <strong>{average}</strong> <span className="muted">({count})</span></span>;

function StarPicker({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  return (
    <div className="star-picker" role="radiogroup" aria-label="Your rating">
      {[1, 2, 3, 4, 5].map((n) => (
        <button key={n} role="radio" aria-checked={value === n} aria-label={`${n} ${n === 1 ? 'star' : 'stars'}`} className={n <= value ? 'on' : ''} onClick={() => onChange(n)}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d={STAR} /></svg>
        </button>
      ))}
    </div>
  );
}

const when = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', year: 'numeric' });

/** A coach's page as a client sees it: who they are, how they train, their rating, and real clients' reviews. */
export function CoachProfileView({ id, onClose, onRequestChange }: { id: string; onClose: () => void; onRequestChange?: () => void }) {
  const [d, setD] = useState<PublicCoach | null>(null);
  const [err, setErr] = useState('');
  const [rating, setRating] = useState(0);
  const [body, setBody] = useState('');
  const [anonymous, setAnonymous] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reqBusy, setReqBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [reqMsg, setReqMsg] = useState('');

  const load = () => api<PublicCoach>(`/coaches/${id}`).then((x) => { setD(x); setRating(x.my_review?.rating ?? 0); setBody(x.my_review?.body ?? ''); setAnonymous(x.my_review?.anonymous ?? false); }).catch((e: Error) => setErr(e.message));
  useEffect(() => { void load(); }, [id]);

  async function requestCoaching() {
    if (!d) return;
    setReqBusy(true); setReqMsg('');
    try {
      const res = await api<{ status: string }>('/coach-requests', { body: { coach_id: d.coach.id } });
      setReqMsg(res.status === 'active' ? `You are now linked with ${d.profile.full_name || d.coach.first_name}.` : 'Coaching request sent.');
      await load();
      onRequestChange?.();
    } catch (e) { setReqMsg((e as Error).message); }
    setReqBusy(false);
  }

  async function cancelRequest() {
    if (!d?.link_id) return;
    setReqBusy(true); setReqMsg('');
    try {
      await api(`/coach-requests/${d.link_id}`, { method: 'DELETE' });
      setReqMsg('Request cancelled.');
      await load();
      onRequestChange?.();
    } catch (e) { setReqMsg((e as Error).message); }
    setReqBusy(false);
  }

  async function acceptInvite() {
    if (!d?.link_id) return;
    setReqBusy(true); setReqMsg('');
    try {
      await api(`/invitations/${d.link_id}/accept`, { method: 'POST', body: {} });
      setReqMsg(`You are now linked with ${d.profile.full_name || d.coach.first_name}.`);
      await load();
      onRequestChange?.();
    } catch (e) { setReqMsg((e as Error).message); }
    setReqBusy(false);
  }

  async function submit() {
    if (!rating) { setMsg('Choose a rating from 1 to 5 stars.'); return; }
    setBusy(true); setMsg('');
    try { await api(`/coaches/${id}/review`, { method: 'PUT', body: { rating, body, anonymous } }); setMsg('Thank you. Your review is saved.'); await load(); }
    catch (e) { setMsg((e as Error).message); }
    setBusy(false);
  }
  async function remove() {
    if (!confirm('Delete your review?')) return;
    setMsg('');
    try { await api(`/coaches/${id}/review`, { method: 'DELETE' }); await load(); }
    catch (e) { setMsg((e as Error).message); }
  }

  const shell = (children: React.ReactNode) => (
    <div className="sheet" role="dialog" aria-label="Coach profile">
      <div className="row" style={{ marginTop: 0 }}><button className="ghost" onClick={onClose}>Close</button></div>
      {children}
    </div>
  );
  if (err) return shell(<p className="notice" role="alert">{err}</p>);
  if (!d) return shell(<p className="muted">Loading…</p>);

  const { coach, profile: p, rating: r } = d;
  const name = p.full_name || coach.first_name;
  const maxBar = Math.max(1, ...r.distribution);
  return shell(
    <>
      <div className="coach-head">
        <UserAvatar id={coach.id} name={name} has={d.has_photo} version={d.photo_updated_at} large />
        <div className="grow">
          <h2 style={{ margin: 0 }}>{name}</h2>
          {placeLine(p.gym_name || coach.gym_name, p.location || coach.location) && (
            <p className="muted">{placeLine(p.gym_name || coach.gym_name, p.location || coach.location)}</p>
          )}
          <RatingLine average={r.average} count={r.count} />
        </div>
      </div>

      {(coach.username || coach.telegram_id != null) && (
        <button
          type="button"
          className="secondary"
          onClick={() => openTelegramChat(coach.username, coach.telegram_id)}
        >
          Chat on Telegram
        </button>
      )}
      {d.relation !== 'active' && d.can_review?.reason !== 'This is your own profile.' && (
        <div className="row" style={{ marginTop: 12 }}>
          {d.relation === 'requested' && d.link_id ? (
            <>
              <span className="tag">Request pending</span>
              <button type="button" className="ghost danger fit" disabled={reqBusy} onClick={cancelRequest}>Cancel request</button>
            </>
          ) : d.relation === 'invited' && d.link_id ? (
            <button type="button" className="primary" disabled={reqBusy} onClick={acceptInvite}>
              {reqBusy ? 'Accepting…' : 'Accept coaching invitation'}
            </button>
          ) : (
            <button type="button" className="primary" disabled={reqBusy} onClick={requestCoaching}>
              {reqBusy ? 'Sending…' : 'Ask to be my trainer'}
            </button>
          )}
        </div>
      )}
      {reqMsg && <p className="notice" role="status">{reqMsg}</p>}

      <p className="chips-inline" style={{ marginTop: 12 }}>
        {p.years_experience != null && <span className="tag">{p.years_experience} {p.years_experience === 1 ? 'year' : 'years'} of experience</span>}
        {p.formats.map((f) => <span key={f} className="tag plain">{FORMAT_LABELS[f as keyof typeof FORMAT_LABELS] ?? f}</span>)}
        {p.languages.map((l) => <span key={l} className="tag plain">{l}</span>)}
      </p>

      {p.bio && <p className="lead">{p.bio}</p>}
      {p.specializations.length > 0 && (<><h3>Specializations</h3><p className="chips-inline">{p.specializations.map((s) => <span key={s} className="tag">{SPECIALIZATION_LABELS[s] ?? s}</span>)}</p></>)}
      {p.expertise.length > 0 && (<><h3>Areas of expertise</h3><p className="chips-inline">{p.expertise.map((s) => <span key={s} className="tag plain">{s}</span>)}</p></>)}
      {p.qualifications.length > 0 && (
        <>
          <h3>Qualifications and certifications</h3>
          <ul className="list">
            {p.qualifications.map((q, i) => (
              <li key={i} className="plain-row"><strong>{q.title}</strong><span className="muted">{[q.issuer, q.year].filter(Boolean).join(', ')}</span></li>
            ))}
          </ul>
        </>
      )}
      {p.approach && (<><h3>Training approach</h3><p>{p.approach}</p></>)}
      {p.availability && (<><h3>Availability</h3><p>{p.availability}</p></>)}
      {!p.bio && !p.approach && p.specializations.length === 0 && <p className="muted">This coach has not filled in their profile yet.</p>}

      <h3>Ratings and reviews</h3>
      {r.count === 0 ? <p className="muted">No reviews yet. Reviews come only from clients who have trained with this coach.</p> : (
        <div className="rating-summary">
          <div className="big"><strong>{r.average}</strong><Stars value={r.average} /><span className="muted">{r.count} {r.count === 1 ? 'review' : 'reviews'}</span></div>
          <div className="bars" aria-hidden="true">
            {[5, 4, 3, 2, 1].map((n) => (<div key={n} className="bar"><span>{n}</span><i><b style={{ width: `${(r.distribution[n - 1] / maxBar) * 100}%` }} /></i><span>{r.distribution[n - 1]}</span></div>))}
          </div>
        </div>
      )}
      {d.reviews.map((x) => (
        <div className="review" key={x.id}>
          <div className="row" style={{ marginTop: 0 }}><Stars value={x.rating} /><span className="muted grow-text">{x.mine ? 'You' : x.author}</span><span className="muted">{when(x.created_at)}</span></div>
          {x.body && <p>{x.body}</p>}
          {x.verified && <span className="tag">Verified client</span>}
        </div>
      ))}

      {d.can_review.allowed ? (
        <div className="card">
          <h3>{d.my_review ? 'Your review' : 'Review this coach'}</h3>
          <StarPicker value={rating} onChange={setRating} />
          <label className="field"><span>Your feedback (optional)</span><textarea value={body} maxLength={1000} placeholder="What was it like to train with this coach?" onChange={(e) => setBody(e.target.value)} /></label>
          <label className="switch"><input type="checkbox" checked={anonymous} onChange={(e) => setAnonymous(e.target.checked)} />Show my review as “A client”</label>
          {msg && <p className="notice" role="status">{msg}</p>}
          <button className="primary" disabled={busy} onClick={submit}>{d.my_review ? 'Update review' : 'Submit review'}</button>
          {d.my_review && <button className="ghost danger" onClick={remove}>Delete my review</button>}
        </div>
      ) : (
        d.can_review.reason && <p className="hint" style={{ marginTop: 12 }}>{d.can_review.reason}</p>
      )}
    </>,
  );
}

interface EditorLoaded { profile: CoachData; has_photo: boolean; photo_updated_at?: string | null; completeness: { percent: number; missing: string[] }; rating: Rating }

/** Where a trainer builds their public profile. */
export function CoachProfileEditor({ userId, name, onClose, onSaved, onPhotoChange }: { userId: string; name: string; onClose: () => void; onSaved: () => void; onPhotoChange?: () => void }) {
  const [d, setD] = useState<EditorLoaded | null>(null);
  const [f, setF] = useState<{ full_name: string; gym_name: string; location: string; bio: string; specializations: string[]; expertise: string; years: string; approach: string; languages: string; formats: string[]; availability: string; quals: { title: string; issuer: string; year: string }[] } | null>(null);
  const [err, setErr] = useState('');
  const [photoErr, setPhotoErr] = useState('');
  const [yearsErr, setYearsErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [photoVersion, setPhotoVersion] = useState(0);
  const yearsRef = useRef<HTMLInputElement>(null);

  const load = () => api<EditorLoaded>('/coach/profile').then((x) => {
    setD(x);
    const p = x.profile;
    setF((cur) => cur ?? {
      full_name: p.full_name ?? '', gym_name: p.gym_name ?? '', location: p.location ?? '', bio: p.bio ?? '', specializations: p.specializations, expertise: p.expertise.join(', '), years: p.years_experience == null ? '' : String(p.years_experience),
      approach: p.approach ?? '', languages: p.languages.join(', '), formats: p.formats, availability: p.availability ?? '',
      quals: p.qualifications.map((q) => ({ title: q.title, issuer: q.issuer ?? '', year: q.year == null ? '' : String(q.year) })),
    });
  }).catch((e: Error) => setErr(e.message));
  useEffect(() => { void load(); }, []);

  if (!d || !f) return <div className="sheet"><p className="muted">{err || 'Loading…'}</p></div>;
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF({ ...f, [k]: v });
  const toggle = (k: 'specializations' | 'formats', v: string) => set(k, f[k].includes(v) ? f[k].filter((x) => x !== v) : [...f[k], v]);
  const list = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);

  async function save() {
    setErr(''); setYearsErr('');
    if (f!.years.trim()) {
      const y = Number(f!.years.trim());
      if (!Number.isInteger(y) || y < 0 || y > 80) {
        setYearsErr('Enter whole years between 0 and 80.');
        revealAndFocus(yearsRef.current);
        return;
      }
    }
    setBusy(true);
    try {
      await api('/coach/profile', { method: 'PUT', body: { full_name: f!.full_name, gym_name: f!.gym_name, location: f!.location, bio: f!.bio, specializations: f!.specializations, expertise: list(f!.expertise), years_experience: f!.years, approach: f!.approach, languages: list(f!.languages), formats: f!.formats, availability: f!.availability, qualifications: f!.quals } });
      onSaved();
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  }
  async function pickPhoto(file: File | undefined) {
    if (!file) return;
    setPhotoErr('');
    try {
      await api('/me/photo', { method: 'PUT', body: { image_base64: await toJpegBase64(file, 400, 0.8) } });
      setPhotoVersion((v) => v + 1);
      await load();
      onPhotoChange?.();
    } catch (e) { setPhotoErr((e as Error).message); }
  }

  return (
    <div className="sheet" role="dialog" aria-label="Edit coach profile">
      <div className="row" style={{ marginTop: 0 }}><strong className="grow-text">Coach profile</strong><button className="ghost" onClick={onClose}>Cancel</button></div>
      <div className="progress" role="progressbar" aria-label="Profile completeness" aria-valuenow={d.completeness.percent} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${d.completeness.percent}%` }} /></div>
      <p className="muted">{d.completeness.percent === 100 ? 'Your profile is complete.' : `${d.completeness.percent}% complete. Add ${d.completeness.missing.slice(0, 2).join(' and ')}.`}</p>

      <div className="coach-head" style={{ marginTop: 14 }}>
        <UserAvatar id={userId} name={f.full_name || name} has={d.has_photo} version={d.photo_updated_at ?? photoVersion} large />
        <div className="grow">
          <input id="coach-photo" type="file" accept="image/*" hidden onChange={(e) => void pickPhoto(e.target.files?.[0])} />
          <button className="secondary fit" onClick={() => document.getElementById('coach-photo')?.click()}>{d.has_photo ? 'Change picture' : 'Add a picture'}</button>
          {d.has_photo && <button className="ghost danger" onClick={async () => {
            setPhotoErr('');
            try { await api('/me/photo', { method: 'DELETE' }); setPhotoVersion((v) => v + 1); await load(); onPhotoChange?.(); }
            catch (e) { setPhotoErr((e as Error).message); }
          }}>Remove</button>}
        </div>
      </div>
      {photoErr && <p className="field-err" role="alert">{photoErr}</p>}

      <label className="field"><span>Full name</span><input value={f.full_name} maxLength={80} placeholder="The name clients will see" onChange={(e) => set('full_name', e.target.value)} /></label>
      <div className="two">
        <label className="field half"><span>Gym name (optional)</span><input value={f.gym_name} maxLength={80} placeholder="For example, Iron Temple Gym" onChange={(e) => set('gym_name', e.target.value)} /></label>
        <label className="field half"><span>Location (optional)</span><input value={f.location} maxLength={80} placeholder="City or neighbourhood" onChange={(e) => set('location', e.target.value)} /></label>
      </div>
      <label className="field"><span>Biography</span><textarea value={f.bio} maxLength={1000} placeholder="Who you are and who you help" onChange={(e) => set('bio', e.target.value)} /></label>

      <h3>Specializations</h3>
      <div className="chips wrap" role="group" aria-label="Specializations">
        {Object.entries(SPECIALIZATION_LABELS).map(([k, label]) => <button key={k} className="chip" aria-pressed={f.specializations.includes(k)} onClick={() => toggle('specializations', k)}>{label}</button>)}
      </div>
      <label className="field"><span>Areas of expertise</span><input value={f.expertise} placeholder="Separate with commas, for example kettlebells, powerlifting" onChange={(e) => set('expertise', e.target.value)} /></label>

      <h3>Qualifications and certifications</h3>
      {f.quals.map((q, i) => (
        <div className="qual" key={i}>
          <input aria-label="Qualification title" placeholder="Title, for example NSCA-CPT" value={q.title} onChange={(e) => set('quals', f.quals.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)))} />
          <input aria-label="Issued by" placeholder="Issued by" value={q.issuer} onChange={(e) => set('quals', f.quals.map((x, j) => (j === i ? { ...x, issuer: e.target.value } : x)))} />
          <input aria-label="Year" inputMode="numeric" placeholder="Year" className="narrow" value={q.year} onChange={(e) => set('quals', f.quals.map((x, j) => (j === i ? { ...x, year: e.target.value } : x)))} />
          <button className="ghost danger" aria-label="Remove qualification" onClick={() => set('quals', f.quals.filter((_, j) => j !== i))}>Remove</button>
        </div>
      ))}
      <button className="ghost" onClick={() => set('quals', [...f.quals, { title: '', issuer: '', year: '' }])}>Add a qualification</button>

      <div className="two">
        <label className="field half">
          <span>Years of experience</span>
          <input
            ref={yearsRef}
            className={yearsErr ? 'input-err' : undefined}
            inputMode="numeric"
            value={f.years}
            onChange={(e) => { set('years', e.target.value); if (yearsErr) setYearsErr(''); }}
          />
          {yearsErr && <p className="field-err" role="alert">{yearsErr}</p>}
        </label>
        <label className="field half"><span>Languages</span><input value={f.languages} placeholder="Amharic, English" onChange={(e) => set('languages', e.target.value)} /></label>
      </div>
      <label className="field"><span>Training approach and methodology</span><textarea value={f.approach} maxLength={1000} placeholder="How you plan, coach and measure progress" onChange={(e) => set('approach', e.target.value)} /></label>
      <p className="muted">How you coach</p>
      <div className="chips wrap" role="group" aria-label="Training formats">
        {Object.entries(FORMAT_LABELS).map(([k, label]) => <button key={k} className="chip" aria-pressed={f.formats.includes(k)} onClick={() => toggle('formats', k)}>{label}</button>)}
      </div>
      <label className="field"><span>Availability</span><input value={f.availability} maxLength={200} placeholder="For example, weekdays after 5 pm" onChange={(e) => set('availability', e.target.value)} /></label>

      {err && <p className="notice" role="alert">{err}</p>}
      <button className="primary" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save profile'}</button>
    </div>
  );
}

/** The trainer's own profile card in Settings: how complete it is, edit it, and preview what clients see. */
export function CoachProfileCard({ userId, name, photoVersion, onPhotoChange }: { userId: string; name: string; photoVersion?: string | null; onPhotoChange?: () => void }) {
  const [info, setInfo] = useState<{ completeness: { percent: number; missing: string[] }; rating: Rating } | null>(null);
  const [mode, setMode] = useState<'edit' | 'preview' | null>(null);
  const load = () => api<{ completeness: { percent: number; missing: string[] }; rating: Rating }>('/coach/profile').then(setInfo).catch(() => undefined);
  useEffect(() => { void load(); }, [photoVersion]);
  return (
    <div className="card">
      <h3>Your coach profile</h3>
      <p className="muted">Clients see this when you invite them, and decide whether to say yes.</p>
      {info && (
        <>
          <div className="progress" role="progressbar" aria-label="Profile completeness" aria-valuenow={info.completeness.percent} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${info.completeness.percent}%` }} /></div>
          <p className="muted">{info.completeness.percent === 100 ? 'Complete' : `${info.completeness.percent}% complete. Still to add: ${info.completeness.missing.slice(0, 3).join(', ')}.`}</p>
          <p style={{ marginTop: 8 }}><RatingLine average={info.rating.average} count={info.rating.count} /></p>
        </>
      )}
      <div className="row">
        <button className="primary fit grow-btn" onClick={() => setMode('edit')}>Edit profile</button>
        <button className="secondary fit grow-btn" onClick={() => setMode('preview')}>Preview</button>
      </div>
      {mode === 'edit' && <CoachProfileEditor userId={userId} name={name} onClose={() => setMode(null)} onSaved={() => { setMode(null); void load(); }} onPhotoChange={() => { void load(); onPhotoChange?.(); }} />}
      {mode === 'preview' && <CoachProfileView id={userId} onClose={() => setMode(null)} />}
    </div>
  );
}
