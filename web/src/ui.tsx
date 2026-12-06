import { Component, type ReactNode } from 'react';
import { initials } from './home';

export type IconName = 'train' | 'plan' | 'progress' | 'clients' | 'settings';

/** Small line icons, drawn here so the app needs no icon library. */
export function Icon({ name }: { name: IconName }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {name === 'train' && <path d="M6.5 6v12M17.5 6v12M3.5 9v6M20.5 9v6M6.5 12h11" />}
      {name === 'plan' && <path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01" />}
      {name === 'progress' && <path d="M5 20v-6M12 20V5M19 20v-10" />}
      {name === 'clients' && (<><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20c0-3.3 2.9-6 6.5-6s6.5 2.7 6.5 6M16 4.7a3.5 3.5 0 010 6.6M18 14.4c2.1.7 3.5 2.6 3.5 5.6" /></>)}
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
      <Icon name={icon} />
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
