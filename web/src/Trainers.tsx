import { useEffect, useState } from 'react';
import { api, openTelegramChat } from './api';
import { UserAvatar } from './Photos';
import { placeLine } from './home';
import { PageHead } from './ui';
import { CoachProfileView, RatingLine } from './CoachProfile';
import { FORMAT_LABELS, SPECIALIZATION_LABELS } from './fitness';

interface Trainer {
  link_id: string; user_id: string; first_name: string; username: string | null; telegram_id?: string | number | null;
  gym_name: string | null; location: string | null;
  has_photo?: boolean; photo_updated_at?: string | null;
  rating_average: number | null; rating_count: number;
  can_view_workouts: boolean; can_view_body: boolean; can_view_photos: boolean; can_view_profile: boolean;
}

interface CoachCandidate {
  user_id: string; first_name: string; username: string | null; full_name: string | null;
  gym_name: string | null; location: string | null; bio: string | null;
  specializations: string[]; formats: string[]; years_experience: number | null; availability: string | null;
  has_photo?: boolean; photo_updated_at?: string | null;
  relation: string; link_id: string | null;
  rating_average: number | null; rating_count: number;
}

interface OutgoingRequest {
  id: string; status: 'requested' | 'declined'; invited_at: string;
  coach_id: string; first_name: string; full_name: string | null;
  gym_name: string | null; location: string | null;
  has_photo?: boolean; photo_updated_at?: string | null;
}

const PERMS = [
  ['can_view_profile', 'Fitness profile and goals'],
  ['can_view_workouts', 'Workouts'],
  ['can_view_body', 'Body weight'],
  ['can_view_photos', 'Progress photos'],
] as const;

const FILTER_SPECS = [
  ['', 'All'],
  ['strength', 'Strength'],
  ['muscle_gain', 'Muscle gain'],
  ['weight_loss', 'Weight loss'],
  ['toning', 'Toning'],
  ['mobility', 'Mobility'],
  ['endurance', 'Endurance'],
  ['sports_performance', 'Sports'],
  ['rehab', 'Rehab'],
] as const;

/** The Coach page: active trainers (with Telegram chat & sharing controls), pending requests, and coach search. */
export function Trainers({ standalone = false, onChange }: { standalone?: boolean; onChange?: () => void }) {
  const [trainers, setTrainers] = useState<Trainer[] | null>(null);
  const [requests, setRequests] = useState<OutgoingRequest[]>([]);
  const [candidates, setCandidates] = useState<CoachCandidate[] | null>(null);
  const [q, setQ] = useState('');
  const [spec, setSpec] = useState('');
  const [showFind, setShowFind] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [viewing, setViewing] = useState<string | null>(null);

  const loadLinks = async () => {
    try {
      const [tList, rList] = await Promise.all([
        api<Trainer[]>('/coach/trainers'),
        api<OutgoingRequest[]>('/coach-requests'),
      ]);
      setTrainers(tList);
      setRequests(rList);
    } catch (e) {
      setErr((e as Error).message);
      setTrainers([]);
    }
  };

  const loadDirectory = async (query = q, specialization = spec) => {
    try {
      const params = new URLSearchParams();
      if (query.trim()) params.set('q', query.trim());
      if (specialization) params.set('specialization', specialization);
      const list = await api<CoachCandidate[]>(`/coaches/search${params.toString() ? `?${params.toString()}` : ''}`);
      setCandidates(list);
    } catch (e) {
      setErr((e as Error).message);
      setCandidates([]);
    }
  };

  useEffect(() => { void loadLinks(); }, []);

  const browseVisible = (trainers && trainers.length === 0) || showFind;
  useEffect(() => {
    if (!browseVisible) return;
    const t = setTimeout(() => void loadDirectory(q, spec), q.trim() ? 220 : 0);
    return () => clearTimeout(t);
  }, [browseVisible, q, spec]);

  async function toggle(t: Trainer, key: (typeof PERMS)[number][0]) {
    try {
      await api(`/coach/links/${t.link_id}/permissions`, { method: 'PATCH', body: { [key]: !t[key] } });
      await loadLinks();
    } catch (e) { setErr((e as Error).message); }
  }

  async function sendRequest(coachId: string, name: string) {
    setErr(''); setMsg(''); setBusyId(coachId);
    try {
      const res = await api<{ status: string }>('/coach-requests', { body: { coach_id: coachId } });
      setMsg(res.status === 'active' ? `You are now linked with ${name}.` : `Coaching request sent to ${name}.`);
      await Promise.all([loadLinks(), loadDirectory()]);
      onChange?.();
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusyId(null);
  }

  async function cancelRequest(id: string) {
    setErr(''); setMsg(''); setBusyId(id);
    try {
      await api(`/coach-requests/${id}`, { method: 'DELETE' });
      setMsg('Coaching request cancelled.');
      await Promise.all([loadLinks(), loadDirectory()]);
      onChange?.();
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusyId(null);
  }

  async function acceptInvite(id: string, name: string) {
    setErr(''); setMsg(''); setBusyId(id);
    try {
      await api(`/invitations/${id}/accept`, { method: 'POST', body: {} });
      setMsg(`You are now linked with ${name}.`);
      await Promise.all([loadLinks(), loadDirectory()]);
      onChange?.();
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusyId(null);
  }

  const body = (
    <>
      {standalone ? (
        <PageHead
          title="Coach"
          sub={trainers && trainers.length > 0 ? `${trainers.length} ${trainers.length === 1 ? 'trainer' : 'trainers'} coaching you` : 'Find a trainer or manage your coaching'}
        />
      ) : (
        <h2>Your trainer</h2>
      )}
      {msg && <p className="notice" role="status">{msg}</p>}
      {err && <p className="notice" role="alert">{err}</p>}

      {trainers?.map((t) => (
        <div className="card" key={t.link_id}>
          <div className="profile">
            <UserAvatar id={t.user_id} name={t.first_name} has={t.has_photo} version={t.photo_updated_at} />
            <div>
              <h3 style={{ margin: 0 }}>{t.first_name}</h3>
              <p className="muted">{placeLine(t.gym_name, t.location) || 'Trainer'}</p>
              <RatingLine average={t.rating_average} count={t.rating_count} />
            </div>
          </div>
          <div className="row">
            {(t.username || t.telegram_id != null) && (
              <button
                type="button"
                className="secondary fit grow-btn"
                onClick={() => openTelegramChat(t.username, t.telegram_id)}
              >
                Chat on Telegram
              </button>
            )}
            <button type="button" className="ghost fit" onClick={() => setViewing(t.user_id)}>View profile &amp; review</button>
          </div>
          <p className="muted" style={{ marginTop: 12 }}>What {t.first_name} can see</p>
          {PERMS.map(([key, label]) => (
            <label className="switch" key={key}>
              <input type="checkbox" checked={t[key]} onChange={() => toggle(t, key)} />
              {label}
            </label>
          ))}
          <button className="ghost danger" onClick={async () => {
            if (!confirm(`Stop working with ${t.first_name}?`)) return;
            setErr('');
            try { await api(`/coach/links/${t.link_id}`, { method: 'DELETE' }); await Promise.all([loadLinks(), loadDirectory()]); onChange?.(); }
            catch (e) { setErr((e as Error).message); }
          }}>
            Stop working with {t.first_name}
          </button>
        </div>
      ))}

      {requests.length > 0 && (
        <>
          <h3 style={{ marginTop: 22 }}>Requests you sent</h3>
          <ul className="list">
            {requests.map((r) => {
              const name = r.full_name || r.first_name;
              return (
                <li key={r.id} className="person">
                  <UserAvatar id={r.coach_id} name={name} has={r.has_photo} version={r.photo_updated_at} />
                  <span className="grow">
                    <strong>{name}</strong>
                    <span className="muted">
                      {r.status === 'requested' ? 'Waiting for trainer reply' : 'Declined'}
                      {placeLine(r.gym_name, r.location) ? ` · ${placeLine(r.gym_name, r.location)}` : ''}
                    </span>
                  </span>
                  <button type="button" className="ghost fit" onClick={() => setViewing(r.coach_id)}>Profile</button>
                  {r.status === 'requested' && (
                    <button type="button" className="ghost danger fit" disabled={busyId === r.id} onClick={() => cancelRequest(r.id)}>
                      Cancel
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}

      {trainers && trainers.length > 0 && !showFind && (
        <button type="button" className="secondary" onClick={() => setShowFind(true)}>
          Find another trainer
        </button>
      )}

      {browseVisible && (
        <>
          <div className="row" style={{ justifyContent: 'space-between', marginTop: trainers && trainers.length > 0 ? 22 : 12 }}>
            <h2 style={{ margin: 0 }}>{trainers && trainers.length > 0 ? 'Find another trainer' : 'Find a trainer'}</h2>
            {trainers && trainers.length > 0 && (
              <button type="button" className="ghost fit" onClick={() => setShowFind(false)}>Hide</button>
            )}
          </div>
          <p className="muted" style={{ marginTop: 4 }}>Search by name, @username, gym or city, view their profile, and ask them to coach you.</p>
          <input
            type="search"
            placeholder="Search trainers by name, @username, gym, or city"
            value={q}
            aria-label="Search trainers"
            onChange={(e) => setQ(e.target.value)}
          />
          <div className="chips" role="group" aria-label="Filter trainers by specialization">
            {FILTER_SPECS.map(([key, label]) => (
              <button key={key || 'all'} type="button" className="chip" aria-pressed={spec === key} onClick={() => setSpec(spec === key && key !== '' ? '' : key)}>
                {label}
              </button>
            ))}
          </div>

          {!candidates && <p className="muted">Loading trainers…</p>}
          {candidates && candidates.length === 0 && (
            <div className="card">
              <p className="muted" style={{ margin: 0 }}>
                {q.trim() || spec
                  ? 'No trainers matched that search. Try clearing the filter or search terms.'
                  : 'No trainers are listed yet. Ask your trainer to send you an invite link on Telegram, or switch on trainer mode in Settings.'}
              </p>
            </div>
          )}
          {candidates && candidates.map((c) => {
            const name = c.full_name || c.first_name;
            const sub = [placeLine(c.gym_name, c.location), c.years_experience != null ? `${c.years_experience}y exp` : null, ...c.formats.map((f) => FORMAT_LABELS[f as keyof typeof FORMAT_LABELS] ?? f)].filter(Boolean).join(' · ');
            return (
              <div className="card" key={c.user_id}>
                <div className="profile">
                  <UserAvatar id={c.user_id} name={name} has={c.has_photo} version={c.photo_updated_at} />
                  <div className="grow">
                    <h3 style={{ margin: 0 }}>{name}</h3>
                    {sub && <p className="muted" style={{ margin: '2px 0' }}>{sub}</p>}
                    <RatingLine average={c.rating_average} count={c.rating_count} />
                  </div>
                </div>
                {c.specializations.length > 0 && (
                  <p className="chips-inline" style={{ marginTop: 10 }}>
                    {c.specializations.slice(0, 3).map((s) => (
                      <span key={s} className="tag plain">{SPECIALIZATION_LABELS[s as keyof typeof SPECIALIZATION_LABELS] ?? s}</span>
                    ))}
                  </p>
                )}
                {c.bio && (
                  <p className="muted" style={{ margin: '8px 0 0', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                    {c.bio}
                  </p>
                )}
                <div className="row" style={{ marginTop: 12 }}>
                  <button type="button" className="ghost fit" onClick={() => setViewing(c.user_id)}>View profile</button>
                  {c.relation === 'active' ? (
                    <span className="tag" style={{ marginLeft: 'auto' }}>Your coach</span>
                  ) : c.relation === 'requested' && c.link_id ? (
                    <div className="row" style={{ marginTop: 0, marginLeft: 'auto' }}>
                      <span className="tag">Requested</span>
                      <button type="button" className="ghost danger fit" disabled={busyId === c.link_id} onClick={() => cancelRequest(c.link_id!)}>Cancel</button>
                    </div>
                  ) : c.relation === 'invited' && c.link_id ? (
                    <button type="button" className="primary fit" style={{ marginLeft: 'auto' }} disabled={busyId === c.link_id} onClick={() => acceptInvite(c.link_id!, name)}>
                      Accept invite
                    </button>
                  ) : (
                    <button type="button" className="secondary fit" style={{ marginLeft: 'auto' }} disabled={busyId === c.user_id} onClick={() => sendRequest(c.user_id, name)}>
                      {busyId === c.user_id ? 'Sending…' : 'Ask to coach'}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </>
      )}

      {viewing && (
        <CoachProfileView
          id={viewing}
          onClose={() => setViewing(null)}
          onRequestChange={() => { void loadLinks(); void loadDirectory(); onChange?.(); }}
        />
      )}
    </>
  );

  return standalone ? <section>{body}</section> : body;
}
