import { useEffect, useRef, useState } from 'react';
import { adminApi, fmtDateTime, revealAdminEl, type AdminUser } from './adminApi';

interface FeedbackRow {
  id: string;
  user_id: string;
  category: 'general' | 'bug' | 'feature' | 'billing';
  message: string;
  status: 'new' | 'read';
  read_by_email: string | null;
  read_at: string | null;
  created_at: string;
  user_name: string | null;
  username: string | null;
  is_trainer: boolean;
}

interface FeedbackResponse {
  support_telegram_username: string | null;
  unread_count: number;
  items: FeedbackRow[];
}

const CATEGORY_LABEL: Record<FeedbackRow['category'], string> = {
  general: 'General',
  bug: 'Bug report',
  feature: 'Feature idea',
  billing: 'Billing',
};

/** Admin panel for setting the Contact Us Telegram handle and reading in-app user feedback. */
export function FeedbackAdminPanel({
  tick,
  actor,
  onNotifyChange,
}: {
  tick: number;
  actor: AdminUser;
  onNotifyChange?: () => void;
}) {
  const canManage = actor.permissions.includes('support_actions');
  const [filter, setFilter] = useState<'all' | 'new' | 'read'>('all');
  const [data, setData] = useState<FeedbackResponse | null>(null);
  const [handle, setHandle] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [handleErr, setHandleErr] = useState('');
  const handleRef = useRef<HTMLInputElement>(null);

  const load = (nextFilter = filter) =>
    adminApi<FeedbackResponse>(`/feedback?status=${nextFilter}`)
      .then((res) => {
        setData(res);
        setHandle(res.support_telegram_username ?? '');
      })
      .catch((e: Error) => setErr(e.message));

  useEffect(() => { void load(filter); }, [tick, filter]);

  async function saveSupportHandle(e: React.FormEvent) {
    e.preventDefault();
    if (!canManage) return;
    setBusy(true); setHandleErr(''); setErr(''); setMsg('');
    try {
      const res = await adminApi<{ support_telegram_username: string | null }>('/support-contact', {
        method: 'PUT',
        body: { support_telegram_username: handle.trim() || null },
      });
      setHandle(res.support_telegram_username ?? '');
      setMsg(res.support_telegram_username
        ? `Customer Contact Us button now opens @${res.support_telegram_username} on Telegram.`
        : 'Support Telegram handle cleared.');
      await load();
    } catch (ex) {
      setHandleErr((ex as Error).message);
      revealAdminEl(handleRef.current);
    }
    finally { setBusy(false); }
  }

  async function setFeedbackStatus(row: FeedbackRow, status: 'new' | 'read') {
    if (!canManage) return;
    setBusy(true); setErr(''); setMsg('');
    try {
      await adminApi(`/feedback/${row.id}`, { method: 'PATCH', body: { status } });
      await load();
      onNotifyChange?.();
    } catch (ex) { setErr((ex as Error).message); }
    finally { setBusy(false); }
  }

  if (!data) return err ? <p className="adm-notice err">{err}</p> : <p className="adm-muted">Loading feedback inbox…</p>;

  return (
    <>
      {msg && <p className="adm-notice">{msg}</p>}
      {err && <p className="adm-notice err">{err}</p>}

      <form className="adm-card" onSubmit={saveSupportHandle}>
        <div className="adm-toolbar" style={{ marginBottom: 10 }}>
          <div>
            <h3 style={{ margin: 0 }}>Customer Contact Us (Telegram)</h3>
            <span className="adm-muted" style={{ fontSize: 12.5 }}>
              Customers see a “Contact Us” button that opens this Telegram account. In-app feedback is never sent here.
            </span>
          </div>
          {canManage && (
            <button className="adm-btn adm-btn-primary" disabled={busy}>
              {busy ? 'Saving…' : 'Save Contact Handle'}
            </button>
          )}
        </div>
        <div className="adm-two">
          <label className="adm-field" style={{ marginBottom: 0 }}>
            <span>Telegram Username (without @, or full @username)</span>
            <input
              ref={handleRef}
              className={`adm-input${handleErr ? ' adm-input-err' : ''}`}
              disabled={!canManage}
              placeholder="e.g. liftlink_support"
              value={handle}
              onChange={(e) => { setHandle(e.target.value); if (handleErr) setHandleErr(''); }}
            />
            {handleErr && <p className="adm-field-err" role="alert">{handleErr}</p>}
          </label>
          <div style={{ display: 'flex', alignItems: 'flex-end', paddingBottom: 4 }}>
            {data.support_telegram_username ? (
              <span className="adm-badge ok">
                Active link: https://t.me/{data.support_telegram_username}
              </span>
            ) : (
              <span className="adm-badge warn">Not configured yet (Contact Us hidden)</span>
            )}
          </div>
        </div>
      </form>

      <div className="adm-card">
        <div className="adm-toolbar" style={{ marginBottom: 12 }}>
          <div>
            <h3 style={{ margin: 0 }}>User Feedback ({data.items.length})</h3>
            <span className="adm-muted" style={{ fontSize: 12.5 }}>
              Messages submitted from the Feedback section in customer Settings.
            </span>
          </div>
          <div className="adm-filters">
            {([
              ['all', 'All'],
              ['new', `Unread (${data.unread_count})`],
              ['read', 'Read'],
            ] as const).map(([k, label]) => (
              <button key={k} className={`adm-pill${filter === k ? ' on' : ''}`} onClick={() => setFilter(k)}>{label}</button>
            ))}
          </div>
        </div>

        {data.items.length === 0 ? (
          <p className="adm-muted">No feedback messages in this view.</p>
        ) : (
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead><tr><th>User</th><th>Category</th><th>Message</th><th>Status</th><th>Submitted</th><th /></tr></thead>
              <tbody>
                {data.items.map((item) => (
                  <tr key={item.id}>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <strong>{item.user_name ?? 'User'}</strong>
                      {item.username && <div className="adm-muted">@{item.username}</div>}
                      <div><span className="adm-badge">{item.is_trainer ? 'Trainer' : 'Member'}</span></div>
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <span className="adm-badge accent">{CATEGORY_LABEL[item.category] ?? item.category}</span>
                    </td>
                    <td style={{ minWidth: 260, whiteSpace: 'pre-wrap' }}>{item.message}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <span className={`adm-badge ${item.status === 'new' ? 'warn' : 'ok'}`}>
                        {item.status === 'new' ? 'Unread' : 'Read'}
                      </span>
                      {item.read_by_email && (
                        <div className="adm-muted" style={{ fontSize: 11.5, marginTop: 4 }}>Read by {item.read_by_email}</div>
                      )}
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}>{fmtDateTime(item.created_at)}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      {canManage && (
                        item.status === 'new' ? (
                          <button className="adm-btn adm-btn-soft" disabled={busy} onClick={() => setFeedbackStatus(item, 'read')}>
                            Mark read
                          </button>
                        ) : (
                          <button className="adm-btn adm-btn-ghost" disabled={busy} onClick={() => setFeedbackStatus(item, 'new')}>
                            Mark unread
                          </button>
                        )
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
