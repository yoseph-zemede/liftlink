import { useState } from 'react';
import { loadAppearance, setAppearance } from './appearance';
import { THEMES, type Appearance, type Mode, type ModePref } from './themes';

const MODES: [ModePref, string][] = [['auto', 'Auto'], ['light', 'Light'], ['dark', 'Dark']];
const BOTH: Mode[] = ['light', 'dark'];

/** Light, dark or automatic, and a choice of colour themes. Every theme shows its light and dark version side by side. */
export function AppearanceSettings() {
  const [a, setA] = useState<Appearance>(loadAppearance);
  const choose = (next: Appearance) => { setA(next); setAppearance(next); };
  return (
    <>
      <p className="section-label">Theme & mode</p>
      <p className="muted">Auto follows Telegram, so the app switches with it. Every theme comes in light and dark.</p>
      <div className="segmented" role="group" aria-label="Light or dark">
        {MODES.map(([key, label]) => <button key={key} className="seg" aria-pressed={a.mode === key} onClick={() => choose({ ...a, mode: key })}>{label}</button>)}
      </div>
      <div className="themes" role="radiogroup" aria-label="Colour theme">
        {THEMES.map((t) => (
          <button key={t.id} role="radio" aria-checked={a.theme === t.id} aria-label={`${t.name}, ${t.blurb}`} className="theme" onClick={() => choose({ ...a, theme: t.id })}>
            <span className="previews" aria-hidden="true">
              {BOTH.map((m) => {
                const p = t[m];
                return (
                  <span key={m} className="mini" style={{ background: p.bg }}>
                    <i style={{ background: p.surface }}><b style={{ background: p.accent }} /><em style={{ background: p.muted }} /></i>
                  </span>
                );
              })}
            </span>
            <span className="theme-name">
              <strong>{t.name}</strong>
              <span className="muted">{t.blurb}</span>
            </span>
          </button>
        ))}
      </div>
    </>
  );
}
