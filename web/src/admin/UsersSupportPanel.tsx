import { useEffect, useState } from 'react';
import { adminApi, fmtDate, fmtDateTime, type AdminUser } from './adminApi';

interface UserRow {
  id: string;
  telegram_id: number;
  first_name: string;
  username: string | null;
  unit: string;
  is_trainer: boolean;
  onboarded_at: string | null;
  discoverable: boolean;
  suspended: boolean;
  created_at: string;
  has_pin: boolean;
  pin_failed_attempts: number;
  pin_locked_until: string | null;
  workout_count: number;
  last_workout_at: string | null;
  client_count: number;
}

interface UserDetail {
  user: UserRow & { language: string; week_start: number };
  subscription: { status: 'trialing' | 'active' | 'expired'; days_left: number; expires_at: string | null; trial_ends_at: string | null; plan_name: string | null };
  member_profile: { birth_date: string | null; gender: string | null; height_cm: number | null; target_weight_kg: number | null; goals: string[]; experience: string | null; days_per_week: number | null } | null;
  coach_profile: { full_name: string | null; gym_name: string | null; location: string | null; years_experience: number | null; specializations: string[] } | null;
  recent_workouts: { id: string; name: string; started_at: string; ended_at: string; deload: boolean }[];
  coach_links: { id: string; status: string; trainer_name: string; trainee_name: string | null; accepted_at: string | null }[];
  custom_exercises: { id: string; name: string; category: string | null; kind: string; has_media: boolean }[];
  audit_history: { id: string; admin_email: string; admin_role: string; action: string; details: Record<string, unknown>; created_at: string }[];
}

const FILTERS: [string, string][] = [
  ['all', 'All users'],
  ['trainers', 'Trainers'],
  ['members', 'Members'],
  ['pin_locked', 'PIN locked'],
  ['suspended', 'Suspended'],
];

export function UsersSupportPanel({ tick, actor }: { tick: number; actor: AdminUser }) {
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState('all');
  const [users, setUsers] = useState<UserRow[] | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<UserDetail | null>(null);
  const [note, setNote] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const canSupport = actor.permissions.includes('support_actions');
  const canSuspend = actor.permissions.includes('suspend_users');
  const canBilling = actor.permissions.includes('manage_billing');

  const loadList = () => {
    const p = new URLSearchParams({ filter, limit: '50' });
    if (q.trim()) p.set('q', q.trim());
    return adminApi<UserRow[]>(`/users?${p}`).then(setUsers).catch((e: Error) => setErr(e.message));
  };

  const loadDetail = (id: string) =>
    adminApi<UserDetail>(`/users/${id}`).then(setDetail).catch((e: Error) => setErr(e.message));

  useEffect(() => {
    const t = setTimeout(() => { void loadList(); }, 180);
    return () => clearTimeout(t);
  }, [q, filter, tick]);

  useEffect(() => {
    if (selectedId) void loadDetail(selectedId);
    else setDetail(null);
  }, [selectedId, tick]);

  async function runAction(
    action: 'unlock_pin' | 'clear_pin' | 'suspend' | 'unsuspend' | 'set_trainer' | 'set_discoverable' | 'grant_days' | 'revoke_subscription' | 'note',
    extra: { value?: boolean; days?: number; note?: string } = {},
  ) {
    if (!selectedId) return;
    if (action === 'clear_pin' && !confirm('Clear this customer’s forgotten PIN? They will be able to open the app without a PIN and set a new one.')) return;
    if (action === 'suspend' && !confirm('Suspend this account? They will be blocked from calling user APIs until unsuspended.')) return;
    setBusy(true); setErr(''); setMsg('');
    try {
      await adminApi(`/users/${selectedId}/support`, { body: { action, ...extra } });
      if (action === 'note') setNote('');
      setMsg(`Action “${action}” completed and logged.`);
      await Promise.all([loadList(), loadDetail(selectedId)]);
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  }

  return (
    <>
      <div className="adm-toolbar">
        <div className="adm-filters">
          {FILTERS.map(([k, label]) => (
            <button key={k} className={`adm-pill${filter === k ? ' on' : ''}`} onClick={() => setFilter(k)}>{label}</button>
          ))}
        </div>
        <input
          className="adm-input"
          style={{ maxWidth: 320 }}
          type="search"
          placeholder="Search name, @username, Telegram ID or UUID"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      </div>

      {msg && <p className="adm-notice">{msg}</p>}
      {err && <p className="adm-notice err">{err}</p>}

      <div className="adm-users-layout">
        <div className="adm-table-wrap">
          {!users ? (
            <p className="adm-muted" style={{ padding: 18 }}>Loading users…</p>
          ) : users.length === 0 ? (
            <p className="adm-muted" style={{ padding: 18 }}>No matching users found.</p>
          ) : (
            <table className="adm-table">
              <thead>
                <tr>
                  <th>User</th>
                  <th>Role</th>
                  <th>Status / Security</th>
                  <th>Activity</th>
                  <th>Joined</th>
                </tr>
              </thead>
              <tbody>
                {users.map((u) => {
                  const locked = u.pin_locked_until && new Date(u.pin_locked_until).getTime() > Date.now();
                  return (
                    <tr
                      key={u.id}
                      className={`click${selectedId === u.id ? ' selected' : ''}`}
                      onClick={() => setSelectedId(u.id)}
                    >
                      <td>
                        <strong>{u.first_name}</strong>
                        <div className="adm-muted">
                          {u.username ? `@${u.username} · ` : ''}TG {u.telegram_id}
                        </div>
                      </td>
                      <td>
                        <span className={`adm-badge ${u.is_trainer ? 'accent' : ''}`}>{u.is_trainer ? 'Trainer' : 'Member'}</span>
                        {u.is_trainer && u.client_count > 0 && <div className="adm-muted">{u.client_count} clients</div>}
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                          {u.suspended && <span className="adm-badge danger">Suspended</span>}
                          {!u.onboarded_at && <span className="adm-badge warn">Not onboarded</span>}
                          {u.has_pin && <span className={`adm-badge ${locked ? 'danger' : 'ok'}`}>{locked ? 'PIN locked' : 'PIN on'}</span>}
                        </div>
                      </td>
                      <td>
                        <div>{u.workout_count} workouts</div>
                        <div className="adm-muted">{u.last_workout_at ? `Last ${fmtDate(u.last_workout_at)}` : 'No sessions'}</div>
                      </td>
                      <td>{fmtDate(u.created_at)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        <aside className="adm-drawer">
          {!selectedId ? (
            <p className="adm-muted" style={{ margin: 0 }}>Select any user row to open Customer Support & account controls.</p>
          ) : !detail ? (
            <p className="adm-muted" style={{ margin: 0 }}>Loading customer record…</p>
          ) : (
            <>
              <div className="adm-toolbar">
                <div>
                  <h3 style={{ margin: 0 }}>{detail.user.first_name}</h3>
                  <div className="adm-muted">{detail.user.username ? `@${detail.user.username} · ` : ''}TG {detail.user.telegram_id}</div>
                </div>
                <button className="adm-btn adm-btn-ghost" onClick={() => setSelectedId(null)}>Close</button>
              </div>

              <div className="adm-muted adm-mono">{detail.user.id}</div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <span className="adm-badge">{detail.user.unit}</span>
                <span className="adm-badge">{detail.user.is_trainer ? 'Trainer' : 'Member'}</span>
                <span className={`adm-badge ${detail.user.suspended ? 'danger' : 'ok'}`}>
                  {detail.user.suspended ? 'Suspended' : 'Active'}
                </span>
                <span className={`adm-badge ${detail.subscription.status === 'active' ? 'ok' : detail.subscription.status === 'expired' ? 'danger' : 'accent'}`}>
                  {detail.subscription.status === 'active'
                    ? `Subscribed (${detail.subscription.days_left}d)`
                    : detail.subscription.status === 'trialing'
                      ? `Trial (${detail.subscription.days_left}d left)`
                      : 'Trial expired'}
                </span>
                {detail.user.has_pin && <span className="adm-badge accent">PIN enabled</span>}
              </div>

              {(canSupport || canSuspend || canBilling) && (
                <div className="adm-drawer-sec">
                  <h4>Support & Account Actions</h4>
                  <div className="adm-actions">
                    {canBilling && (
                      <>
                        <button className="adm-btn adm-btn-soft" disabled={busy} onClick={() => runAction('grant_days', { days: 30, note: 'Complimentary +30d grant' })}>
                          Grant +30 days
                        </button>
                        {detail.subscription.status === 'active' && (
                          <button className="adm-btn adm-btn-warn" disabled={busy} onClick={() => runAction('revoke_subscription')}>
                            Clear subscription
                          </button>
                        )}
                      </>
                    )}
                    {canSupport && detail.user.has_pin && (
                      <>
                        <button className="adm-btn adm-btn-soft" disabled={busy} onClick={() => runAction('unlock_pin')}>
                          Unlock PIN cooldown
                        </button>
                        <button className="adm-btn adm-btn-warn" disabled={busy} onClick={() => runAction('clear_pin')}>
                          Reset forgotten PIN
                        </button>
                      </>
                    )}
                    {canSupport && (
                      <button
                        className="adm-btn adm-btn-ghost"
                        disabled={busy}
                        onClick={() => runAction('set_discoverable', { value: !detail.user.discoverable })}
                      >
                        {detail.user.discoverable ? 'Hide from trainer search' : 'Allow trainer search'}
                      </button>
                    )}
                    {canSuspend && (
                      <>
                        <button
                          className="adm-btn adm-btn-ghost"
                          disabled={busy}
                          onClick={() => runAction('set_trainer', { value: !detail.user.is_trainer })}
                        >
                          {detail.user.is_trainer ? 'Switch to member' : 'Promote to trainer'}
                        </button>
                        <button
                          className={`adm-btn ${detail.user.suspended ? 'adm-btn-soft' : 'adm-btn-danger'}`}
                          disabled={busy}
                          onClick={() => runAction(detail.user.suspended ? 'unsuspend' : 'suspend')}
                        >
                          {detail.user.suspended ? 'Unsuspend user' : 'Suspend user'}
                        </button>
                      </>
                    )}
                  </div>
                </div>
              )}

              {canSupport && (
                <div className="adm-drawer-sec">
                  <h4>Add Support Note</h4>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <input
                      className="adm-input"
                      placeholder="Ticket ref or resolution note…"
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                    />
                    <button
                      className="adm-btn adm-btn-primary"
                      disabled={busy || !note.trim()}
                      onClick={() => runAction('note', { note: note.trim() })}
                    >
                      Log
                    </button>
                  </div>
                </div>
              )}

              {detail.coach_profile && (
                <div className="adm-drawer-sec">
                  <h4>Coach Profile</h4>
                  <div><strong>{detail.coach_profile.full_name || detail.user.first_name}</strong></div>
                  <div className="adm-muted">{[detail.coach_profile.gym_name, detail.coach_profile.location].filter(Boolean).join(', ') || 'No gym/location set'}</div>
                </div>
              )}

              {detail.recent_workouts.length > 0 && (
                <div className="adm-drawer-sec">
                  <h4>Recent Workouts ({detail.recent_workouts.length})</h4>
                  {detail.recent_workouts.slice(0, 5).map((w) => (
                    <div key={w.id} style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0', fontSize: 13 }}>
                      <span>{w.name}{w.deload ? ' (deload)' : ''}</span>
                      <span className="adm-muted">{fmtDate(w.started_at)}</span>
                    </div>
                  ))}
                </div>
              )}

              {detail.audit_history.length > 0 && (
                <div className="adm-drawer-sec">
                  <h4>Support & Audit Trail</h4>
                  {detail.audit_history.map((a) => (
                    <div key={a.id} style={{ padding: '6px 0', borderBottom: '1px solid var(--line)', fontSize: 12.5 }}>
                      <div><code className="adm-mono">{a.action}</code> · <span className="adm-muted">{a.admin_email}</span></div>
                      {typeof a.details?.note === 'string' && <div>{a.details.note}</div>}
                      <div className="adm-muted">{fmtDateTime(a.created_at)}</div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </aside>
      </div>
    </>
  );
}
