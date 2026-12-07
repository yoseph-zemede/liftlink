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

interface BankOption { id: string; label: string; hint: string }

interface PlansPayload {
  trial_days: number;
  enforced: boolean;
  chapa_ready: boolean;
  chapa_mode: 'test' | 'live';
  providers?: {
    verify_et: {
      enabled: boolean;
      ready: boolean;
      banks: BankOption[];
      telebirr_account: string | null;
      cbe_account: string | null;
      account_name: string | null;
      instructions: string | null;
    };
    chapa: {
      enabled: boolean;
      ready: boolean;
      mode: 'test' | 'live';
      public_key: string | null;
    };
  };
  plans: Plan[];
}

interface PaymentHistoryItem {
  id: string;
  plan_name: string;
  status: string;
  external_ref: string | null;
  tx_ref: string;
  review_note: string | null;
}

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

/** Customer billing & subscription screen supporting bank/mobile-money transfer and hosted checkout. */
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
  const [gateway, setGateway] = useState<'verify_et' | 'chapa'>('verify_et');

  // Bank / mobile money transfer state
  const [bank, setBank] = useState('telebirr');
  const [reference, setReference] = useState('');
  const [failedTx, setFailedTx] = useState<{ tx_ref: string; error: string } | null>(null);
  const [reviewNote, setReviewNote] = useState('');
  const [history, setHistory] = useState<PaymentHistoryItem[]>([]);

  // Card / hosted checkout state
  const [email, setEmail] = useState(() => readStore(EMAIL_STORAGE_KEY));
  const [phone, setPhone] = useState('');

  const [checkoutUrl, setCheckoutUrl] = useState('');
  const [checkingRedirect, setCheckingRedirect] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');

  const loadHistory = () => api<PaymentHistoryItem[]>('/billing/history').then(setHistory).catch(() => undefined);

  useEffect(() => {
    try { localStorage.removeItem('ll.pending_tx'); } catch { /* clean up legacy key */ }
    api<PlansPayload>('/billing/plans')
      .then((res) => {
        setData(res);
        setSelectedId((cur) => cur ?? res.plans[0]?.id ?? null);
        const vetOn = res.providers?.verify_et.enabled;
        const chapaOn = res.providers?.chapa.enabled;
        if (!vetOn && chapaOn) setGateway('chapa');
        else setGateway('verify_et');
      })
      .catch((e: Error) => setErr(e.message));
    void loadHistory();
  }, []);

  // Automatically check Chapa return redirect if tx_ref query parameter is present.
  useEffect(() => {
    const fromUrl = new URLSearchParams(window.location.search).get('tx_ref');
    if (!fromUrl) return;
    setCheckingRedirect(true);
    api<{ paid: boolean; status: string }>(`/billing/verify/${encodeURIComponent(fromUrl)}`)
      .then(async (res) => {
        if (res.paid) {
          setMsg('Payment confirmed! Your subscription is now active.');
          await onActivated();
        } else if (res.status === 'failed' || res.status === 'cancelled') {
          setErr('The payment was not completed. Please try again.');
        } else {
          setMsg('Your payment is still processing. It will activate automatically once confirmed.');
        }
      })
      .catch((e: Error) => setErr(e.message))
      .finally(() => setCheckingRedirect(false));
  }, []);

  async function submitTransfer(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedId) { setErr('Choose a plan first.'); return; }
    if (reference.trim().length < 4) { setErr('Enter the transaction reference from your transfer receipt.'); return; }
    setBusy(true); setErr(''); setMsg(''); setFailedTx(null);
    try {
      const res = await api<{
        tx_ref: string; paid: boolean; pending: boolean; failed?: boolean; can_request_review?: boolean; status: string; error?: string;
      }>('/billing/verify-et', {
        method: 'POST',
        body: { plan_id: selectedId, bank, reference: reference.trim() },
      });
      if (res.paid) {
        setReference('');
        setMsg('Payment confirmed! Your subscription is now active.');
        await onActivated();
      } else if (res.pending) {
        setReference('');
        setMsg('Your transfer reference has been received and is awaiting confirmation.');
        void loadHistory();
      } else if (res.failed && res.can_request_review) {
        setFailedTx({ tx_ref: res.tx_ref, error: res.error || 'We could not confirm this transfer automatically yet.' });
        void loadHistory();
      }
    } catch (ex) {
      setErr((ex as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function requestManualReview() {
    if (!failedTx) return;
    setBusy(true); setErr(''); setMsg('');
    try {
      await api(`/billing/payments/${encodeURIComponent(failedTx.tx_ref)}/manual-review`, {
        method: 'POST',
        body: { note: reviewNote.trim() || undefined },
      });
      setFailedTx(null);
      setReviewNote('');
      setReference('');
      setMsg('Submitted for review. Our team will confirm your transfer and activate your subscription shortly.');
      await loadHistory();
    } catch (ex) {
      setErr((ex as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function startChapaCheckout(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedId) { setErr('Choose a plan first.'); return; }
    if (!email.trim()) { setErr('Enter your email for your payment receipt.'); return; }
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
      setCheckoutUrl(res.checkout_url);
      setMsg('Complete checkout in the opened window. Your subscription activates automatically once confirmed.');
      if (tg?.openLink) tg.openLink(res.checkout_url);
      else window.open(res.checkout_url, '_blank', 'noopener');
    } catch (ex) {
      setErr((ex as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const vet = data?.providers?.verify_et;
  const chapa = data?.providers?.chapa;
  const bothOn = Boolean(vet?.enabled && chapa?.enabled);
  const selectedPlan = data?.plans.find((p) => p.id === selectedId);
  const selectedBank = vet?.banks.find((b) => b.id === bank);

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
            : 'Choose a plan below to keep full access to your workouts, analytics, and coaching.'}
        </p>
      </div>

      {checkingRedirect && <p className="notice" role="status">Confirming payment status…</p>}
      {msg && <p className="notice" role="status">{msg}</p>}
      {err && <p className="notice" role="alert">{err}</p>}

      {checkoutUrl && (
        <div className="card">
          <p className="muted" style={{ marginTop: 0 }}>Didn’t see the checkout window?</p>
          <a className="secondary" style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', textDecoration: 'none' }} href={checkoutUrl} target="_blank" rel="noreferrer">
            Open payment page
          </a>
        </div>
      )}

      {failedTx && (
        <div className="card" style={{ boxShadow: 'inset 0 0 0 1.5px var(--record), var(--shadow)' }}>
          <h3 style={{ marginTop: 0 }}>Could not confirm automatically</h3>
          <p className="muted" style={{ marginTop: 4 }}>{failedTx.error}</p>
          <p className="muted">Already sent the transfer? Send this reference to our team so we can check and activate your plan.</p>
          <label className="field">
            <span>Sender name or note (optional)</span>
            <input placeholder="e.g. Sender name or transfer time" value={reviewNote} onChange={(e) => setReviewNote(e.target.value)} />
          </label>
          <div className="row">
            <button type="button" className="primary fit grow-btn" disabled={busy} onClick={requestManualReview}>
              {busy ? 'Submitting…' : 'Send for manual verification'}
            </button>
            <button type="button" className="ghost fit" onClick={() => setFailedTx(null)}>Dismiss</button>
          </div>
        </div>
      )}

      {history.some((h) => h.status === 'pending_review' || h.status === 'pending' || h.status === 'rejected') && (
        <div className="card">
          <h3 style={{ marginTop: 0 }}>Payment status</h3>
          {history
            .filter((h) => h.status === 'pending_review' || h.status === 'pending' || h.status === 'rejected')
            .slice(0, 3)
            .map((h) => (
              <div key={h.id} style={{ padding: '6px 0', borderTop: '1px solid var(--line)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                  <strong>{h.plan_name} · {h.external_ref || h.tx_ref}</strong>
                  <span className={`tag${h.status === 'rejected' ? ' danger' : ''}`}>
                    {h.status === 'pending_review'
                      ? 'Waiting for verification'
                      : h.status === 'pending'
                        ? 'Processing'
                        : 'Not approved'}
                  </span>
                </div>
                {h.review_note && <p className="muted" style={{ margin: '4px 0 0', fontSize: 13 }}>{h.review_note}</p>}
              </div>
            ))}
        </div>
      )}

      {!data ? (
        <p className="muted">Loading plans…</p>
      ) : data.plans.length === 0 ? (
        <p className="notice">No subscription plans are available right now. Please check back soon.</p>
      ) : (
        <>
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

          {bothOn && (
            <div className="segmented" role="tablist" aria-label="Payment method">
              <button role="tab" aria-selected={gateway === 'verify_et'} onClick={() => setGateway('verify_et')}>Telebirr / Bank</button>
              <button role="tab" aria-selected={gateway === 'chapa'} onClick={() => setGateway('chapa')}>Chapa</button>
            </div>
          )}

          {!vet?.enabled && !chapa?.enabled && (
            <p className="notice" role="status">Payment methods have not been set up yet. Please check back later or contact support.</p>
          )}

          {gateway === 'verify_et' && vet?.enabled && (
            !vet.ready ? (
              <p className="notice" role="status">This payment method has not been set up yet. Please check back later or contact support.</p>
            ) : (
              <form className="card" onSubmit={submitTransfer}>
                <h3 style={{ marginTop: 0 }}>Pay via Telebirr / Bank Transfer</h3>
                {(vet.telebirr_account || vet.cbe_account || vet.account_name || vet.instructions) && (
                  <div className="note" style={{ marginBottom: 12 }}>
                    {selectedPlan && (
                      <p style={{ margin: '0 0 6px' }}>
                        <strong>Transfer {Number(selectedPlan.price).toLocaleString()} {selectedPlan.currency}</strong>
                        {vet.account_name ? ` to ${vet.account_name}` : ''}:
                      </p>
                    )}
                    {vet.telebirr_account && <p style={{ margin: '2px 0' }}>Telebirr: <strong>{vet.telebirr_account}</strong></p>}
                    {vet.cbe_account && <p style={{ margin: '2px 0' }}>CBE Account: <strong>{vet.cbe_account}</strong></p>}
                    {vet.instructions && <p style={{ margin: '6px 0 0' }}>{vet.instructions}</p>}
                  </div>
                )}

                <label className="field" style={{ marginTop: 0 }}>
                  <span>Payment method used</span>
                  <select value={bank} onChange={(e) => setBank(e.target.value)}>
                    {vet.banks.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}
                  </select>
                </label>

                <label className="field">
                  <span>Transaction reference / Receipt ID</span>
                  <input
                    required
                    placeholder={selectedBank?.hint ?? 'Transaction ID / FT reference'}
                    value={reference}
                    onChange={(e) => setReference(e.target.value)}
                  />
                  <p className="hint">{selectedBank?.hint}</p>
                </label>

                <button className="primary" disabled={busy}>
                  {busy ? 'Checking transfer…' : 'Submit & Activate'}
                </button>
              </form>
            )
          )}

          {gateway === 'chapa' && chapa?.enabled && (
            !chapa.ready ? (
              <p className="notice" role="status">This payment method has not been set up yet. Please check back later or contact support.</p>
            ) : (
              <form onSubmit={startChapaCheckout}>
                <div className="card">
                  <label className="field" style={{ marginTop: 0 }}>
                    <span>Email address (for payment receipt)</span>
                    <input type="email" required placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
                  </label>
                  <label className="field" style={{ marginBottom: 4 }}>
                    <span>Phone number (optional)</span>
                    <input type="tel" placeholder="09xxxxxxxx" value={phone} onChange={(e) => setPhone(e.target.value)} />
                  </label>
                </div>
                <button className="primary" disabled={busy}>
                  {busy ? 'Opening checkout…' : 'Continue to payment'}
                </button>
              </form>
            )
          )}
        </>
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
