import { useEffect, useState } from 'react';
import { api, tg } from './api';
import type { SubscriptionInfo } from './types';

interface Plan {
  id: string;
  name: string;
  description: string | null;
  price: number;
  currency: string;
  interval_unit: 'day' | 'month' | 'year';
  interval_count: number;
  badge: string | null;
  features: string[];
}

interface PlansPayload {
  trial_days: number;
  enforced: boolean;
  chapa_ready: boolean;
  chapa_mode: 'test' | 'live';
  plans: Plan[];
}

const TX_STORAGE_KEY = 'll.pending_tx';
const EMAIL_STORAGE_KEY = 'll.sub.email';

const readStore = (k: string) => {
  try { return localStorage.getItem(k) ?? ''; } catch { return ''; }
};
const writeStore = (k: string, v: string | null) => {
  try {
    if (v) localStorage.setItem(k, v);
    else localStorage.removeItem(k);
  } catch { /* ignore */ }
};

const cycleLabel = (count: number, unit: 'day' | 'month' | 'year') =>
  count === 1 ? `/ ${unit}` : `/ ${count} ${unit}s`;

/**
 * Customer billing & Chapa checkout screen. Rendered either as a full-screen paywall when the 2-week trial expires
 * or inside a dismissible sheet from Settings / the trial banner.
 */
export function SubscriptionView({
  subscription,
  onActivated,
  onClose,
}: {
  subscription: SubscriptionInfo;
  onActivated: () => Promise<void> | void;
  onClose?: () => void;
}) {
  const [data, setData] = useState<PlansPayload | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [email, setEmail] = useState(() => readStore(EMAIL_STORAGE_KEY));
  const [phone, setPhone] = useState('');
  const [pendingTx, setPendingTx] = useState(() => {
    const fromUrl = new URLSearchParams(window.location.search).get('tx_ref');
    return fromUrl || readStore(TX_STORAGE_KEY);
  });
  const [checkoutUrl, setCheckoutUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');

  useEffect(() => {
    api<PlansPayload>('/billing/plans')
      .then((res) => {
        setData(res);
        setSelectedId((cur) => cur ?? res.plans[0]?.id ?? null);
      })
      .catch((e: Error) => setErr(e.message));
  }, []);

  async function verifyTx(ref: string) {
    if (!ref) return;
    setVerifying(true); setErr('');
    try {
      const res = await api<{ paid: boolean; status: string }>(`/billing/verify/${encodeURIComponent(ref)}`);
      if (res.paid) {
        writeStore(TX_STORAGE_KEY, null);
        setPendingTx('');
        setCheckoutUrl('');
        setMsg('Payment verified! Your subscription is now active.');
        await onActivated();
      } else if (res.status === 'failed' || res.status === 'cancelled') {
        writeStore(TX_STORAGE_KEY, null);
        setPendingTx('');
        setErr('The payment was not completed. Please try again.');
      } else {
        setMsg(`Payment status: ${res.status}. Complete checkout with Chapa and tap Verify again.`);
      }
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setVerifying(false);
    }
  }

  useEffect(() => {
    const fromUrl = new URLSearchParams(window.location.search).get('tx_ref');
    if (fromUrl) {
      writeStore(TX_STORAGE_KEY, fromUrl);
      void verifyTx(fromUrl);
    }
  }, []);

  async function startCheckout(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedId) { setErr('Choose a plan first.'); return; }
    if (!email.trim()) { setErr('Enter your email for your Chapa receipt.'); return; }
    setBusy(true); setErr(''); setMsg('');
    writeStore(EMAIL_STORAGE_KEY, email.trim());
    try {
      const res = await api<{ tx_ref: string; checkout_url: string }>('/billing/checkout', {
        method: 'POST',
        body: {
          plan_id: selectedId,
          email: email.trim(),
          ...(phone.trim() ? { phone_number: phone.trim() } : {}),
        },
      });
      writeStore(TX_STORAGE_KEY, res.tx_ref);
      setPendingTx(res.tx_ref);
      setCheckoutUrl(res.checkout_url);
      if (tg?.openLink) tg.openLink(res.checkout_url);
      else window.open(res.checkout_url, '_blank', 'noopener');
    } catch (ex) {
      setErr((ex as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const content = (
    <section className={onClose ? undefined : 'sub-gate'}>
      {onClose && (
        <div className="row" style={{ marginTop: 0, justifyContent: 'space-between' }}>
          <strong className="grow-text">Subscription</strong>
          <button className="ghost fit" onClick={onClose}>Close</button>
        </div>
      )}

      <div className="card sub-status-card">
        <span className="celebrate-pill">
          {subscription.status === 'active'
            ? 'Active subscription'
            : subscription.status === 'trialing'
              ? `${subscription.trial_days}-day free trial`
              : 'Free trial ended'}
        </span>
        <h2 style={{ marginTop: 10, marginBottom: 4 }}>
          {subscription.status === 'active'
            ? `${subscription.plan_name ?? 'Pro'} (${subscription.days_left}d left)`
            : subscription.status === 'trialing'
              ? `${subscription.days_left} ${subscription.days_left === 1 ? 'day' : 'days'} left in your free trial`
              : `Your ${subscription.trial_days}-day free trial has ended`}
        </h2>
        <p className="muted" style={{ margin: 0 }}>
          {subscription.status === 'active' && subscription.expires_at
            ? `Active until ${new Date(subscription.expires_at).toLocaleDateString()}. Renewing early extends from that date.`
            : 'Subscribe via Chapa (Telebirr, CBE Birr, cards & bank transfer) to keep full access.'}
        </p>
      </div>

      {msg && <p className="notice" role="status">{msg}</p>}
      {err && <p className="notice" role="alert">{err}</p>}

      {pendingTx && (
        <div className="card">
          <h3>Pending Chapa Payment</h3>
          <p className="muted">Complete the checkout in the opened window, then tap Verify below to activate immediately.</p>
          <div className="row">
            <button className="primary fit grow-btn" disabled={verifying} onClick={() => verifyTx(pendingTx)}>
              {verifying ? 'Verifying…' : 'Verify payment'}
            </button>
            {checkoutUrl && (
              <a className="secondary fit" style={{ display: 'inline-flex', alignItems: 'center', textDecoration: 'none' }} href={checkoutUrl} target="_blank" rel="noreferrer">
                Re-open Chapa
              </a>
            )}
          </div>
        </div>
      )}

      {!data ? (
        <p className="muted">Loading plans…</p>
      ) : data.plans.length === 0 ? (
        <p className="notice">No subscription plans are currently published.</p>
      ) : (
        <form onSubmit={startCheckout}>
          <div className="sub-plans" role="radiogroup" aria-label="Subscription plans">
            {data.plans.map((p) => {
              const selected = selectedId === p.id;
              return (
                <button
                  type="button"
                  key={p.id}
                  role="radio"
                  aria-checked={selected}
                  className={`choice sub-plan${selected ? ' on' : ''}`}
                  onClick={() => setSelectedId(p.id)}
                >
                  <div className="sub-plan-head">
                    <strong>{p.name}</strong>
                    {p.badge && <span className="tag">{p.badge}</span>}
                  </div>
                  <div className="sub-plan-price">
                    <b>{Number(p.price).toLocaleString()} {p.currency}</b>
                    <span>{cycleLabel(p.interval_count, p.interval_unit)}</span>
                  </div>
                  {p.description && <span className="sub-plan-desc">{p.description}</span>}
                  {p.features.length > 0 && (
                    <ul className="sub-plan-features">
                      {p.features.map((f, idx) => <li key={idx}>{f}</li>)}
                    </ul>
                  )}
                </button>
              );
            })}
          </div>

          <div className="card">
            <label className="field" style={{ marginTop: 0 }}>
              <span>Email address (for Chapa receipt)</span>
              <input type="email" required placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
            </label>
            <label className="field" style={{ marginBottom: 4 }}>
              <span>Phone number (optional)</span>
              <input type="tel" placeholder="09xxxxxxxx" value={phone} onChange={(e) => setPhone(e.target.value)} />
            </label>
          </div>

          {!data.chapa_ready && (
            <p className="notice" role="status">
              Chapa API keys have not been configured in Admin → Billing & Plans yet.
            </p>
          )}
          <button className="primary" disabled={busy || !data.chapa_ready}>
            {busy ? 'Opening Chapa…' : `Subscribe with Chapa${data.chapa_mode === 'test' ? ' (Test)' : ''}`}
          </button>
        </form>
      )}
    </section>
  );

  return onClose ? (
    <div className="sheet" role="dialog" aria-label="Subscription plans">
      {content}
    </div>
  ) : (
    <main>{content}</main>
  );
}
