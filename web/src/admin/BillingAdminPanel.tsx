import { useEffect, useState } from 'react';
import { adminApi, fmtDateTime, type AdminUser } from './adminApi';

interface BillingSettingsState {
  trial_days: number;
  enforced: boolean;
  verify_et_enabled: boolean;
  verify_et_ready: boolean;
  has_verify_et_api_key: boolean;
  verify_et_api_key_masked: string;
  has_verify_et_webhook_secret: boolean;
  verify_et_telebirr: string;
  verify_et_cbe_account: string;
  verify_et_account_name: string;
  verify_et_instructions: string;
  verify_et_accounts?: { bank: string; enabled: boolean; account_number: string; account_name: string }[];
  verify_et_bank_catalog?: { id: string; label: string; hint: string }[];
  chapa_enabled: boolean;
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
  provider?: 'verify_et' | 'chapa';
  bank?: string | null;
  external_ref?: string | null;
  user_name: string | null;
  username: string | null;
  plan_name: string;
  tx_ref: string;
  amount: number;
  currency: string;
  status: 'pending' | 'pending_review' | 'paid' | 'failed' | 'rejected';
  payment_method: string | null;
  failure_reason?: string | null;
  review_note?: string | null;
  reviewed_by_email?: string | null;
  reviewed_at?: string | null;
  verified_at: string | null;
  created_at: string;
}

interface BillingResponse {
  settings: BillingSettingsState;
  plans: SubPlan[];
  payments: PaymentRow[];
  metrics: { paid_subscribers: number; paid_transactions: number; pending_reviews?: number; total_revenue: number };
}

const fmtInterval = (count: number, unit: 'day' | 'month' | 'year') =>
  count === 1 ? `per ${unit}` : `every ${count} ${unit}s`;

export function BillingAdminPanel({ tick, actor }: { tick: number; actor: AdminUser }) {
  const canManage = actor.permissions.includes('manage_billing');
  const [data, setData] = useState<BillingResponse | null>(null);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  // Trial & gateway fields
  const [trialDays, setTrialDays] = useState('14');
  const [enforced, setEnforced] = useState(true);

  const [vetEnabled, setVetEnabled] = useState(true);
  const [vetApiKey, setVetApiKey] = useState('');
  const [vetHookSecret, setVetHookSecret] = useState('');
  const [vetAccounts, setVetAccounts] = useState<{ bank: string; enabled: boolean; account_number: string; account_name: string }[]>([]);
  const [vetCatalog, setVetCatalog] = useState<{ id: string; label: string; hint?: string }[]>([]);
  const [vetInstructions, setVetInstructions] = useState('');

  const [chapaEnabled, setChapaEnabled] = useState(false);
  const [mode, setMode] = useState<'test' | 'live'>('test');
  const [pubKey, setPubKey] = useState('');
  const [secKey, setSecKey] = useState('');
  const [encKey, setEncKey] = useState('');
  const [hookSecret, setHookSecret] = useState('');

  // Plan modal & payment review state
  const [editing, setEditing] = useState<{
    id?: string; name: string; description: string; price: string; currency: 'ETB' | 'USD';
    interval_unit: 'day' | 'month' | 'year'; interval_count: string; badge: string; featuresText: string; active: boolean; sort_order: string;
  } | null>(null);
  const [txFilter, setTxFilter] = useState<'all' | 'review' | 'paid' | 'rejected'>('all');
  const [reviewModal, setReviewModal] = useState<{ pay: PaymentRow; decision: 'approve' | 'reject'; note: string } | null>(null);

  const load = () => adminApi<BillingResponse>('/billing').then((res) => {
    setData(res);
    const s = res.settings;
    setTrialDays(String(s.trial_days));
    setEnforced(s.enforced);
    setVetEnabled(s.verify_et_enabled);
    setVetCatalog(s.verify_et_bank_catalog ?? []);
    if (s.verify_et_accounts && s.verify_et_accounts.length > 0) {
      setVetAccounts(s.verify_et_accounts.map((a) => ({ ...a })));
    } else {
      const cat = s.verify_et_bank_catalog ?? [
        { id: 'telebirr', label: 'Telebirr' },
        { id: 'cbe', label: 'Commercial Bank of Ethiopia (CBE)' },
      ];
      setVetAccounts(cat.map((c) => ({
        bank: c.id,
        enabled: c.id === 'telebirr' ? Boolean(s.verify_et_telebirr) : c.id === 'cbe' ? Boolean(s.verify_et_cbe_account) : false,
        account_number: c.id === 'telebirr' ? (s.verify_et_telebirr ?? '') : c.id === 'cbe' ? (s.verify_et_cbe_account ?? '') : '',
        account_name: (c.id === 'telebirr' && s.verify_et_telebirr) || (c.id === 'cbe' && s.verify_et_cbe_account)
          ? (s.verify_et_account_name ?? '')
          : '',
      })));
    }
    setVetInstructions(s.verify_et_instructions ?? '');
    setChapaEnabled(s.chapa_enabled);
    setMode(s.chapa_mode);
    setPubKey(s.chapa_public_key);
  }).catch((e: Error) => setErr(e.message));

  useEffect(() => { void load(); }, [tick]);

  async function toggleGateway(field: 'verify_et_enabled' | 'chapa_enabled', next: boolean) {
    if (!canManage) return;
    setBusy(true); setErr(''); setMsg('');
    try {
      await adminApi('/billing/settings', { method: 'PUT', body: { [field]: next } });
      setMsg(`${field === 'verify_et_enabled' ? 'Verify.et' : 'Chapa'} ${next ? 'enabled' : 'disabled'}.`);
      await load();
    } catch (ex) { setErr((ex as Error).message); }
    finally { setBusy(false); }
  }

  async function savePolicyAndGateways(e: React.FormEvent) {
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
          verify_et_enabled: vetEnabled,
          ...(vetApiKey.trim() ? { verify_et_api_key: vetApiKey.trim() } : {}),
          ...(vetHookSecret.trim() ? { verify_et_webhook_secret: vetHookSecret.trim() } : {}),
          verify_et_accounts: vetAccounts.map((a) => ({
            bank: a.bank,
            enabled: a.enabled,
            account_number: a.account_number.trim(),
            account_name: a.account_name.trim(),
          })),
          verify_et_instructions: vetInstructions.trim() || null,
          chapa_enabled: chapaEnabled,
          chapa_mode: mode,
          chapa_public_key: pubKey.trim() || null,
          ...(secKey.trim() ? { chapa_secret_key: secKey.trim() } : {}),
          ...(encKey.trim() ? { chapa_encryption_key: encKey.trim() } : {}),
          ...(hookSecret.trim() ? { chapa_webhook_secret: hookSecret.trim() } : {}),
        },
      });
      setVetApiKey(''); setVetHookSecret(''); setSecKey(''); setEncKey(''); setHookSecret('');
      setMsg('Trial policy and payment gateway settings saved.');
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
      setMsg(`Verification status for ${txRef}: ${r.status}${r.paid ? ' (subscription activated)' : ''}`);
      await load();
    } catch (ex) { setErr((ex as Error).message); }
    finally { setBusy(false); }
  }

  async function submitReview(e: React.FormEvent) {
    e.preventDefault();
    if (!reviewModal) return;
    setBusy(true); setErr(''); setMsg('');
    try {
      await adminApi(`/billing/payments/${encodeURIComponent(reviewModal.pay.tx_ref)}/review`, {
        method: 'POST',
        body: { decision: reviewModal.decision, note: reviewModal.note.trim() || undefined },
      });
      setMsg(reviewModal.decision === 'approve'
        ? `Approved payment ${reviewModal.pay.external_ref || reviewModal.pay.tx_ref} — customer subscription activated.`
        : `Rejected payment ${reviewModal.pay.external_ref || reviewModal.pay.tx_ref}.`);
      setReviewModal(null);
      await load();
    } catch (ex) { setErr((ex as Error).message); }
    finally { setBusy(false); }
  }

  if (!data) return err ? <p className="adm-notice err">{err}</p> : <p className="adm-muted">Loading billing settings…</p>;

  const s = data.settings;
  const chapaWebhookUrl = `${window.location.origin}/api/webhooks/chapa`;
  const vetWebhookUrl = `${window.location.origin}/api/webhooks/verify-et`;
  const needsReviewCount = data.metrics.pending_reviews ?? data.payments.filter((p) => p.status === 'pending_review' || p.status === 'failed').length;
  const visiblePayments = data.payments.filter((p) => {
    if (txFilter === 'review') return p.status === 'pending_review' || p.status === 'failed' || p.status === 'pending';
    if (txFilter === 'paid') return p.status === 'paid';
    if (txFilter === 'rejected') return p.status === 'rejected' || p.status === 'failed';
    return true;
  });

  return (
    <>
      {msg && <p className="adm-notice">{msg}</p>}
      {err && <p className="adm-notice err">{err}</p>}

      <div className="adm-grid-kpi">
        <div className="adm-kpi"><strong>{Number(data.metrics.total_revenue).toLocaleString()}</strong><span>Revenue collected</span></div>
        <div className="adm-kpi"><strong>{data.metrics.paid_transactions}</strong><span>Verified payments</span></div>
        <div className="adm-kpi"><strong>{data.metrics.paid_subscribers}</strong><span>Active paid subscribers</span></div>
        <div className="adm-kpi">
          <strong style={needsReviewCount > 0 ? { color: 'var(--warn)' } : undefined}>{needsReviewCount}</strong>
          <span>Needs manual review</span>
        </div>
        <div className="adm-kpi"><strong>{s.trial_days} days</strong><span>New-user free trial</span></div>
        <div className="adm-kpi">
          <strong>
            <span className={`adm-badge ${s.verify_et_enabled && s.verify_et_ready ? 'ok' : s.verify_et_enabled ? 'warn' : ''}`}>
              {s.verify_et_enabled ? (s.verify_et_ready ? 'Verify.et On' : 'Verify.et No Key') : 'Verify.et Off'}
            </span>
          </strong>
          <span>Verify.et status</span>
        </div>
        <div className="adm-kpi">
          <strong>
            <span className={`adm-badge ${s.chapa_enabled && s.chapa_ready ? 'ok' : s.chapa_enabled ? 'warn' : ''}`}>
              {s.chapa_enabled ? (s.chapa_ready ? `Chapa On (${s.chapa_mode})` : 'Chapa No Keys') : 'Chapa Off'}
            </span>
          </strong>
          <span>Chapa status</span>
        </div>
      </div>

      <form onSubmit={savePolicyAndGateways} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div className="adm-card">
          <div className="adm-toolbar" style={{ marginBottom: 10 }}>
            <h3 style={{ margin: 0 }}>Trial Policy & Active Payment Gateways</h3>
            {canManage && <button className="adm-btn adm-btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save All Billing Settings'}</button>}
          </div>
          <div className="adm-two">
            <label className="adm-field" style={{ marginBottom: 0 }}>
              <span>Free trial duration for new users (days)</span>
              <input className="adm-input" type="number" min={0} max={365} disabled={!canManage} value={trialDays} onChange={(e) => setTrialDays(e.target.value)} />
            </label>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, paddingTop: 18 }}>
              <input id="enf-chk" type="checkbox" disabled={!canManage} checked={enforced} onChange={(e) => setEnforced(e.target.checked)} />
              <label htmlFor="enf-chk">Require subscription after trial expires (paywall)</label>
            </div>
          </div>
        </div>

        <div className="adm-two">
          <div className="adm-card" style={vetEnabled ? { borderColor: 'var(--accent)' } : undefined}>
            <div className="adm-toolbar" style={{ marginBottom: 12 }}>
              <div>
                <h3 style={{ margin: 0 }}>Verify.et (Telebirr, CBE & Banks)</h3>
                <span className="adm-muted" style={{ fontSize: 12.5 }}>Instant transfer verification — no business license needed</span>
              </div>
              {canManage ? (
                <button
                  type="button"
                  className={`adm-btn ${s.verify_et_enabled ? 'adm-btn-soft' : 'adm-btn-ghost'}`}
                  disabled={busy}
                  onClick={() => toggleGateway('verify_et_enabled', !s.verify_et_enabled)}
                >
                  {s.verify_et_enabled ? 'Enabled ✓' : 'Disabled (Enable)'}
                </button>
              ) : (
                <span className={`adm-badge ${s.verify_et_enabled ? 'ok' : ''}`}>{s.verify_et_enabled ? 'Enabled' : 'Disabled'}</span>
              )}
            </div>

            <label className="adm-field">
              <span>Verify.et API Key {s.has_verify_et_api_key && <span className="adm-badge ok">Saved: {s.verify_et_api_key_masked}</span>}</span>
              <input
                className="adm-input adm-mono"
                type="password"
                disabled={!canManage}
                placeholder={s.has_verify_et_api_key ? 'Leave blank to keep saved key' : 'VERIFY_BANK_ET_...'}
                value={vetApiKey}
                onChange={(e) => setVetApiKey(e.target.value)}
              />
            </label>

            <label className="adm-field">
              <span>Webhook Secret (optional) {s.has_verify_et_webhook_secret && <span className="adm-badge">Saved</span>}</span>
              <input
                className="adm-input adm-mono"
                type="password"
                disabled={!canManage}
                placeholder="whsec_..."
                value={vetHookSecret}
                onChange={(e) => setVetHookSecret(e.target.value)}
              />
            </label>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <span style={{ fontSize: 13, fontWeight: 600 }}>Receiving Wallets &amp; Banks (only enabled accounts appear to customers)</span>
              {vetAccounts.map((acct, idx) => {
                const label = vetCatalog.find((c) => c.id === acct.bank)?.label ?? acct.bank.toUpperCase();
                const updateAcct = (patch: Partial<typeof acct>) =>
                  setVetAccounts((prev) => prev.map((x, i) => (i === idx ? { ...x, ...patch } : x)));
                return (
                  <div
                    key={acct.bank}
                    style={{
                      padding: '10px 12px',
                      borderRadius: 10,
                      border: '1px solid var(--adm-line, #e2e8f0)',
                      background: acct.enabled ? 'var(--adm-surface, #fff)' : 'var(--adm-surface-2, #f8fafc)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 8,
                    }}
                  >
                    <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600, fontSize: 13.5, cursor: canManage ? 'pointer' : 'default' }}>
                      <input
                        type="checkbox"
                        disabled={!canManage}
                        checked={acct.enabled}
                        onChange={(e) => updateAcct({ enabled: e.target.checked })}
                      />
                      <span>{label}</span>
                    </label>
                    <div className="adm-two">
                      <label className="adm-field">
                        <span>{acct.bank === 'telebirr' || acct.bank === 'mpesa' ? 'Wallet Phone / ID' : 'Account Number'}</span>
                        <input
                          className="adm-input"
                          disabled={!canManage}
                          placeholder={acct.bank === 'telebirr' ? 'e.g. 0911223344' : acct.bank === 'cbe' ? 'e.g. 1000123456789' : 'Account number'}
                          value={acct.account_number}
                          onChange={(e) => {
                            const val = e.target.value;
                            updateAcct({ account_number: val, ...(val.trim() && !acct.account_number.trim() ? { enabled: true } : {}) });
                          }}
                        />
                      </label>
                      <label className="adm-field">
                        <span>Account Holder Name</span>
                        <input
                          className="adm-input"
                          disabled={!canManage}
                          placeholder={`Name on ${label}`}
                          value={acct.account_name}
                          onChange={(e) => updateAcct({ account_name: e.target.value })}
                        />
                      </label>
                    </div>
                  </div>
                );
              })}
            </div>

            <label className="adm-field">
              <span>Transfer Instructions (optional)</span>
              <input className="adm-input" disabled={!canManage} placeholder="e.g. Transfer the plan amount and paste your receipt reference below" value={vetInstructions} onChange={(e) => setVetInstructions(e.target.value)} />
            </label>

            <p className="adm-muted" style={{ fontSize: 12, marginBottom: 0 }}>
              Webhook URL: <code className="adm-mono">{vetWebhookUrl}</code>
            </p>
          </div>

          <div className="adm-card" style={chapaEnabled ? { borderColor: 'var(--accent)' } : undefined}>
            <div className="adm-toolbar" style={{ marginBottom: 12 }}>
              <div>
                <h3 style={{ margin: 0 }}>Chapa Gateway</h3>
                <span className="adm-muted" style={{ fontSize: 12.5 }}>Hosted checkout (requires verified business docs for live)</span>
              </div>
              {canManage ? (
                <button
                  type="button"
                  className={`adm-btn ${s.chapa_enabled ? 'adm-btn-soft' : 'adm-btn-ghost'}`}
                  disabled={busy}
                  onClick={() => toggleGateway('chapa_enabled', !s.chapa_enabled)}
                >
                  {s.chapa_enabled ? 'Enabled ✓' : 'Disabled (Enable)'}
                </button>
              ) : (
                <span className={`adm-badge ${s.chapa_enabled ? 'ok' : ''}`}>{s.chapa_enabled ? 'Enabled' : 'Disabled'}</span>
              )}
            </div>

            <label className="adm-field">
              <span>Chapa environment</span>
              <select className="adm-select" disabled={!canManage} value={mode} onChange={(e) => setMode(e.target.value as 'test' | 'live')}>
                <option value="test">Test / Sandbox</option>
                <option value="live">Live / Production</option>
              </select>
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
                placeholder={s.has_secret_key ? 'Leave blank to keep existing key' : 'CHASECK_TEST-...'}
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
                placeholder={s.has_encryption_key ? 'Leave blank to keep existing key' : 'Chapa encryption key'}
                value={encKey}
                onChange={(e) => setEncKey(e.target.value)}
              />
            </label>

            <label className="adm-field">
              <span>Chapa Webhook Secret Hash {s.has_webhook_secret && <span className="adm-badge">Saved</span>}</span>
              <input
                className="adm-input adm-mono"
                type="password"
                disabled={!canManage}
                placeholder="Defaults to Secret Key verification if omitted"
                value={hookSecret}
                onChange={(e) => setHookSecret(e.target.value)}
              />
            </label>

            <p className="adm-muted" style={{ fontSize: 12, marginBottom: 0 }}>
              Webhook URL: <code className="adm-mono">{chapaWebhookUrl}</code>
            </p>
          </div>
        </div>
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
          <div className="adm-two">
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

      <div className="adm-card">
        <div className="adm-toolbar" style={{ marginBottom: 12 }}>
          <h3 style={{ margin: 0 }}>Transactions & Manual Review ({visiblePayments.length})</h3>
          <div className="adm-filters">
            {([
              ['all', 'All'],
              ['review', `Needs review (${needsReviewCount})`],
              ['paid', 'Paid'],
              ['rejected', 'Rejected / Failed'],
            ] as const).map(([k, label]) => (
              <button key={k} className={`adm-pill${txFilter === k ? ' on' : ''}`} onClick={() => setTxFilter(k)}>{label}</button>
            ))}
          </div>
        </div>
        {visiblePayments.length === 0 ? <p className="adm-muted">No matching transactions.</p> : (
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead><tr><th>Customer</th><th>Plan</th><th>Gateway / Bank</th><th>Amount</th><th>Status & Notes</th><th>Reference</th><th>Date</th><th /></tr></thead>
              <tbody>
                {visiblePayments.map((pay) => {
                  const statusTone = pay.status === 'paid'
                    ? 'ok'
                    : pay.status === 'failed' || pay.status === 'rejected'
                      ? 'danger'
                      : 'warn';
                  const statusLabel = pay.status === 'pending_review' ? 'Pending review' : pay.status;
                  return (
                    <tr key={pay.id}>
                      <td>
                        <strong>{pay.user_name ?? 'User'}</strong>
                        {pay.username && <div className="adm-muted">@{pay.username}</div>}
                      </td>
                      <td>{pay.plan_name}</td>
                      <td>
                        <span className="adm-badge">{pay.provider === 'verify_et' ? `Verify.et${pay.bank ? ` (${pay.bank})` : ''}` : 'Chapa'}</span>
                      </td>
                      <td><strong>{Number(pay.amount).toLocaleString()} {pay.currency}</strong></td>
                      <td>
                        <span className={`adm-badge ${statusTone}`}>{statusLabel}</span>
                        {pay.failure_reason && <div className="adm-muted" style={{ fontSize: 12, marginTop: 4 }}>{pay.failure_reason}</div>}
                        {pay.review_note && <div style={{ fontSize: 12, marginTop: 3 }}>Note: {pay.review_note}</div>}
                        {pay.reviewed_by_email && <div className="adm-muted" style={{ fontSize: 11.5 }}>Reviewed by {pay.reviewed_by_email}</div>}
                      </td>
                      <td className="adm-mono">{pay.external_ref || pay.tx_ref}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>{fmtDateTime(pay.reviewed_at || pay.verified_at || pay.created_at)}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {canManage && pay.status !== 'paid' && (
                          <div className="adm-actions">
                            {(pay.status === 'pending' || pay.status === 'pending_review' || pay.status === 'failed') && (
                              <button className="adm-btn adm-btn-ghost" disabled={busy} onClick={() => verifyPayment(pay.tx_ref)}>
                                Retry
                              </button>
                            )}
                            <button
                              className="adm-btn adm-btn-soft"
                              disabled={busy}
                              onClick={() => setReviewModal({ pay, decision: 'approve', note: '' })}
                            >
                              Approve
                            </button>
                            {pay.status !== 'rejected' && (
                              <button
                                className="adm-btn adm-btn-danger"
                                disabled={busy}
                                onClick={() => setReviewModal({ pay, decision: 'reject', note: '' })}
                              >
                                Reject
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {reviewModal && (
        <div className="adm-modal-backdrop" role="dialog" aria-label="Manual payment verification">
          <form className="adm-modal" onSubmit={submitReview}>
            <div className="adm-toolbar" style={{ marginBottom: 12 }}>
              <h3 style={{ margin: 0 }}>
                {reviewModal.decision === 'approve' ? 'Manually Approve Payment' : 'Reject Payment'}
              </h3>
              <button type="button" className="adm-btn adm-btn-ghost" onClick={() => setReviewModal(null)}>Close</button>
            </div>
            <p className="adm-muted" style={{ marginTop: 0 }}>
              Customer: <strong>{reviewModal.pay.user_name ?? 'User'}</strong> · Plan: <strong>{reviewModal.pay.plan_name}</strong> ({Number(reviewModal.pay.amount).toLocaleString()} {reviewModal.pay.currency})
            </p>
            <p className="adm-muted">
              Method: <strong>{reviewModal.pay.provider === 'verify_et' ? `Verify.et (${reviewModal.pay.bank ?? 'bank'})` : 'Chapa'}</strong><br />
              Reference: <code className="adm-mono">{reviewModal.pay.external_ref || reviewModal.pay.tx_ref}</code>
            </p>
            {reviewModal.pay.failure_reason && (
              <p className="adm-notice err">Verify.et error: {reviewModal.pay.failure_reason}</p>
            )}
            {reviewModal.pay.review_note && (
              <p className="adm-notice">Customer note: {reviewModal.pay.review_note}</p>
            )}
            <label className="adm-field">
              <span>{reviewModal.decision === 'approve' ? 'Verification note (optional)' : 'Rejection reason (shown to customer)'}</span>
              <input
                className="adm-input"
                placeholder={reviewModal.decision === 'approve' ? 'e.g. Confirmed in Telebirr / CBE statement' : 'e.g. Reference not found or incorrect amount'}
                value={reviewModal.note}
                onChange={(e) => setReviewModal({ ...reviewModal, note: e.target.value })}
              />
            </label>
            <div className="adm-actions">
              <button
                className={`adm-btn ${reviewModal.decision === 'approve' ? 'adm-btn-primary' : 'adm-btn-danger'}`}
                disabled={busy}
              >
                {busy ? 'Saving…' : reviewModal.decision === 'approve' ? 'Approve & Activate Subscription' : 'Confirm Reject'}
              </button>
              <button type="button" className="adm-btn adm-btn-ghost" onClick={() => setReviewModal(null)}>Cancel</button>
            </div>
          </form>
        </div>
      )}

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
