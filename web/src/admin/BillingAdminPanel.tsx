import { useEffect, useState } from 'react';
import { adminApi, fmtDateTime, type AdminUser } from './adminApi';

interface BillingSettingsState {
  trial_days: number;
  enforced: boolean;
  chapa_mode: 'test' | 'live';
  chapa_public_key: string;
  has_secret_key: boolean;
  secret_key_masked: string;
  has_encryption_key: boolean;
  encryption_key_masked: string;
  has_webhook_secret: boolean;
  webhook_secret_masked: string;
  chapa_ready: boolean;
}

interface SubPlan {
  id: string;
  name: string;
  description: string | null;
  price: number;
  currency: 'ETB' | 'USD';
  interval_unit: 'day' | 'month' | 'year';
  interval_count: number;
  badge: string | null;
  features: string[];
  active: boolean;
  sort_order: number;
}

interface PaymentRow {
  id: string;
  user_name: string | null;
  username: string | null;
  plan_name: string;
  tx_ref: string;
  amount: number;
  currency: string;
  status: 'pending' | 'paid' | 'failed';
  payment_method: string | null;
  verified_at: string | null;
  created_at: string;
}

interface BillingResponse {
  settings: BillingSettingsState;
  plans: SubPlan[];
  payments: PaymentRow[];
  metrics: { paid_subscribers: number; paid_transactions: number; total_revenue: number };
}

const fmtInterval = (count: number, unit: 'day' | 'month' | 'year') =>
  count === 1 ? `per ${unit}` : `every ${count} ${unit}s`;

export function BillingAdminPanel({ tick, actor }: { tick: number; actor: AdminUser }) {
  const canManage = actor.permissions.includes('manage_billing');
  const [data, setData] = useState<BillingResponse | null>(null);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  // Gateway & Trial Settings inputs
  const [trialDays, setTrialDays] = useState('14');
  const [enforced, setEnforced] = useState(true);
  const [mode, setMode] = useState<'test' | 'live'>('test');
  const [pubKey, setPubKey] = useState('');
  const [secKey, setSecKey] = useState('');
  const [encKey, setEncKey] = useState('');
  const [hookSecret, setHookSecret] = useState('');

  // Plan modal state
  const [editing, setEditing] = useState<{
    id?: string; name: string; description: string; price: string; currency: 'ETB' | 'USD';
    interval_unit: 'day' | 'month' | 'year'; interval_count: string; badge: string; featuresText: string; active: boolean; sort_order: string;
  } | null>(null);

  const load = () => adminApi<BillingResponse>('/billing').then((res) => {
    setData(res);
    setTrialDays(String(res.settings.trial_days));
    setEnforced(res.settings.enforced);
    setMode(res.settings.chapa_mode);
    setPubKey(res.settings.chapa_public_key);
  }).catch((e: Error) => setErr(e.message));

  useEffect(() => { void load(); }, [tick]);

  async function saveSettings(e: React.FormEvent) {
    e.preventDefault();
    const days = Math.round(Number(trialDays));
    if (!Number.isFinite(days) || days < 0 || days > 365) {
      setErr('Trial days must be between 0 and 365.');
      return;
    }
    setBusy(true); setErr(''); setMsg('');
    try {
      await adminApi('/billing/settings', {
        method: 'PUT',
        body: {
          trial_days: days,
          enforced,
          chapa_mode: mode,
          chapa_public_key: pubKey.trim() || null,
          ...(secKey.trim() ? { chapa_secret_key: secKey.trim() } : {}),
          ...(encKey.trim() ? { chapa_encryption_key: encKey.trim() } : {}),
          ...(hookSecret.trim() ? { chapa_webhook_secret: hookSecret.trim() } : {}),
        },
      });
      setSecKey(''); setEncKey(''); setHookSecret('');
      setMsg('Trial & Chapa gateway settings saved.');
      await load();
    } catch (ex) { setErr((ex as Error).message); }
    finally { setBusy(false); }
  }

  async function savePlan(e: React.FormEvent) {
    e.preventDefault();
    if (!editing) return;
    const price = Number(editing.price);
    const intervalCount = Math.round(Number(editing.interval_count));
    const sortOrder = Math.round(Number(editing.sort_order) || 0);
    if (!Number.isFinite(price) || price <= 0) { setErr('Enter a positive price.'); return; }
    if (!Number.isInteger(intervalCount) || intervalCount < 1 || intervalCount > 36) { setErr('Interval count must be between 1 and 36.'); return; }

    setBusy(true); setErr(''); setMsg('');
    const payload = {
      name: editing.name.trim(),
      description: editing.description.trim() || null,
      price,
      currency: editing.currency,
      interval_unit: editing.interval_unit,
      interval_count: intervalCount,
      badge: editing.badge.trim() || null,
      features: editing.featuresText.split('\n').map((s) => s.trim()).filter(Boolean),
      active: editing.active,
      sort_order: sortOrder,
    };
    try {
      if (editing.id) {
        await adminApi(`/billing/plans/${editing.id}`, { method: 'PATCH', body: payload });
        setMsg(`Updated plan “${payload.name}”.`);
      } else {
        await adminApi('/billing/plans', { method: 'POST', body: payload });
        setMsg(`Created plan “${payload.name}”.`);
      }
      setEditing(null);
      await load();
    } catch (ex) { setErr((ex as Error).message); }
    finally { setBusy(false); }
  }

  async function togglePlanActive(p: SubPlan) {
    setBusy(true); setErr(''); setMsg('');
    try {
      await adminApi(`/billing/plans/${p.id}`, { method: 'PATCH', body: { active: !p.active } });
      setMsg(`${p.name} ${p.active ? 'hidden from checkout' : 'activated'}.`);
      await load();
    } catch (ex) { setErr((ex as Error).message); }
    finally { setBusy(false); }
  }

  async function deletePlan(p: SubPlan) {
    if (!confirm(`Delete plan “${p.name}”? Existing payment history stays intact.`)) return;
    setBusy(true); setErr(''); setMsg('');
    try {
      await adminApi(`/billing/plans/${p.id}`, { method: 'DELETE' });
      setMsg(`Deleted “${p.name}”.`);
      await load();
    } catch (ex) { setErr((ex as Error).message); }
    finally { setBusy(false); }
  }

  async function verifyPayment(txRef: string) {
    setBusy(true); setErr(''); setMsg('');
    try {
      const r = await adminApi<{ paid: boolean; status: string }>(`/billing/payments/${encodeURIComponent(txRef)}/verify`, { method: 'POST', body: {} });
      setMsg(`Chapa status for ${txRef}: ${r.status}${r.paid ? ' (subscription activated)' : ''}`);
      await load();
    } catch (ex) { setErr((ex as Error).message); }
    finally { setBusy(false); }
  }

  if (!data) return err ? <p className="adm-notice err">{err}</p> : <p className="adm-muted">Loading billing & Chapa settings…</p>;

  const s = data.settings;
  const webhookUrl = `${window.location.origin}/api/webhooks/chapa`;

  return (
    <>
      {msg && <p className="adm-notice">{msg}</p>}
      {err && <p className="adm-notice err">{err}</p>}

      <div className="adm-grid-kpi">
        <div className="adm-kpi"><strong>{Number(data.metrics.total_revenue).toLocaleString()}</strong><span>Revenue collected</span></div>
        <div className="adm-kpi"><strong>{data.metrics.paid_transactions}</strong><span>Verified payments</span></div>
        <div className="adm-kpi"><strong>{data.metrics.paid_subscribers}</strong><span>Active paid subscribers</span></div>
        <div className="adm-kpi"><strong>{s.trial_days} days</strong><span>New-user free trial</span></div>
        <div className="adm-kpi">
          <strong><span className={`adm-badge ${s.chapa_ready ? 'ok' : 'warn'}`}>{s.chapa_ready ? `Chapa (${s.chapa_mode})` : 'Keys missing'}</span></strong>
          <span>Payment gateway status</span>
        </div>
      </div>

      <div className="adm-two">
        <form className="adm-card" onSubmit={saveSettings}>
          <div className="adm-toolbar" style={{ marginBottom: 12 }}>
            <h3 style={{ margin: 0 }}>Trial Policy & Chapa Keys</h3>
            <span className={`adm-badge ${s.chapa_ready ? 'ok' : 'warn'}`}>{s.chapa_ready ? 'Ready' : 'Needs Public + Secret Key'}</span>
          </div>

          <div className="adm-two">
            <label className="adm-field">
              <span>Free trial duration (days)</span>
              <input className="adm-input" type="number" min={0} max={365} disabled={!canManage} value={trialDays} onChange={(e) => setTrialDays(e.target.value)} />
            </label>
            <label className="adm-field">
              <span>Chapa environment</span>
              <select className="adm-select" disabled={!canManage} value={mode} onChange={(e) => setMode(e.target.value as 'test' | 'live')}>
                <option value="test">Test / Sandbox</option>
                <option value="live">Live / Production</option>
              </select>
            </label>
          </div>

          <label style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14, cursor: canManage ? 'pointer' : 'default' }}>
            <input type="checkbox" disabled={!canManage} checked={enforced} onChange={(e) => setEnforced(e.target.checked)} />
            <span>Require active subscription once the free trial expires</span>
          </label>

          <label className="adm-field">
            <span>Chapa Public Key</span>
            <input className="adm-input adm-mono" disabled={!canManage} placeholder="CHAPUBK_TEST-..." value={pubKey} onChange={(e) => setPubKey(e.target.value)} />
          </label>

          <label className="adm-field">
            <span>Chapa Secret Key {s.has_secret_key && <span className="adm-badge ok">Saved: {s.secret_key_masked}</span>}</span>
            <input
              className="adm-input adm-mono"
              type="password"
              disabled={!canManage}
              placeholder={s.has_secret_key ? 'Leave blank to keep existing secret key' : 'CHASECK_TEST-...'}
              value={secKey}
              onChange={(e) => setSecKey(e.target.value)}
            />
          </label>

          <label className="adm-field">
            <span>Chapa Encryption Key {s.has_encryption_key && <span className="adm-badge ok">Saved: {s.encryption_key_masked}</span>}</span>
            <input
              className="adm-input adm-mono"
              type="password"
              disabled={!canManage}
              placeholder={s.has_encryption_key ? 'Leave blank to keep existing encryption key' : 'Paste Chapa encryption key'}
              value={encKey}
              onChange={(e) => setEncKey(e.target.value)}
            />
          </label>

          <label className="adm-field">
            <span>Webhook Secret Hash (optional) {s.has_webhook_secret && <span className="adm-badge">Custom hash saved</span>}</span>
            <input
              className="adm-input adm-mono"
              type="password"
              disabled={!canManage}
              placeholder="Defaults to Secret Key verification if omitted"
              value={hookSecret}
              onChange={(e) => setHookSecret(e.target.value)}
            />
          </label>

          <p className="adm-muted" style={{ fontSize: 12.5 }}>
            Chapa Dashboard Webhook URL: <code className="adm-mono">{webhookUrl}</code>
          </p>

          {canManage && <button className="adm-btn adm-btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save Billing & Chapa Settings'}</button>}
        </form>

        <div className="adm-card">
          <div className="adm-toolbar" style={{ marginBottom: 12 }}>
            <h3 style={{ margin: 0 }}>Subscription Plans ({data.plans.length})</h3>
            {canManage && (
              <button
                className="adm-btn adm-btn-primary"
                onClick={() => setEditing({
                  name: '', description: '', price: '299', currency: 'ETB',
                  interval_unit: 'month', interval_count: '1', badge: '', featuresText: '', active: true, sort_order: String(data.plans.length + 1),
                })}
              >
                + New plan
              </button>
            )}
          </div>

          {data.plans.length === 0 ? <p className="adm-muted">No plans created yet.</p> : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {data.plans.map((p) => (
                <div key={p.id} style={{ border: '1px solid var(--line)', borderRadius: 12, padding: 14 }}>
                  <div className="adm-toolbar">
                    <div>
                      <strong>{p.name}</strong>
                      {p.badge && <span className="adm-badge accent" style={{ marginLeft: 8 }}>{p.badge}</span>}
                      <span className={`adm-badge ${p.active ? 'ok' : 'warn'}`} style={{ marginLeft: 6 }}>{p.active ? 'Active' : 'Hidden'}</span>
                    </div>
                    <strong style={{ fontSize: 17 }}>{Number(p.price).toLocaleString()} {p.currency} <span className="adm-muted" style={{ fontSize: 12.5 }}>{fmtInterval(p.interval_count, p.interval_unit)}</span></strong>
                  </div>
                  {p.description && <p className="adm-muted" style={{ margin: '6px 0' }}>{p.description}</p>}
                  {canManage && (
                    <div className="adm-actions" style={{ marginTop: 8 }}>
                      <button
                        className="adm-btn adm-btn-ghost"
                        onClick={() => setEditing({
                          id: p.id, name: p.name, description: p.description ?? '', price: String(p.price),
                          currency: p.currency, interval_unit: p.interval_unit, interval_count: String(p.interval_count),
                          badge: p.badge ?? '', featuresText: p.features.join('\n'), active: p.active, sort_order: String(p.sort_order),
                        })}
                      >
                        Edit
                      </button>
                      <button className="adm-btn adm-btn-soft" onClick={() => togglePlanActive(p)}>{p.active ? 'Disable' : 'Enable'}</button>
                      <button className="adm-btn adm-btn-danger" onClick={() => deletePlan(p)}>Delete</button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="adm-card">
        <h3>Recent Chapa Transactions ({data.payments.length})</h3>
        {data.payments.length === 0 ? <p className="adm-muted">No checkout attempts recorded yet.</p> : (
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead><tr><th>Customer</th><th>Plan</th><th>Amount</th><th>Status</th><th>tx_ref</th><th>Date</th><th /></tr></thead>
              <tbody>
                {data.payments.map((pay) => (
                  <tr key={pay.id}>
                    <td>
                      <strong>{pay.user_name ?? 'User'}</strong>
                      {pay.username && <div className="adm-muted">@{pay.username}</div>}
                    </td>
                    <td>{pay.plan_name}</td>
                    <td><strong>{Number(pay.amount).toLocaleString()} {pay.currency}</strong></td>
                    <td>
                      <span className={`adm-badge ${pay.status === 'paid' ? 'ok' : pay.status === 'failed' ? 'danger' : 'warn'}`}>
                        {pay.status}
                      </span>
                    </td>
                    <td className="adm-mono">{pay.tx_ref}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{fmtDateTime(pay.verified_at || pay.created_at)}</td>
                    <td>
                      {canManage && pay.status === 'pending' && (
                        <button className="adm-btn adm-btn-soft" disabled={busy} onClick={() => verifyPayment(pay.tx_ref)}>Verify</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {editing && (
        <div className="adm-modal-backdrop" role="dialog" aria-label={editing.id ? 'Edit plan' : 'Create plan'}>
          <form className="adm-modal" onSubmit={savePlan}>
            <div className="adm-toolbar" style={{ marginBottom: 14 }}>
              <h3 style={{ margin: 0 }}>{editing.id ? 'Edit subscription plan' : 'New subscription plan'}</h3>
              <button type="button" className="adm-btn adm-btn-ghost" onClick={() => setEditing(null)}>Close</button>
            </div>
            <label className="adm-field"><span>Plan name</span><input className="adm-input" required value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} /></label>
            <div className="adm-two">
              <label className="adm-field"><span>Price</span><input className="adm-input" type="number" step="0.01" min="1" required value={editing.price} onChange={(e) => setEditing({ ...editing, price: e.target.value })} /></label>
              <label className="adm-field">
                <span>Currency</span>
                <select className="adm-select" value={editing.currency} onChange={(e) => setEditing({ ...editing, currency: e.target.value as 'ETB' | 'USD' })}>
                  <option value="ETB">ETB (Ethiopian Birr)</option>
                  <option value="USD">USD</option>
                </select>
              </label>
            </div>
            <div className="adm-two">
              <label className="adm-field"><span>Every (count)</span><input className="adm-input" type="number" min="1" max="36" required value={editing.interval_count} onChange={(e) => setEditing({ ...editing, interval_count: e.target.value })} /></label>
              <label className="adm-field">
                <span>Billing unit</span>
                <select className="adm-select" value={editing.interval_unit} onChange={(e) => setEditing({ ...editing, interval_unit: e.target.value as 'day' | 'month' | 'year' })}>
                  <option value="day">Day(s)</option>
                  <option value="month">Month(s)</option>
                  <option value="year">Year(s)</option>
                </select>
              </label>
            </div>
            <div className="adm-two">
              <label className="adm-field"><span>Badge (optional)</span><input className="adm-input" placeholder="e.g. Save 30%, Popular" value={editing.badge} onChange={(e) => setEditing({ ...editing, badge: e.target.value })} /></label>
              <label className="adm-field"><span>Display order</span><input className="adm-input" type="number" min="0" value={editing.sort_order} onChange={(e) => setEditing({ ...editing, sort_order: e.target.value })} /></label>
            </div>
            <label className="adm-field"><span>Description</span><input className="adm-input" value={editing.description} onChange={(e) => setEditing({ ...editing, description: e.target.value })} /></label>
            <label className="adm-field">
              <span>Features (one per line)</span>
              <textarea className="adm-textarea" rows={3} value={editing.featuresText} onChange={(e) => setEditing({ ...editing, featuresText: e.target.value })} />
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
              <input type="checkbox" checked={editing.active} onChange={(e) => setEditing({ ...editing, active: e.target.checked })} />
              <span>Visible for checkout</span>
            </label>
            <div className="adm-actions">
              <button className="adm-btn adm-btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save plan'}</button>
              <button type="button" className="adm-btn adm-btn-ghost" onClick={() => setEditing(null)}>Cancel</button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
