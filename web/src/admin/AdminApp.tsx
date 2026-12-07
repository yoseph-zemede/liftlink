import { useEffect, useState } from 'react';
import {
  adminApi, getAdminToken, setAdminToken, type AdminPermission, type AdminUser, type RoleMetaMap,
} from './adminApi';
import { AuditPanel, ModerationPanel, OverviewPanel } from './OverviewModerationAudit';
import { UsersSupportPanel } from './UsersSupportPanel';
import { ExercisesPanel, SystemDevPanel, TeamPanel } from './ExercisesSystemTeam';
import { BillingAdminPanel } from './BillingAdminPanel';
import { TransactionsAdminPanel } from './TransactionsAdminPanel';
import { FeedbackAdminPanel } from './FeedbackAdminPanel';

type Section = 'overview' | 'users' | 'billing' | 'transactions' | 'feedback' | 'exercises' | 'moderation' | 'system' | 'audit' | 'team';

const NAV_ITEMS: { id: Section; label: string; perm: AdminPermission }[] = [
  { id: 'overview', label: 'Overview', perm: 'view_overview' },
  { id: 'users', label: 'Users & Support', perm: 'view_users' },
  { id: 'billing', label: 'Billing & Plans', perm: 'view_billing' },
  { id: 'transactions', label: 'Transactions & Reviews', perm: 'view_billing' },
  { id: 'feedback', label: 'Feedback & Contact', perm: 'view_users' },
  { id: 'exercises', label: 'Exercise Library', perm: 'manage_exercises' },
  { id: 'moderation', label: 'Moderation', perm: 'moderate_content' },
  { id: 'system', label: 'System & Dev', perm: 'view_telemetry' },
  { id: 'audit', label: 'Audit Log', perm: 'view_audit' },
  { id: 'team', label: 'Team & Roles', perm: 'manage_team' },
];

export function AdminApp() {
  const [dark, setDark] = useState(() => {
    try { return localStorage.getItem('ll.admin.theme') === 'dark'; } catch { return false; }
  });
  const [booting, setBooting] = useState(true);
  const [initialized, setInitialized] = useState(true);
  const [setupHint, setSetupHint] = useState<'admin_key' | 'bot_token'>('bot_token');
  const [actor, setActor] = useState<AdminUser | null>(null);
  const [roles, setRoles] = useState<RoleMetaMap>({});
  const [section, setSection] = useState<Section>('overview');
  const [tick, setTick] = useState(0);
  const [notif, setNotif] = useState<{ pending_reviews: number; unread_feedback: number }>({
    pending_reviews: 0,
    unread_feedback: 0,
  });

  // Auth form fields
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [setupKey, setSetupKey] = useState('');
  const [authErr, setAuthErr] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    document.documentElement.dataset.adminTheme = dark ? 'dark' : 'light';
    try { localStorage.setItem('ll.admin.theme', dark ? 'dark' : 'light'); } catch { /* ignore */ }
  }, [dark]);

  async function initSession() {
    setBooting(true);
    try {
      const status = await adminApi<{ initialized: boolean; setupHint: 'admin_key' | 'bot_token'; roles: RoleMetaMap }>('/status');
      setInitialized(status.initialized);
      setSetupHint(status.setupHint);
      setRoles(status.roles);
      if (status.initialized && getAdminToken()) {
        try {
          const me = await adminApi<{ admin: AdminUser; roles: RoleMetaMap }>('/me');
          setActor(me.admin);
          setRoles(me.roles);
        } catch {
          setAdminToken(null);
        }
      }
    } catch (e) {
      setAuthErr((e as Error).message);
    } finally {
      setBooting(false);
    }
  }

  useEffect(() => { void initSession(); }, []);

  const loadNotifications = () => {
    if (!actor) return;
    adminApi<{ pending_reviews: number; unread_feedback: number }>('/notifications')
      .then(setNotif)
      .catch(() => undefined);
  };

  useEffect(() => {
    if (!actor) return;
    loadNotifications();
    const timer = window.setInterval(loadNotifications, 30_000);
    return () => window.clearInterval(timer);
  }, [actor?.id, tick, section]);

  async function submitAuth(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setAuthErr('');
    try {
      const endpoint = initialized ? '/login' : '/bootstrap';
      const body = initialized ? { email, password } : { name, email, password, setup_key: setupKey };
      const res = await adminApi<{ token: string; admin: AdminUser }>(endpoint, { method: 'POST', body });
      setAdminToken(res.token);
      setActor(res.admin);
      setInitialized(true);
      setPassword(''); setSetupKey('');
    } catch (ex) {
      setAuthErr((ex as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function signOut() {
    setAdminToken(null);
    setActor(null);
    setSection('overview');
  }

  if (booting) {
    return (
      <div className="adm-auth-wrap">
        <p className="adm-muted">Connecting to LiftLink Admin…</p>
      </div>
    );
  }

  if (!actor) {
    return (
      <div className="adm-auth-wrap">
        <form className="adm-auth-card" onSubmit={submitAuth}>
          <div className="adm-brand" style={{ marginBottom: 8 }}>
            <span className="adm-brand-badge">L</span>
            <span>LiftLink Admin</span>
          </div>
          <h2 style={{ margin: '8px 0 4px' }}>
            {initialized ? 'Operations & Admin Sign In' : 'Initialize First Owner Account'}
          </h2>
          <p className="adm-muted" style={{ marginTop: 0, marginBottom: 18 }}>
            {initialized
              ? 'For Owners, System Administrators, Customer Support, and Developers.'
              : 'Create the initial Owner account. Afterward you can invite Support, SysAdmin, and Developer staff.'}
          </p>

          {!initialized && (
            <label className="adm-field">
              <span>Owner full name</span>
              <input className="adm-input" required minLength={2} value={name} onChange={(e) => setName(e.target.value)} />
            </label>
          )}
          <label className="adm-field">
            <span>Email</span>
            <input className="adm-input" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          <label className="adm-field">
            <span>Password{!initialized ? ' (min 8 characters)' : ''}</span>
            <input className="adm-input" type="password" required minLength={initialized ? 1 : 8} value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
          {!initialized && (
            <label className="adm-field">
              <span>{setupHint === 'admin_key' ? 'Server ADMIN_KEY' : 'Telegram BOT_TOKEN (owner verification)'}</span>
              <input
                className="adm-input"
                type="password"
                required
                placeholder={setupHint === 'admin_key' ? 'Value of ADMIN_KEY env var' : 'Paste your BOT_TOKEN to verify ownership'}
                value={setupKey}
                onChange={(e) => setSetupKey(e.target.value)}
              />
            </label>
          )}
          {authErr && <p className="adm-notice err">{authErr}</p>}
          <button className="adm-btn adm-btn-primary" style={{ width: '100%', padding: '11px 16px' }} disabled={busy}>
            {busy ? 'Please wait…' : initialized ? 'Sign in' : 'Create Owner & Sign in'}
          </button>
        </form>
      </div>
    );
  }

  const allowedNav = NAV_ITEMS.filter((item) => actor.permissions.includes(item.perm));
  const activeNav = allowedNav.find((x) => x.id === section) ?? allowedNav[0];
  const roleLabel = roles[actor.role]?.label ?? actor.role;

  return (
    <div className="adm-shell">
      <aside className="adm-side">
        <div className="adm-brand">
          <span className="adm-brand-badge">L</span>
          <span>LiftLink Admin</span>
        </div>

        <nav className="adm-nav" aria-label="Admin sections">
          {allowedNav.map((item) => {
            const badge = item.id === 'transactions'
              ? notif.pending_reviews
              : item.id === 'feedback'
                ? notif.unread_feedback
                : 0;
            return (
              <button
                key={item.id}
                className={`adm-nav-btn${activeNav?.id === item.id ? ' on' : ''}`}
                onClick={() => setSection(item.id)}
              >
                <span>{item.label}</span>
                {badge > 0 && <span className="adm-nav-badge">{badge}</span>}
              </button>
            );
          })}
        </nav>

        <div className="adm-side-foot">
          <div>
            <div className="adm-me-name">{actor.name}</div>
            <div className="adm-me-email">{actor.email}</div>
          </div>
          <div><span className="adm-badge accent">{roleLabel}</span></div>
          <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
            <button className="adm-btn adm-btn-ghost" style={{ flex: 1 }} onClick={() => setDark((d) => !d)}>
              {dark ? 'Light' : 'Dark'}
            </button>
            <button className="adm-btn adm-btn-danger" style={{ flex: 1 }} onClick={signOut}>
              Sign out
            </button>
          </div>
        </div>
      </aside>

      <div className="adm-main">
        <header className="adm-topbar">
          <div>
            <strong style={{ fontSize: 17 }}>{activeNav?.label}</strong>
            <span className="adm-muted" style={{ marginLeft: 10, fontSize: 13 }}>
              {roles[actor.role]?.summary}
            </span>
          </div>
          <div className="adm-actions">
            {notif.pending_reviews > 0 && activeNav?.id !== 'transactions' && actor.permissions.includes('view_billing') && (
              <button className="adm-btn adm-btn-warn" onClick={() => setSection('transactions')}>
                {notif.pending_reviews} pending review{notif.pending_reviews === 1 ? '' : 's'}
              </button>
            )}
            {notif.unread_feedback > 0 && activeNav?.id !== 'feedback' && actor.permissions.includes('view_users') && (
              <button className="adm-btn adm-btn-soft" onClick={() => setSection('feedback')}>
                {notif.unread_feedback} new feedback
              </button>
            )}
            <button className="adm-btn adm-btn-ghost" onClick={() => setTick((t) => t + 1)}>
              Refresh data
            </button>
          </div>
        </header>

        <main className="adm-content">
          {activeNav?.id === 'overview' && <OverviewPanel tick={tick} onNavigate={(s) => setSection(s)} />}
          {activeNav?.id === 'users' && <UsersSupportPanel tick={tick} actor={actor} />}
          {activeNav?.id === 'billing' && <BillingAdminPanel tick={tick} actor={actor} />}
          {activeNav?.id === 'transactions' && <TransactionsAdminPanel tick={tick} actor={actor} onNotifyChange={loadNotifications} />}
          {activeNav?.id === 'feedback' && <FeedbackAdminPanel tick={tick} actor={actor} onNotifyChange={loadNotifications} />}
          {activeNav?.id === 'exercises' && <ExercisesPanel tick={tick} />}
          {activeNav?.id === 'moderation' && <ModerationPanel tick={tick} actor={actor} />}
          {activeNav?.id === 'system' && <SystemDevPanel tick={tick} />}
          {activeNav?.id === 'audit' && <AuditPanel tick={tick} />}
          {activeNav?.id === 'team' && <TeamPanel tick={tick} actor={actor} roles={roles} />}
        </main>
      </div>
    </div>
  );
}
