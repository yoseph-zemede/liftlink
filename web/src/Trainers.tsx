import { useEffect, useState } from 'react';
import { api, openTelegramChat } from './api';
import { UserAvatar } from './Photos';
import { placeLine } from './home';
import { Empty, PageHead } from './ui';
import { CoachProfileView, RatingLine } from './CoachProfile';

interface Trainer {
  link_id: string; user_id: string; first_name: string; username: string | null; telegram_id?: string | number | null;
  gym_name: string | null; location: string | null;
  has_photo?: boolean; photo_updated_at?: string | null;
  rating_average: number | null; rating_count: number;
  can_view_workouts: boolean; can_view_body: boolean; can_view_photos: boolean; can_view_profile: boolean;
}
const PERMS = [
  ['can_view_profile', 'Fitness profile and goals'],
  ['can_view_workouts', 'Workouts'],
  ['can_view_body', 'Body weight'],
  ['can_view_photos', 'Progress photos'],
] as const;

/** The people coaching you, with quick Telegram chat and controls for what each trainer may see. */
export function Trainers({ standalone = false, onChange }: { standalone?: boolean; onChange?: () => void }) {
  const [trainers, setTrainers] = useState<Trainer[] | null>(null);
  const [err, setErr] = useState('');
  const [viewing, setViewing] = useState<string | null>(null);
  const load = () => api<Trainer[]>('/coach/trainers').then(setTrainers).catch((e: Error) => { setErr(e.message); setTrainers([]); });
  useEffect(() => { void load(); }, []);

  async function toggle(t: Trainer, key: (typeof PERMS)[number][0]) {
    try { await api(`/coach/links/${t.link_id}/permissions`, { method: 'PATCH', body: { [key]: !t[key] } }); await load(); }
    catch (e) { setErr((e as Error).message); }
  }

  const body = (
    <>
      {standalone ? (
        <PageHead
          title="Coach"
          sub={trainers && trainers.length > 0 ? `${trainers.length} ${trainers.length === 1 ? 'trainer' : 'trainers'} coaching you` : undefined}
        />
      ) : (
        <h2>Your trainer</h2>
      )}
      {err && <p className="notice" role="alert">{err}</p>}
      {trainers && trainers.length === 0 && (
        standalone ? (
          <Empty icon="clients" title="No coach yet">
            When a trainer invites you and you accept, you can chat with them on Telegram, view their profile, and choose what they can see.
          </Empty>
        ) : (
          <p className="muted">No trainer yet. When a trainer invites you and you accept, you choose here what they can see.</p>
        )
      )}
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
            <button type="button" className="ghost fit" onClick={() => setViewing(t.user_id)}>View profile and leave a review</button>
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
            try { await api(`/coach/links/${t.link_id}`, { method: 'DELETE' }); await load(); onChange?.(); }
            catch (e) { setErr((e as Error).message); }
          }}>
            Stop working with {t.first_name}
          </button>
        </div>
      ))}
      {viewing && <CoachProfileView id={viewing} onClose={() => setViewing(null)} />}
    </>
  );

  return standalone ? <section>{body}</section> : body;
}
