import { useEffect, useState } from 'react';
import { api, tg } from './api';
import { Progress } from './Progress';

interface Client { link_id: string; user_id: string; first_name: string; last_workout: string | null; workouts_7d: number | null; can_view_workouts: boolean; can_view_body: boolean; unit: 'kg' | 'lb' }
interface Trainer { link_id: string; first_name: string; can_view_workouts: boolean; can_view_body: boolean; can_view_photos: boolean }

const perms = [
  ['can_view_workouts', 'Workouts'],
  ['can_view_body', 'Body weight'],
  ['can_view_photos', 'Progress photos'],
] as const;

function ago(iso: string | null) {
  if (!iso) return 'no workouts yet';
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  return days === 0 ? 'trained today' : days === 1 ? 'trained yesterday' : `trained ${days} days ago`;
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
        <button className="secondary fit" onClick={assign}>Assign</button>
      </div>
    </div>
  );
}

export function Coach({ startParam }: { startParam: string | null }) {
  const [clients, setClients] = useState<Client[]>([]);
  const [trainers, setTrainers] = useState<Trainer[]>([]);
  const [selected, setSelected] = useState<Client | null>(null);
  const [msg, setMsg] = useState('');

  const load = () => {
    void api<Client[]>('/coach/clients').then(setClients);
    void api<Trainer[]>('/coach/trainers').then(setTrainers);
  };

  useEffect(() => {
    const token = startParam?.startsWith('invite_') ? startParam.slice(7) : null;
    if (!token) return load();
    api<{ trainer: { first_name: string } }>(`/coach/invites/${token}/accept`, { method: 'POST', body: {} })
      .then((r) => setMsg(`You are now linked with ${r.trainer.first_name}. They can see your workouts, and you can change that below.`))
      .catch((e: Error) => setMsg(e.message))
      .finally(load);
  }, [startParam]);

  async function invite() {
    const { link } = await api<{ link: string }>('/coach/invites', { method: 'POST', body: {} });
    const share = `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent('Join me on LiftLink so I can follow your training.')}`;
    if (tg) tg.openTelegramLink(share); else { await navigator.clipboard?.writeText(link); setMsg('Invite link copied.'); }
  }

  async function toggle(t: Trainer, key: (typeof perms)[number][0]) {
    await api(`/coach/links/${t.link_id}/permissions`, { method: 'PATCH', body: { [key]: !t[key] } });
    load();
  }

  if (selected) {
    return (
      <section>
        <button className="ghost" onClick={() => { setSelected(null); setMsg(''); }}>Back to clients</button>
        <h2>{selected.first_name}</h2>
        {msg && <p className="notice">{msg}</p>}
        <Assign client={selected} onDone={setMsg} />
        <Progress unit={selected.unit} base={`/coach/clients/${selected.user_id}`} who={selected.first_name} />
      </section>
    );
  }

  return (
    <section>
      {msg && <p className="notice">{msg}</p>}
      <h2>Your clients</h2>
      {clients.length === 0 && <p className="muted">No clients yet. Invite someone to follow their training.</p>}
      <ul className="list">
        {clients.map((c) => (
          <li key={c.link_id}>
            <button className="item" onClick={() => setSelected(c)} disabled={!c.can_view_workouts && !c.can_view_body}>
              <strong>{c.first_name}</strong>
              <span className="muted">
                {c.can_view_workouts ? `${ago(c.last_workout)} · ${c.workouts_7d} this week` : c.can_view_body ? 'Shares body weight only' : 'Nothing shared by this client'}
              </span>
            </button>
          </li>
        ))}
      </ul>
      <button className="secondary" onClick={invite}>Invite a client</button>

      {trainers.length > 0 && (
        <>
          <h2>Your trainers</h2>
          {trainers.map((t) => (
            <div className="card" key={t.link_id}>
              <h3>{t.first_name} can see</h3>
              {perms.map(([key, label]) => (
                <label className="switch" key={key}>
                  <input type="checkbox" checked={t[key]} onChange={() => toggle(t, key)} /> {label}
                </label>
              ))}
              <button className="ghost danger" onClick={async () => { await api(`/coach/links/${t.link_id}`, { method: 'DELETE' }); load(); }}>
                Stop sharing with {t.first_name}
              </button>
            </div>
          ))}
        </>
      )}
    </section>
  );
}
