import { useEffect, useRef, useState } from 'react';
import { adminApi, fmtDateTime, revealAdminEl, type AdminRole, type AdminUser, type RoleMetaMap } from './adminApi';

interface AdminExercise {
  id: string;
  owner_id: string | null;
  owner_name: string | null;
  name: string;
  category: string | null;
  equipment: string | null;
  kind: 'weights' | 'bodyweight' | 'timed' | 'cardio';
  primary_muscles: string[];
  instructions: string | null;
  media_url: string | null;
  resolved_media_url: string | null;
  media_kind: 'youtube' | 'video' | 'image' | null;
}

const CATEGORIES = ['Chest', 'Back', 'Shoulders', 'Arms', 'Legs', 'Glutes', 'Core', 'Cardio', 'Stretching and mobility', 'Full body', 'Other'];
const KINDS = ['weights', 'bodyweight', 'timed', 'cardio'] as const;

export function ExercisesPanel({ tick }: { tick: number }) {
  const [q, setQ] = useState('');
  const [scope, setScope] = useState<'all' | 'custom' | 'global'>('all');
  const [items, setItems] = useState<AdminExercise[] | null>(null);
  const [editing, setEditing] = useState<Partial<AdminExercise> | null>(null);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [modalErr, setModalErr] = useState('');
  const [modalNameErr, setModalNameErr] = useState('');
  const [busy, setBusy] = useState(false);
  const modalNameRef = useRef<HTMLInputElement>(null);

  const load = () => {
    const p = new URLSearchParams({ scope, limit: '60' });
    if (q.trim()) p.set('q', q.trim());
    return adminApi<AdminExercise[]>(`/exercises?${p}`).then(setItems).catch((e: Error) => setErr(e.message));
  };

  useEffect(() => {
    const t = setTimeout(() => { void load(); }, 180);
    return () => clearTimeout(t);
  }, [q, scope, tick]);

  async function save() {
    setModalErr('');
    if (!editing?.name?.trim()) {
      setModalNameErr('Exercise name is required.');
      revealAdminEl(modalNameRef.current);
      return;
    }
    setModalNameErr('');
    setBusy(true); setErr(''); setMsg('');
    const payload = {
      name: editing.name.trim(),
      category: editing.category ?? 'Other',
      equipment: editing.equipment ?? null,
      kind: editing.kind ?? 'weights',
      primary_muscles: editing.primary_muscles ?? [],
      instructions: editing.instructions ?? null,
      youtube_url: editing.media_url ?? null,
    };
    try {
      if (editing.id) {
        await adminApi(`/exercises/${editing.id}`, { method: 'PATCH', body: payload });
        setMsg(`Updated “${payload.name}”.`);
      } else {
        await adminApi('/exercises', { method: 'POST', body: payload });
        setMsg(`Created global exercise “${payload.name}”.`);
      }
      setEditing(null);
      await load();
    } catch (e) { setModalErr((e as Error).message); }
    finally { setBusy(false); }
  }

  async function remove(ex: AdminExercise) {
    if (!confirm(`Delete “${ex.name}”?`)) return;
    setErr(''); setMsg('');
    try {
      await adminApi(`/exercises/${ex.id}`, { method: 'DELETE' });
      setMsg(`Deleted “${ex.name}”.`);
      await load();
    } catch (e) { setErr((e as Error).message); }
  }

  return (
    <>
      <div className="adm-toolbar">
        <div className="adm-filters">
          {([['all', 'All'], ['custom', 'User custom'], ['global', 'Global catalog']] as const).map(([k, label]) => (
            <button key={k} className={`adm-pill${scope === k ? ' on' : ''}`} onClick={() => setScope(k)}>{label}</button>
          ))}
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <input className="adm-input" style={{ width: 260 }} type="search" placeholder="Search exercises…" value={q} onChange={(e) => setQ(e.target.value)} />
          <button
            className="adm-btn adm-btn-primary"
            onClick={() => {
              setModalErr(''); setModalNameErr('');
              setEditing({ name: '', category: 'Chest', equipment: '', kind: 'weights', primary_muscles: [], instructions: '', media_url: '' });
            }}
          >
            + New global exercise
          </button>
        </div>
      </div>

      {msg && <p className="adm-notice">{msg}</p>}
      {err && <p className="adm-notice err">{err}</p>}

      {!items ? <p className="adm-muted">Loading exercise library…</p> : (
        <div className="adm-table-wrap">
          <table className="adm-table">
            <thead>
              <tr><th>Exercise</th><th>Category / Muscles</th><th>Scope</th><th>Media</th><th /></tr>
            </thead>
            <tbody>
              {items.map((ex) => (
                <tr key={ex.id}>
                  <td>
                    <strong>{ex.name}</strong>
                    <div className="adm-muted">{[ex.kind, ex.equipment].filter(Boolean).join(' · ')}</div>
                  </td>
                  <td>
                    <div>{ex.category ?? '—'}</div>
                    <div className="adm-muted">{ex.primary_muscles.join(', ') || '—'}</div>
                  </td>
                  <td>
                    <span className={`adm-badge ${ex.owner_id ? 'accent' : ''}`}>
                      {ex.owner_id ? `Custom (${ex.owner_name ?? 'user'})` : 'Global'}
                    </span>
                  </td>
                  <td>
                    {ex.media_kind ? (
                      <span className="adm-badge ok">{ex.media_kind === 'youtube' ? 'YouTube' : ex.media_kind}</span>
                    ) : (
                      <span className="adm-muted">None</span>
                    )}
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <button className="adm-btn adm-btn-ghost" onClick={() => { setModalErr(''); setModalNameErr(''); setEditing({ ...ex, media_url: ex.media_url ?? '' }); }}>Edit</button>{' '}
                    <button className="adm-btn adm-btn-danger" onClick={() => remove(ex)}>Delete</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {editing && (
        <div className="adm-modal-backdrop" role="dialog" aria-label={editing.id ? 'Edit exercise' : 'New exercise'}>
          <div className="adm-modal">
            <div className="adm-toolbar" style={{ marginBottom: 14 }}>
              <h3 style={{ margin: 0 }}>{editing.id ? 'Edit exercise' : 'New global exercise'}</h3>
              <button className="adm-btn adm-btn-ghost" onClick={() => setEditing(null)}>Close</button>
            </div>
            <label className="adm-field">
              <span>Name</span>
              <input
                ref={modalNameRef}
                className={`adm-input${modalNameErr ? ' adm-input-err' : ''}`}
                value={editing.name ?? ''}
                onChange={(e) => { setEditing({ ...editing, name: e.target.value }); if (modalNameErr && e.target.value.trim()) setModalNameErr(''); }}
              />
              {modalNameErr && <p className="adm-field-err" role="alert">{modalNameErr}</p>}
            </label>
            <div className="adm-two">
              <label className="adm-field">
                <span>Category</span>
                <select className="adm-select" value={editing.category ?? 'Other'} onChange={(e) => setEditing({ ...editing, category: e.target.value })}>
                  {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </label>
              <label className="adm-field">
                <span>Type</span>
                <select className="adm-select" value={editing.kind ?? 'weights'} onChange={(e) => setEditing({ ...editing, kind: e.target.value as AdminExercise['kind'] })}>
                  {KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
                </select>
              </label>
            </div>
            <label className="adm-field">
              <span>Equipment</span>
              <input className="adm-input" value={editing.equipment ?? ''} onChange={(e) => setEditing({ ...editing, equipment: e.target.value })} />
            </label>
            <label className="adm-field">
              <span>Primary muscles (comma-separated)</span>
              <input
                className="adm-input"
                value={(editing.primary_muscles ?? []).join(', ')}
                onChange={(e) => setEditing({ ...editing, primary_muscles: e.target.value.split(',').map((s) => s.trim()).filter(Boolean) })}
              />
            </label>
            <label className="adm-field">
              <span>YouTube URL</span>
              <input className="adm-input" placeholder="https://youtube.com/watch?v=..." value={editing.media_url ?? ''} onChange={(e) => setEditing({ ...editing, media_url: e.target.value })} />
            </label>
            <label className="adm-field">
              <span>Instructions</span>
              <textarea className="adm-textarea" rows={3} value={editing.instructions ?? ''} onChange={(e) => setEditing({ ...editing, instructions: e.target.value })} />
            </label>
            {modalErr && <p className="adm-notice err" role="alert">{modalErr}</p>}
            <div className="adm-actions">
              <button className="adm-btn adm-btn-primary" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save exercise'}</button>
              <button className="adm-btn adm-btn-ghost" onClick={() => { setModalErr(''); setModalNameErr(''); setEditing(null); }}>Cancel</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

interface SystemPayload {
  runtime: { node: string; platform: string; uptime_seconds: number; env: string; vercel: boolean; rss_mb: number; heap_used_mb: number; heap_total_mb: number };
  config: { media_cdn_configured: boolean; allow_dev_auth: boolean; review_min_days: number; admin_key_configured: boolean; bot_username: string; mini_app_short_name: string };
  database: { version: string; size_mb: number; pool: { total: number; idle: number; waiting: number }; tables: Record<string, number> };
  telemetry: { summary: { total_requests: number; errors_4xx: number; errors_5xx: number; avg_ms: number }; recent: { at: string; method: string; path: string; status: number; ms: number }[] };
}

export function SystemDevPanel({ tick }: { tick: number }) {
  const [data, setData] = useState<SystemPayload | null>(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    adminApi<SystemPayload>('/system').then(setData).catch((e: Error) => setErr(e.message));
  }, [tick]);

  if (err) return <p className="adm-notice err">{err}</p>;
  if (!data) return <p className="adm-muted">Collecting system & telemetry metrics…</p>;

  const r = data.runtime;
  const d = data.database;
  const t = data.telemetry;

  return (
    <>
      <div className="adm-grid-kpi">
        <div className="adm-kpi"><strong>{r.node}</strong><span>Node runtime ({r.platform})</span></div>
        <div className="adm-kpi"><strong>{r.heap_used_mb} / {r.heap_total_mb} MB</strong><span>V8 Heap (RSS {r.rss_mb} MB)</span></div>
        <div className="adm-kpi"><strong>{r.uptime_seconds}s</strong><span>Process uptime ({r.vercel ? 'Vercel' : r.env})</span></div>
        <div className="adm-kpi"><strong>{d.size_mb} MB</strong><span>PostgreSQL size</span></div>
        <div className="adm-kpi"><strong>{d.pool.total} / {d.pool.idle} / {d.pool.waiting}</strong><span>DB pool total / idle / waiting</span></div>
        <div className="adm-kpi"><strong>{t.summary.avg_ms} ms</strong><span>Avg API latency ({t.summary.total_requests} reqs)</span></div>
        <div className="adm-kpi"><strong>{t.summary.errors_4xx} / {t.summary.errors_5xx}</strong><span>4xx / 5xx errors</span></div>
      </div>

      <div className="adm-two">
        <div className="adm-card">
          <h3>Database Table Counts</h3>
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead><tr><th>Table</th><th>Rows</th></tr></thead>
              <tbody>
                {Object.entries(d.tables).map(([name, count]) => (
                  <tr key={name}>
                    <td><code className="adm-mono">{name}</code></td>
                    <td>{Number(count).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="adm-muted" style={{ marginBottom: 0, marginTop: 10 }}>{d.version}</p>
        </div>

        <div className="adm-card">
          <h3>Environment & Integrations (secrets redacted)</h3>
          <div className="adm-table-wrap">
            <table className="adm-table">
              <tbody>
                <tr><td>Telegram Bot</td><td><code className="adm-mono">@{data.config.bot_username} / {data.config.mini_app_short_name}</code></td></tr>
                <tr><td>Media CDN Configured</td><td><span className={`adm-badge ${data.config.media_cdn_configured ? 'ok' : 'warn'}`}>{String(data.config.media_cdn_configured)}</span></td></tr>
                <tr><td>Dedicated ADMIN_KEY</td><td><span className={`adm-badge ${data.config.admin_key_configured ? 'ok' : ''}`}>{String(data.config.admin_key_configured)}</span></td></tr>
                <tr><td>ALLOW_DEV_AUTH</td><td><span className={`adm-badge ${data.config.allow_dev_auth ? 'warn' : 'ok'}`}>{String(data.config.allow_dev_auth)}</span></td></tr>
                <tr><td>Coach Review Min Days</td><td>{data.config.review_min_days} days</td></tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="adm-card">
        <h3>Recent API Telemetry (in-memory ring buffer)</h3>
        {t.recent.length === 0 ? <p className="adm-muted">No API requests recorded on this instance yet.</p> : (
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead><tr><th>Time</th><th>Method</th><th>Endpoint</th><th>Status</th><th>Latency</th></tr></thead>
              <tbody>
                {t.recent.map((req, idx) => (
                  <tr key={idx}>
                    <td style={{ whiteSpace: 'nowrap' }}>{fmtDateTime(req.at)}</td>
                    <td><code className="adm-mono">{req.method}</code></td>
                    <td><code className="adm-mono">{req.path}</code></td>
                    <td>
                      <span className={`adm-badge ${req.status >= 500 ? 'danger' : req.status >= 400 ? 'warn' : 'ok'}`}>
                        {req.status}
                      </span>
                    </td>
                    <td>{req.ms} ms</td>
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

interface StaffMember {
  id: string;
  email: string;
  name: string;
  role: AdminRole;
  active: boolean;
  last_login_at: string | null;
  created_at: string;
}

export function TeamPanel({ tick, actor, roles }: { tick: number; actor: AdminUser; roles: RoleMetaMap }) {
  const [members, setMembers] = useState<StaffMember[] | null>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<AdminRole>('support');
  const [password, setPassword] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const load = () => adminApi<StaffMember[]>('/team').then(setMembers).catch((e: Error) => setErr(e.message));
  useEffect(() => { void load(); }, [tick]);

  async function createMember(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setErr(''); setMsg('');
    try {
      await adminApi('/team', { method: 'POST', body: { name, email, role, password } });
      setName(''); setEmail(''); setPassword('');
      setMsg('Staff account created.');
      await load();
    } catch (ex) { setErr((ex as Error).message); }
    finally { setBusy(false); }
  }

  async function patchMember(id: string, body: Record<string, unknown>, label: string) {
    setBusy(true); setErr(''); setMsg('');
    try {
      await adminApi(`/team/${id}`, { method: 'PATCH', body });
      setMsg(label);
      await load();
    } catch (ex) { setErr((ex as Error).message); }
    finally { setBusy(false); }
  }

  return (
    <>
      {msg && <p className="adm-notice">{msg}</p>}
      {err && <p className="adm-notice err">{err}</p>}

      <div className="adm-two">
        <form className="adm-card" onSubmit={createMember}>
          <h3>Add Team Member</h3>
          <label className="adm-field"><span>Full name</span><input className="adm-input" required value={name} onChange={(e) => setName(e.target.value)} /></label>
          <label className="adm-field"><span>Work email</span><input className="adm-input" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
          <div className="adm-two">
            <label className="adm-field">
              <span>Role</span>
              <select className="adm-select" value={role} onChange={(e) => setRole(e.target.value as AdminRole)}>
                {Object.entries(roles).map(([k, meta]) => (
                  <option key={k} value={k} disabled={k === 'owner' && actor.role !== 'owner'}>{meta.label}</option>
                ))}
              </select>
            </label>
            <label className="adm-field"><span>Initial password (min 8)</span><input className="adm-input" type="password" minLength={8} required value={password} onChange={(e) => setPassword(e.target.value)} /></label>
          </div>
          <button className="adm-btn adm-btn-primary" disabled={busy}>Create staff account</button>
        </form>

        <div className="adm-card">
          <h3>Role Access Matrix</h3>
          {Object.entries(roles).map(([k, meta]) => (
            <div key={k} style={{ padding: '8px 0', borderBottom: '1px solid var(--line)' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <strong>{meta.label}</strong>
                <span className="adm-badge">{meta.permissions.length} permissions</span>
              </div>
              <div className="adm-muted" style={{ fontSize: 12.5 }}>{meta.summary}</div>
            </div>
          ))}
        </div>
      </div>

      <div className="adm-card">
        <h3>Admin & Operations Team</h3>
        {!members ? <p className="adm-muted">Loading team…</p> : (
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead><tr><th>Name / Email</th><th>Role</th><th>Status</th><th>Last login</th><th /></tr></thead>
              <tbody>
                {members.map((m) => (
                  <tr key={m.id}>
                    <td>
                      <strong>{m.name}</strong>{m.id === actor.id && <span className="adm-badge accent" style={{ marginLeft: 6 }}>You</span>}
                      <div className="adm-muted">{m.email}</div>
                    </td>
                    <td>
                      <select
                        className="adm-select"
                        style={{ width: 'auto' }}
                        value={m.role}
                        disabled={busy || (m.role === 'owner' && actor.role !== 'owner')}
                        onChange={(e) => patchMember(m.id, { role: e.target.value }, `Updated ${m.name}’s role.`)}
                      >
                        {Object.entries(roles).map(([k, meta]) => (
                          <option key={k} value={k} disabled={k === 'owner' && actor.role !== 'owner'}>{meta.label}</option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <span className={`adm-badge ${m.active ? 'ok' : 'danger'}`}>{m.active ? 'Active' : 'Disabled'}</span>
                    </td>
                    <td>{fmtDateTime(m.last_login_at)}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      {m.id !== actor.id && (
                        <button
                          className={`adm-btn ${m.active ? 'adm-btn-danger' : 'adm-btn-soft'}`}
                          disabled={busy || (m.role === 'owner' && actor.role !== 'owner')}
                          onClick={() => patchMember(m.id, { active: !m.active }, `${m.name} ${m.active ? 'disabled' : 're-enabled'}.`)}
                        >
                          {m.active ? 'Disable' : 'Enable'}
                        </button>
                      )}
                    </td>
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
