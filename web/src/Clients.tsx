import { useEffect, useState } from 'react';
import { api, openTelegramChat, tg } from './api';
import { Progress } from './Progress';
import { UserAvatar } from './Photos';
import { Empty, PageHead } from './ui';
import { FindClients } from './Invitations';
import { ClientProfile } from './MemberProfile';
import type { Unit } from './plates';

interface Client {
  link_id: string; user_id: string; first_name: string; username: string | null; telegram_id?: string | number | null;
  unit: Unit; gym_name: string | null; location: string | null;
  has_photo?: boolean; photo_updated_at?: string | null;
  last_workout: string | null; workouts_7d: number | null;
  can_view_workouts: boolean; can_view_body: boolean; can_view_photos: boolean; can_view_profile: boolean;
}

interface IncomingRequest {
  id: string; invited_at: string; trainee_id: string; first_name: string; username: string | null;
  gym_name: string | null; location: string | null; has_photo?: boolean; photo_updated_at?: string | null;
}

function ago(iso: string | null) {
  if (!iso) return 'No workouts yet';
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  return days === 0 ? 'Trained today' : days === 1 ? 'Trained yesterday' : `Trained ${days} days ago`;
}

function Assign({ client, onDone }: { client: Client; onDone: (m: string) => void }) {
  const [routines, setRoutines] = useState<{ id: string; name: string }[] | null>(null);
  const [pick, setPick] = useState('');
  useEffect(() => { api<{ id: string; name: string }[]>('/routines').then((r) => { setRoutines(r); setPick(r[0]?.id ?? ''); }).catch(() => setRoutines([])); }, []);
  if (!routines) return null;
  if (routines.length === 0) return <p className="muted">Build a routine in the Plan tab, then assign it to {client.first_name} here.</p>;
  async function assign() {
    try {
      await api(`/coach/clients/${client.user_id}/assign`, { body: { routine_id: pick } });
      onDone(`Assigned. ${client.first_name} now has it in their Plan tab and gets a message.`);
    } catch (e) { onDone((e as Error).message); }
  }
  return (
    <div className="card">
      <h3>Assign a routine</h3>
      <div className="row">
        <select value={pick} onChange={(e) => setPick(e.target.value)} aria-label="Routine to assign">
          {routines.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>
        <button className="primary fit" onClick={assign}>Assign</button>
      </div>
    </div>
  );
}

/** A trainer's view: incoming coaching requests, active clients (with chat & progress), search and invites. */
export function Clients({ onChange }: { onChange?: () => void }) {
  const [clients, setClients] = useState<Client[] | null>(null);
  const [requests, setRequests] = useState<IncomingRequest[]>([]);
  const [selected, setSelected] = useState<Client | null>(null);
  const [busyReq, setBusyReq] = useState<string | null>(null);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const load = async () => {
    try {
      const [cList, rList] = await Promise.all([
        api<Client[]>('/coach/clients'),
        api<IncomingRequest[]>('/coach/requests'),
      ]);
      setClients(cList);
      setRequests(rList);
    } catch (e) {
      setErr((e as Error).message);
      setClients([]);
    }
  };
  useEffect(() => { void load(); }, []);

  async function respondRequest(r: IncomingRequest, accept: boolean) {
    setErr(''); setMsg(''); setBusyReq(r.id);
    try {
      await api(`/coach/requests/${r.id}/${accept ? 'accept' : 'decline'}`, { method: 'POST', body: {} });
      setMsg(accept ? `${r.first_name} is now your client.` : `Declined request from ${r.first_name}.`);
      await load();
      onChange?.();
    } catch (e) { setErr((e as Error).message); }
    setBusyReq(null);
  }

  async function invite() {
    setErr('');
    try {
      const { link } = await api<{ link: string }>('/coach/invites', { method: 'POST', body: {} });
      const share = `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent('Join me on LiftLink so I can follow your training.')}`;
      if (tg) tg.openTelegramLink(share);
      else { await navigator.clipboard?.writeText(link); setMsg('Invite link copied. Send it to your client.'); }
    } catch (e) { setErr((e as Error).message); }
  }

  if (selected) {
    return (
      <section>
        <button className="ghost" onClick={() => { setSelected(null); setMsg(''); }}>Back to clients</button>
        <div className="profile" style={{ margin: '8px 0 6px' }}>
          <UserAvatar id={selected.user_id} name={selected.first_name} has={selected.has_photo} version={selected.photo_updated_at} large />
          <div className="grow">
            <h2>{selected.first_name}</h2>
            {selected.username && <p className="muted" style={{ margin: '2px 0 0' }}>@{selected.username}</p>}
          </div>
          {(selected.username || selected.telegram_id != null) && (
            <button
              type="button"
              className="secondary fit"
              onClick={() => openTelegramChat(selected.username, selected.telegram_id)}
            >
              Chat
            </button>
          )}
        </div>
        {msg && <p className="notice" role="status">{msg}</p>}
        <ClientProfile clientId={selected.user_id} name={selected.first_name} unit={selected.unit} />
        <Assign client={selected} onDone={setMsg} />
        <Progress unit={selected.unit} base={`/coach/clients/${selected.user_id}`} who={selected.first_name} />
      </section>
    );
  }

  return (
    <section>
      <PageHead title="Clients" sub={clients && clients.length > 0 ? `${clients.length} ${clients.length === 1 ? 'person' : 'people'} you coach` : undefined} />
      {msg && <p className="notice" role="status">{msg}</p>}
      {err && <p className="notice" role="alert">{err}</p>}
      {requests.length > 0 && (
        <>
          <h2>Coaching requests ({requests.length})</h2>
          <ul className="list">
            {requests.map((r) => (
              <li key={r.id} className="person" style={{ flexWrap: 'wrap' }}>
                <UserAvatar id={r.trainee_id} name={r.first_name} has={r.has_photo} version={r.photo_updated_at} />
                <span className="grow">
                  <strong>{r.first_name}{r.username && <span className="muted"> @{r.username}</span>}</strong>
                  <span className="muted">{[r.gym_name, r.location].filter(Boolean).join(', ') || 'Asked you to be their trainer'}</span>
                </span>
                <div className="row" style={{ marginTop: 0 }}>
                  <button type="button" className="primary fit" style={{ minHeight: 40 }} disabled={busyReq === r.id} onClick={() => respondRequest(r, true)}>
                    Accept
                  </button>
                  <button type="button" className="ghost danger fit" style={{ minHeight: 40 }} disabled={busyReq === r.id} onClick={() => respondRequest(r, false)}>
                    Decline
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
      {clients && clients.length === 0 && (
        <Empty icon="clients" title="No clients yet">Find someone who already uses LiftLink, or send an invite link through Telegram. Once they accept, you see their profile, workouts and progress, as far as they allow.</Empty>
      )}
      {clients && clients.length > 0 && (
        <ul className="list">
          {clients.map((c) => (
            <li key={c.link_id} className="pick-row">
              <button className="item" onClick={() => setSelected(c)}>
                <UserAvatar id={c.user_id} name={c.first_name} has={c.has_photo} version={c.photo_updated_at} />
                <span className="grow">
                  <strong>{c.first_name}</strong>
                  <span className="muted">
                    {c.can_view_workouts
                      ? `${ago(c.last_workout)}, ${c.workouts_7d} this week`
                      : c.can_view_body
                        ? 'Shares body weight'
                        : c.can_view_profile || c.can_view_photos
                          ? 'Shares profile or photos'
                          : 'Connected'}
                  </span>
                </span>
              </button>
              {(c.username || c.telegram_id != null) && (
                <button
                  type="button"
                  className="info"
                  onClick={() => openTelegramChat(c.username, c.telegram_id)}
                  aria-label={`Chat with ${c.first_name} on Telegram`}
                >
                  Chat
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <FindClients onAccepted={() => { void load(); onChange?.(); }} />
      <h2>Invite with a link</h2>
      <p className="muted">For people who are not on LiftLink yet, send an invitation through Telegram.</p>
      <button className="secondary" onClick={invite}>Invite through Telegram</button>
    </section>
  );
}
