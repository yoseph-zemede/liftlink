import { useEffect, useState } from 'react';
import { adminApi, fmtDate, fmtDateTime, type AdminUser } from './adminApi';

interface DayPoint { label: string; value: number }
interface OverviewData {
  kpis: {
    total_users: number;
    onboarded_users: number;
    trainers: number;
    suspended_users: number;
    pin_users: number;
    active_7d: number;
    active_30d: number;
    total_workouts: number;
    workouts_7d: number;
    total_sets: number;
    active_coach_links: number;
    custom_exercises: number;
    catalog_exercises: number;
    pending_reviews?: number;
    unread_feedback?: number;
  };
  signups_30d: DayPoint[];
  workouts_30d: DayPoint[];
  top_exercises: { id: string; name: string; category: string | null; uses: number; is_custom: boolean }[];
}

function MiniBarChart({ points, label }: { points: DayPoint[]; label: string }) {
  const max = Math.max(1, ...points.map((p) => p.value));
  const w = 540;
  const h = 130;
  const step = points.length ? w / points.length : w;
  return (
    <svg className="adm-chart" viewBox={`0 0 ${w} ${h + 22}`} role="img" aria-label={label}>
      {points.map((p, i) => {
        const barH = Math.max(2, (p.value / max) * (h - 14));
        const x = i * step + 2;
        const bw = Math.max(4, step - 4);
        const y = h - barH;
        const showTick = i === 0 || i === points.length - 1 || i % 7 === 0;
        return (
          <g key={p.label + i}>
            <title>{`${p.label}: ${p.value}`}</title>
            <rect x={x} y={y} width={bw} height={barH} rx={3} fill={p.value > 0 ? 'var(--accent)' : 'var(--line)'} />
            {showTick && (
              <text x={x + bw / 2} y={h + 15} textAnchor="middle" fill="var(--muted)" fontSize="10">{p.label}</text>
            )}
          </g>
        );
      })}
    </svg>
  );
}

export function OverviewPanel({ tick, onNavigate }: { tick: number; onNavigate?: (s: 'transactions' | 'feedback') => void }) {
  const [data, setData] = useState<OverviewData | null>(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    adminApi<OverviewData>('/overview').then(setData).catch((e: Error) => setErr(e.message));
  }, [tick]);

  if (err) return <p className="adm-notice err">{err}</p>;
  if (!data) return <p className="adm-muted">Loading platform overview…</p>;

  const k = data.kpis;
  const cards: [string | number, string][] = [
    [k.total_users.toLocaleString(), 'Total users'],
    [k.active_7d.toLocaleString(), 'Active users (7d)'],
    [k.active_30d.toLocaleString(), 'Active users (30d)'],
    [k.trainers.toLocaleString(), 'Trainers'],
    [k.total_workouts.toLocaleString(), 'Workouts logged'],
    [k.workouts_7d.toLocaleString(), 'Workouts (7d)'],
    [k.total_sets.toLocaleString(), 'Completed sets'],
    [k.active_coach_links.toLocaleString(), 'Coach-client links'],
    [k.custom_exercises.toLocaleString(), 'Custom exercises'],
    [k.pin_users.toLocaleString(), 'PIN lock enabled'],
    [k.suspended_users.toLocaleString(), 'Suspended accounts'],
  ];

  return (
    <>
      {((k.pending_reviews ?? 0) > 0 || (k.unread_feedback ?? 0) > 0) && (
        <div className="adm-alert">
          <div>
            <strong>Action needed</strong>
            <div className="adm-muted" style={{ fontSize: 13 }}>
              {(k.pending_reviews ?? 0) > 0 && `${k.pending_reviews} payment verification${k.pending_reviews === 1 ? '' : 's'} waiting for manual review. `}
              {(k.unread_feedback ?? 0) > 0 && `${k.unread_feedback} unread feedback message${k.unread_feedback === 1 ? '' : 's'}.`}
            </div>
          </div>
          <div className="adm-actions">
            {(k.pending_reviews ?? 0) > 0 && onNavigate && (
              <button className="adm-btn adm-btn-warn" onClick={() => onNavigate('transactions')}>
                Review payments ({k.pending_reviews})
              </button>
            )}
            {(k.unread_feedback ?? 0) > 0 && onNavigate && (
              <button className="adm-btn adm-btn-soft" onClick={() => onNavigate('feedback')}>
                Read feedback ({k.unread_feedback})
              </button>
            )}
          </div>
        </div>
      )}

      <div className="adm-grid-kpi">
        {cards.map(([val, label]) => (
          <div className="adm-kpi" key={label}>
            <strong>{val}</strong>
            <span>{label}</span>
          </div>
        ))}
      </div>

      <div className="adm-two">
        <div className="adm-card">
          <h3>New user signups (last 30 days)</h3>
          <MiniBarChart points={data.signups_30d} label="30-day user signups" />
        </div>
        <div className="adm-card">
          <h3>Workouts logged (last 30 days)</h3>
          <MiniBarChart points={data.workouts_30d} label="30-day workouts logged" />
        </div>
      </div>

      <div className="adm-card">
        <h3>Most logged exercises</h3>
        {data.top_exercises.length === 0 ? (
          <p className="adm-muted">No logged exercises yet.</p>
        ) : (
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead>
                <tr><th>Exercise</th><th>Category</th><th>Scope</th><th>Logged sessions</th></tr>
              </thead>
              <tbody>
                {data.top_exercises.map((e) => (
                  <tr key={e.id}>
                    <td><strong>{e.name}</strong></td>
                    <td>{e.category ?? '—'}</td>
                    <td><span className={`adm-badge ${e.is_custom ? 'accent' : ''}`}>{e.is_custom ? 'Custom' : 'Global'}</span></td>
                    <td>{e.uses.toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}

interface ModerationReview {
  id: string; rating: number; body: string | null; anonymous: boolean; created_at: string;
  coach_name: string; client_name: string;
}
interface ModerationComment {
  id: string; body: string; created_at: string; workout_name: string; author_name: string;
}

export function ModerationPanel({ tick, actor }: { tick: number; actor: AdminUser }) {
  const [data, setData] = useState<{ reviews: ModerationReview[]; comments: ModerationComment[] } | null>(null);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const canModerate = actor.permissions.includes('moderate_content');

  const load = () => adminApi<{ reviews: ModerationReview[]; comments: ModerationComment[] }>('/moderation')
    .then(setData)
    .catch((e: Error) => setErr(e.message));

  useEffect(() => { void load(); }, [tick]);

  async function removeItem(kind: 'reviews' | 'comments', id: string) {
    if (!confirm(`Delete this ${kind === 'reviews' ? 'review' : 'comment'} permanently?`)) return;
    setErr(''); setMsg('');
    try {
      await adminApi(`/${kind}/${id}`, { method: 'DELETE' });
      setMsg(kind === 'reviews' ? 'Review removed.' : 'Comment removed.');
      await load();
    } catch (e) { setErr((e as Error).message); }
  }

  return (
    <>
      {msg && <p className="adm-notice">{msg}</p>}
      {err && <p className="adm-notice err">{err}</p>}
      {!data ? <p className="adm-muted">Loading moderation feed…</p> : (
        <div className="adm-two">
          <div className="adm-card">
            <h3>Recent coach reviews ({data.reviews.length})</h3>
            {data.reviews.length === 0 ? <p className="adm-muted">No coach reviews yet.</p> : (
              <div className="adm-table-wrap">
                <table className="adm-table">
                  <thead><tr><th>Coach / Client</th><th>Review</th><th>Date</th><th /></tr></thead>
                  <tbody>
                    {data.reviews.map((r) => (
                      <tr key={r.id}>
                        <td>
                          <strong>{r.coach_name}</strong>
                          <div className="adm-muted">by {r.client_name}{r.anonymous ? ' (anonymous)' : ''}</div>
                        </td>
                        <td>
                          <span className="adm-badge warn">{r.rating} ★</span>
                          {r.body && <div style={{ marginTop: 4 }}>{r.body}</div>}
                        </td>
                        <td>{fmtDate(r.created_at)}</td>
                        <td>
                          {canModerate && <button className="adm-btn adm-btn-danger" onClick={() => removeItem('reviews', r.id)}>Remove</button>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="adm-card">
            <h3>Recent workout comments ({data.comments.length})</h3>
            {data.comments.length === 0 ? <p className="adm-muted">No workout comments yet.</p> : (
              <div className="adm-table-wrap">
                <table className="adm-table">
                  <thead><tr><th>Author / Workout</th><th>Comment</th><th>Date</th><th /></tr></thead>
                  <tbody>
                    {data.comments.map((c) => (
                      <tr key={c.id}>
                        <td>
                          <strong>{c.author_name}</strong>
                          <div className="adm-muted">{c.workout_name}</div>
                        </td>
                        <td>{c.body}</td>
                        <td>{fmtDate(c.created_at)}</td>
                        <td>
                          {canModerate && <button className="adm-btn adm-btn-danger" onClick={() => removeItem('comments', c.id)}>Remove</button>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}

interface AuditRow {
  id: string; admin_email: string; admin_role: string; action: string;
  target_type: string | null; target_id: string | null; details: Record<string, unknown>; created_at: string;
}

export function AuditPanel({ tick }: { tick: number }) {
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<AuditRow[] | null>(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    const t = setTimeout(() => {
      const p = new URLSearchParams({ limit: '60' });
      if (q.trim()) p.set('q', q.trim());
      adminApi<AuditRow[]>(`/audit?${p}`).then(setRows).catch((e: Error) => setErr(e.message));
    }, 180);
    return () => clearTimeout(t);
  }, [q, tick]);

  return (
    <div className="adm-card">
      <div className="adm-toolbar" style={{ marginBottom: 14 }}>
        <h3 style={{ margin: 0 }}>Immutable Security & Support Audit Log</h3>
        <input
          className="adm-input"
          style={{ maxWidth: 300 }}
          type="search"
          placeholder="Filter by actor, action or target ID"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      </div>
      {err && <p className="adm-notice err">{err}</p>}
      {!rows ? <p className="adm-muted">Loading audit logs…</p> : (
        <div className="adm-table-wrap">
          <table className="adm-table">
            <thead>
              <tr><th>When</th><th>Staff Member</th><th>Role</th><th>Action</th><th>Target</th><th>Details</th></tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td style={{ whiteSpace: 'nowrap' }}>{fmtDateTime(r.created_at)}</td>
                  <td>{r.admin_email}</td>
                  <td><span className="adm-badge">{r.admin_role}</span></td>
                  <td><code className="adm-mono">{r.action}</code></td>
                  <td className="adm-mono">{r.target_type ? `${r.target_type}:${r.target_id?.slice(0, 8) ?? ''}` : '—'}</td>
                  <td className="adm-mono" style={{ maxWidth: 320, wordBreak: 'break-word' }}>
                    {Object.keys(r.details).length > 0 ? JSON.stringify(r.details) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
