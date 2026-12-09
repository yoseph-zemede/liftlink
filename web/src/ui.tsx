import { Component, type ReactNode } from 'react';
import { initials } from './home';

export type IconName = 'train' | 'plan' | 'progress' | 'clients' | 'coach' | 'settings';

/** Small line icons, drawn here so the app needs no icon library. */
export function Icon({ name }: { name: IconName }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {name === 'train' && (<><rect x="5" y="6" width="3" height="12" rx="1" /><rect x="16" y="6" width="3" height="12" rx="1" /><path d="M2 10v4M22 10v4M8 12h8" /></>)}
      {name === 'plan' && (<><rect x="3.5" y="5" width="17" height="15.5" rx="3.5" /><path d="M3.5 10h17M8 3v4M16 3v4" /></>)}
      {name === 'progress' && (<><path d="M3 17l6-6 4 4 8-8" /><path d="M15 7h6v6" /></>)}
      {name === 'clients' && (<><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20c0-3.3 2.9-6 6.5-6s6.5 2.7 6.5 6M16 4.7a3.5 3.5 0 010 6.6M18 14.4c2.1.7 3.5 2.6 3.5 5.6" /></>)}
      {name === 'coach' && (<><circle cx="10" cy="8" r="3.5" /><path d="M2.5 20c0-3.3 3-6 7.5-6 2 0 3.8.6 5.1 1.7" /><path d="M16 18l2 2 4-4" /></>)}
      {name === 'settings' && (<><path d="M4 7h9M17 7h3M4 17h3M11 17h9" /><circle cx="15" cy="7" r="2" /><circle cx="9" cy="17" r="2" /></>)}
    </svg>
  );
}

export const Avatar = ({ name, large }: { name: string; large?: boolean }) => (
  <span className={`avatar${large ? ' lg' : ''}`} aria-hidden="true">{initials(name)}</span>
);

export function PageHead({ title, sub }: { title: string; sub?: ReactNode }) {
  return (
    <header className="page-head">
      <h1 className="page-title">{title}</h1>
      {sub && <p className="page-sub">{sub}</p>}
    </header>
  );
}

/** An empty screen is an invitation: say what goes here and offer the next step. */
export function Empty({ icon, title, children }: { icon: IconName; title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <span className="empty-icon"><Icon name={icon} /></span>
      <h3>{title}</h3>
      {children && <p>{children}</p>}
    </div>
  );
}

/** If a screen fails to draw, show a plain message and a way back instead of a blank page. */
export class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: Error) { console.error('Screen failed:', error); }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <section>
        <PageHead title="Something went wrong" sub="This screen could not be shown. Your data is safe." />
        <button className="primary" onClick={() => this.setState({ failed: false })}>Try again</button>
        <button className="secondary" onClick={() => window.location.reload()}>Reload the app</button>
      </section>
    );
  }
}

/** Smoothly scrolls an invalid field or newly rendered alert into view and focuses form controls. */
export function revealAndFocus(el: HTMLElement | null) {
  if (!el) return;
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
        el.focus({ preventScroll: true });
      }
    });
  });
}
