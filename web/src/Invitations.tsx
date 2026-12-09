import { useEffect, useState } from 'react';
import { api } from './api';
import { CoachProfileView, RatingLine } from './CoachProfile';
import { UserAvatar } from './Photos';
import { placeLine } from './home';

interface Invite {
  id: string; coach_id: string; first_name: string; full_name: string | null; gym_name: string | null; location: string | null;
  has_photo: boolean; photo_updated_at?: string | null;
  rating_average: number | null; rating_count: number;
}

/** What a customer sees when coaches have invited them: who it is, their rating, and a clear accept or decline. */
export function InvitationInbox({ onChange }: { onChange: () => void }) {
  const [items, setItems] = useState<Invite[] | null>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  const [err, setErr] = useState('');
  const load = () => api<Invite[]>('/invitations').then(setItems).catch((e: Error) => { setErr(e.message); setItems([]); });
  useEffect(() => { void load(); }, []);

  async function answer(i: Invite, accept: boolean) {
    setErr('');
    try { await api(`/invitations/${i.id}/${accept ? 'accept' : 'decline'}`, { method: 'POST', body: {} }); await load(); onChange(); }
    catch (e) { setErr((e as Error).message); await load(); }
  }

  if (!items || items.length === 0) return err ? <p className="notice" role="alert">{err}</p> : null;
  return (
    <>
      <h2 style={{ marginTop: 0 }}>{items.length === 1 ? 'A coach invited you' : `${items.length} coaches invited you`}</h2>
      {err && <p className="notice" role="alert">{err}</p>}
      {items.map((i) => (
        <div className="card invite" key={i.id}>
          <div className="profile">
            <UserAvatar id={i.coach_id} name={i.full_name || i.first_name} has={i.has_photo} version={i.photo_updated_at} />
            <div className="grow">
              <h3 style={{ margin: 0 }}>{i.full_name || i.first_name}</h3>
              <p className="muted">{placeLine(i.gym_name, i.location) || 'Trainer'}</p>
              <RatingLine average={i.rating_average} count={i.rating_count} />
            </div>
          </div>
          <p style={{ marginTop: 10 }}>wants to coach you. If you accept, they can see what you allow in Settings.</p>
          <div className="row">
            <button className="primary fit grow-btn" onClick={() => answer(i, true)}>Accept</button>
            <button className="secondary fit grow-btn" onClick={() => answer(i, false)}>Decline</button>
          </div>
          <button className="ghost" onClick={() => setViewing(i.coach_id)}>View coach profile</button>
        </div>
      ))}
      {viewing && <CoachProfileView id={viewing} onClose={() => setViewing(null)} />}
    </>
  );
}

interface Found { user_id: string; first_name: string; username: string | null; gym_name: string | null; location: string | null; has_photo?: boolean; photo_updated_at?: string | null; relation: string }
interface Sent { id: string; trainee_id: string; status: 'invited' | 'declined'; first_name: string; gym_name: string | null; location: string | null; has_photo?: boolean; photo_updated_at?: string | null }

/** A coach finds people already on the platform and invites them directly, and sees invitations still waiting. */
export function FindClients({ onAccepted }: { onAccepted?: () => void } = {}) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState<Found[] | null>(null);
  const [sent, setSent] = useState<Sent[]>([]);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const loadSent = () => api<Sent[]>('/coach/invitations').then(setSent).catch(() => undefined);
  useEffect(() => { void loadSent(); }, []);
  useEffect(() => {
    if (q.trim().length < 2) { setResults(null); return; }
    const t = setTimeout(() => api<Found[]>(`/coach/search?q=${encodeURIComponent(q.trim())}`).then(setResults).catch((e: Error) => setErr(e.message)), 250);
    return () => clearTimeout(t);
  }, [q]);

  async function invite(f: Found) {
    setErr(''); setMsg('');
    try {
      const res = await api<{ status?: string }>('/coach/invitations', { body: { user_id: f.user_id } });
      if (res.status === 'active') {
        setMsg(`${f.first_name} is now your client.`);
        setResults((cur) => cur?.filter((x) => x.user_id !== f.user_id) ?? null);
        onAccepted?.();
      } else {
        setMsg(`Invitation sent to ${f.first_name}. They can accept or decline in the app.`);
        setResults((cur) => cur?.map((x) => (x.user_id === f.user_id ? { ...x, relation: 'invited' } : x)) ?? null);
      }
      await loadSent();
    } catch (e) { setErr((e as Error).message); }
  }
  async function cancel(s: Sent) { await api(`/coach/invitations/${s.id}`, { method: 'DELETE' }).catch(() => undefined); await loadSent(); }

  return (
    <>
      <h2>Find clients</h2>
      <p className="muted">Search people who already use LiftLink by name or Telegram username.</p>
      <input type="search" placeholder="Search by name or @username" value={q} aria-label="Search people" onChange={(e) => setQ(e.target.value)} />
      {msg && <p className="notice" role="status">{msg}</p>}
      {err && <p className="notice" role="alert">{err}</p>}
      {results && results.length === 0 && <p className="muted pad">No one found. They may not have joined yet, or may have chosen not to be found. You can invite them with a Telegram link instead.</p>}
      {results && results.length > 0 && (
        <ul className="list">
          {results.map((r) => (
            <li key={r.user_id} className="person">
              <UserAvatar id={r.user_id} name={r.first_name} has={r.has_photo} version={r.photo_updated_at} />
              <span className="grow"><strong>{r.first_name}{r.username && <span className="muted"> @{r.username}</span>}</strong></span>
              {r.relation === 'invited' ? (
                <span className="tag">Invited</span>
              ) : (
                <button className="secondary fit" onClick={() => invite(r)}>
                  {r.relation === 'requested' ? 'Accept request' : r.relation === 'declined' || r.relation === 'ended' ? 'Invite again' : 'Invite'}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {sent.length > 0 && (
        <>
          <h3>Invitations you sent</h3>
          <ul className="list">
            {sent.map((s) => (
              <li key={s.id} className="person">
                <UserAvatar id={s.trainee_id} name={s.first_name} has={s.has_photo} version={s.photo_updated_at} />
                <span className="grow"><strong>{s.first_name}</strong><span className="muted">{s.status === 'invited' ? 'Waiting for an answer' : 'Declined'}</span></span>
                {s.status === 'invited' && <button className="ghost danger" onClick={() => cancel(s)}>Cancel</button>}
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
