import { useEffect, useRef, useState } from 'react';
import { api, tg } from './api';
import { Workout } from './Workout';
import { Plan } from './Plan';
import { Progress } from './Progress';
import { Clients } from './Clients';
import { Trainers } from './Trainers';
import { Settings } from './Settings';
import { Onboarding } from './Onboarding';
import { InvitationInbox } from './Invitations';
import { PinLock } from './PinLock';
import { SubscriptionView } from './SubscriptionGate';
import { Boundary, Icon, PageHead, type IconName } from './ui';
import type { Me, User } from './types';

type Tab = 'train' | 'plan' | 'progress' | 'clients' | 'coach' | 'settings';
const UNLOCK_KEY = 'll.unlocked';
const readUnlocked = () => { try { return sessionStorage.getItem(UNLOCK_KEY); } catch { return null; } };
const writeUnlocked = (uid: string | null) => {
  try {
    if (uid) sessionStorage.setItem(UNLOCK_KEY, uid);
    else sessionStorage.removeItem(UNLOCK_KEY);
  } catch { /* ignore */ }
};

function Diagnostics({ err }: { err: string }) {
  const [health, setHealth] = useState('checking…');
  useEffect(() => {
    fetch('/api/health')
      .then(async (r) => setHealth(`${r.status} ${(await r.text()).slice(0, 400)}`))
      .catch((e: Error) => setHealth(`could not reach the server (${e.message})`));
  }, []);
  const inTelegram = Boolean(tg?.initData);
  return (
    <main>
      <PageHead title="Could not sign in" />
      <p className="notice" role="alert">{err}</p>
      <p>
        {inTelegram
          ? 'Telegram sign-in data was sent, but the server did not accept it. See the details below.'
          : 'This page was not opened as a Telegram Mini App, so there is no sign-in data. Open it from Telegram using your bot’s Mini App link (t.me/your_bot/short_name) instead of the website address.'}
      </p>
      <p className="muted">Opened inside Telegram: {inTelegram ? 'yes' : 'no'}<br />Server health check: {health}</p>
    </main>
  );
}

export function App() {
  const [me, setMe] = useState<Me | null>(null);
  const [err, setErr] = useState('');
  const [tab, setTab] = useState<Tab>('train');
  const [banner, setBanner] = useState('');
  const [subSheet, setSubSheet] = useState(false);
  const [unlocked, setUnlocked] = useState<string | null>(readUnlocked);
  const handledInvite = useRef(false);
  const startParam = tg?.initDataUnsafe.start_param ?? null;

  const refresh = () => api<Me>('/me').then(setMe);
  useEffect(() => { refresh().catch((e: Error) => setErr(e.message)); }, []);

  // An invite link opens the app; once setup is finished, accept it.
  useEffect(() => {
    if (!me?.user.onboarded_at || handledInvite.current) return;
    const token = startParam?.startsWith('invite_') ? startParam.slice(7) : null;
    if (!token) return;
    handledInvite.current = true;
    api<{ trainer: { first_name: string } }>(`/coach/invites/${token}/accept`, { method: 'POST', body: {} })
      .then((r) => { setBanner(`You are now linked with ${r.trainer.first_name}. They can see your workouts. You can change what they see in Settings.`); return refresh(); })
      .catch((e: Error) => { if (!/no longer valid|already linked/i.test(e.message)) setBanner(e.message); });
  }, [me, startParam]);

  if (err) return <Diagnostics err={err} />;
  if (!me) return <main><p className="muted">Loading…</p></main>;
  if (!me.user.onboarded_at) {
    return <Onboarding name={me.user.first_name} onDone={(user) => setMe({ ...me, user })} />;
  }
  if (me.user.has_pin && unlocked !== me.user.id) {
    return <PinLock user={me.user} onUnlock={() => { writeUnlocked(me.user.id); setUnlocked(me.user.id); }} />;
  }
  if (me.subscription && !me.subscription.access_allowed) {
    return (
      <SubscriptionView
        subscription={me.subscription}
        supportUsername={me.support_telegram_username}
        onActivated={async () => { await refresh(); }}
      />
    );
  }

  const setUser = (user: User) => {
    setMe({ ...me, user });
    if (!user.is_trainer && tab === 'clients') setTab('coach');
  };
  const lockNow = () => { writeUnlocked(null); setUnlocked(null); };
  const resetAll = (user: User) => {
    writeUnlocked(null);
    setUnlocked(null);
    setBanner('');
    setTab('train');
    setMe({ user, clients: 0, trainers: 0, invitations: 0, coach_requests: 0, has_profile: false, startParam: null });
  };

  const tabs: [Tab, string, IconName, boolean?][] = [
    ['train', 'Train', 'train'],
    ['plan', 'Plan', 'plan'],
    ['progress', 'Status', 'progress'],
    ...(me.user.is_trainer ? [['clients', 'Clients', 'clients', (me.coach_requests ?? 0) > 0] as [Tab, string, IconName, boolean]] : []),
    ['coach', 'Coach', 'coach', me.invitations > 0],
    ['settings', 'Settings', 'settings'],
  ];

  return (
    <>
      <main>
        <Boundary key={tab}>
        {banner && (
          <div className="notice" role="status">
            <p>{banner}</p>
            <div className="row">
              <button className="ghost fit" onClick={() => { setTab('coach'); setBanner(''); }}>Choose what they see</button>
              <button className="ghost fit" onClick={() => setBanner('')}>Dismiss</button>
            </div>
          </div>
        )}
        {me.subscription?.status === 'trialing' && me.subscription.days_left <= 3 && (
          <div className="notice row" style={{ justifyContent: 'space-between', marginTop: 0 }} role="status">
            <span>
              <strong>{me.subscription.days_left} {me.subscription.days_left === 1 ? 'day' : 'days'}</strong> left in your free trial.
            </span>
            <button className="secondary fit" style={{ minHeight: 36, padding: '0 14px' }} onClick={() => setSubSheet(true)}>Subscribe</button>
          </div>
        )}
        {me.invitations > 0 && (tab === 'train' || tab === 'coach' || tab === 'settings') && <InvitationInbox onChange={() => void refresh()} />}
        {tab === 'train' && !me.has_profile && !me.user.is_trainer && (
          <div className="notice" role="status">
            <p><strong>Tell us about your goals.</strong> A coach can plan better when they know your goals and measurements.</p>
            <button className="ghost fit" onClick={() => setTab('settings')}>Add your details</button>
          </div>
        )}
        {tab === 'train' && <Workout user={me.user} />}
        {tab === 'plan' && <Plan />}
        {tab === 'progress' && <Progress unit={me.user.unit} />}
        {tab === 'clients' && me.user.is_trainer && <Clients onChange={() => void refresh()} />}
        {tab === 'coach' && <Trainers standalone onChange={() => void refresh()} />}
        {tab === 'settings' && <Settings me={me} onUser={setUser} onRefresh={() => void refresh()} onReset={resetAll} onLock={lockNow} onOpenBilling={() => setSubSheet(true)} />}
        </Boundary>
      </main>
      {subSheet && me.subscription && (
        <SubscriptionView
          subscription={me.subscription}
          supportUsername={me.support_telegram_username}
          onClose={() => setSubSheet(false)}
          onActivated={async () => { await refresh(); setSubSheet(false); }}
        />
      )}
      <nav aria-label="Main">
        {tabs.map(([key, label, icon, hasDot]) => (
          <button key={key} aria-current={tab === key ? 'page' : undefined} onClick={() => setTab(key)}>
            <span className="nav-icon">
              <Icon name={icon} />
              {hasDot && <span className="nav-dot" aria-label="Notifications" />}
            </span>
            {label}
          </button>
        ))}
      </nav>
    </>
  );
}
