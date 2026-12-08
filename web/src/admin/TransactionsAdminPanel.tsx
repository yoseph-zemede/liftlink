import { useEffect, useState } from 'react';
import { adminApi, fmtDateTime, type AdminUser } from './adminApi';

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

interface BillingMetrics {
  paid_subscribers: number;
  paid_transactions: number;
  pending_reviews?: number;
  total_revenue: number;
}

/** Dedicated Transactions & Manual Verification Queue panel for Admin. */
export function TransactionsAdminPanel({
  tick,
  actor,
  onNotifyChange,
}: {
  tick: number;
  actor: AdminUser;
  onNotifyChange?: () => void;
}) {
  const canManage = actor.permissions.includes('manage_billing');
  const [payments, setPayments] = useState<PaymentRow[] | null>(null);
  const [metrics, setMetrics] = useState<BillingMetrics | null>(null);
  const [err, setErr] = useState('');
  const [modalErr, setModalErr] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [txFilter, setTxFilter] = useState<'all' | 'review' | 'paid' | 'rejected'>('all');
  const [reviewModal, setReviewModal] = useState<{ pay: PaymentRow; decision: 'approve' | 'reject'; note: string } | null>(null);

  const load = () => adminApi<{ payments: PaymentRow[]; metrics: BillingMetrics }>('/billing')
    .then((res) => {
      setPayments(res.payments);
      setMetrics(res.metrics);
    })
    .catch((e: Error) => setErr(e.message));

  useEffect(() => { void load(); }, [tick]);

  async function verifyPayment(txRef: string) {
    setBusy(true); setErr(''); setMsg('');
    try {
      const r = await adminApi<{ paid: boolean; status: string }>(`/billing/payments/${encodeURIComponent(txRef)}/verify`, {
        method: 'POST',
        body: {},
      });
      setMsg(`Verification status for ${txRef}: ${r.status}${r.paid ? ' (subscription activated)' : ''}`);
      await load();
      onNotifyChange?.();
    } catch (ex) { setErr((ex as Error).message); }
    finally { setBusy(false); }
  }

  async function submitReview(e: React.FormEvent) {
    e.preventDefault();
    if (!reviewModal) return;
    setBusy(true); setModalErr(''); setMsg('');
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
      onNotifyChange?.();
    } catch (ex) { setModalErr((ex as Error).message); }
    finally { setBusy(false); }
  }

  if (!payments || !metrics) return err ? <p className="adm-notice err">{err}</p> : <p className="adm-muted">Loading transactions…</p>;

  const needsReviewCount = metrics.pending_reviews ?? payments.filter((p) => p.status === 'pending_review').length;
  const visiblePayments = payments.filter((p) => {
    if (txFilter === 'review') return p.status === 'pending_review' || p.status === 'failed' || p.status === 'pending';
    if (txFilter === 'paid') return p.status === 'paid';
    if (txFilter === 'rejected') return p.status === 'rejected' || p.status === 'failed';
    return true;
  });

  return (
    <>
      {msg && <p className="adm-notice">{msg}</p>}
      {err && <p className="adm-notice err">{err}</p>}

      {needsReviewCount > 0 && (
        <div className="adm-alert">
          <div>
            <strong>{needsReviewCount} payment verification{needsReviewCount === 1 ? '' : 's'} need{needsReviewCount === 1 ? 's' : ''} manual review</strong>
            <div className="adm-muted" style={{ fontSize: 13 }}>
              Automatic verification could not confirm these transfers. Inspect the receipt reference and approve or reject below.
            </div>
          </div>
          {txFilter !== 'review' && (
            <button className="adm-btn adm-btn-warn" onClick={() => setTxFilter('review')}>
              Show pending ({needsReviewCount})
            </button>
          )}
        </div>
      )}

      <div className="adm-grid-kpi">
        <div className="adm-kpi"><strong>{Number(metrics.total_revenue).toLocaleString()}</strong><span>Revenue collected</span></div>
        <div className="adm-kpi"><strong>{metrics.paid_transactions}</strong><span>Verified payments</span></div>
        <div className="adm-kpi"><strong>{metrics.paid_subscribers}</strong><span>Active paid subscribers</span></div>
        <div className="adm-kpi">
          <strong style={needsReviewCount > 0 ? { color: 'var(--warn)' } : undefined}>{needsReviewCount}</strong>
          <span>Needs manual review</span>
        </div>
      </div>

      <div className="adm-card">
        <div className="adm-toolbar" style={{ marginBottom: 12 }}>
          <h3 style={{ margin: 0 }}>Transactions &amp; Manual Review ({visiblePayments.length})</h3>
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
              <thead><tr><th>Customer</th><th>Plan</th><th>Gateway / Bank</th><th>Amount</th><th>Status &amp; Notes</th><th>Reference</th><th>Date</th><th /></tr></thead>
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
                              onClick={() => { setModalErr(''); setReviewModal({ pay, decision: 'approve', note: '' }); }}
                            >
                              Approve
                            </button>
                            {pay.status !== 'rejected' && (
                              <button
                                className="adm-btn adm-btn-danger"
                                disabled={busy}
                                onClick={() => { setModalErr(''); setReviewModal({ pay, decision: 'reject', note: '' }); }}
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
            {modalErr && <p className="adm-notice err" role="alert">{modalErr}</p>}
            <div className="adm-actions">
              <button
                className={`adm-btn ${reviewModal.decision === 'approve' ? 'adm-btn-primary' : 'adm-btn-danger'}`}
                disabled={busy}
              >
                {busy ? 'Saving…' : reviewModal.decision === 'approve' ? 'Approve & Activate Subscription' : 'Confirm Reject'}
              </button>
              <button type="button" className="adm-btn adm-btn-ghost" onClick={() => { setModalErr(''); setReviewModal(null); }}>Cancel</button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
