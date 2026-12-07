import { tg } from './api';
import { DEFAULT_APPEARANCE, effectiveMode, getTheme, parseAppearance, resolveTokens, type Appearance, type Mode } from './themes';

const KEY = 'll.appearance';

export const loadAppearance = (): Appearance => {
  try { return parseAppearance(localStorage.getItem(KEY)); } catch { return parseAppearance(null); }
};
export const saveAppearance = (a: Appearance) => { try { localStorage.setItem(KEY, JSON.stringify(a)); } catch { /* storage blocked: the choice lasts for this visit */ } };

/** Whether Telegram (or, outside Telegram, the device) is in dark mode right now. */
export const systemIsDark = () => (tg?.colorScheme ? tg.colorScheme === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches);

/** Paints the whole app in a theme and mode, and tints Telegram's own bars to match. Returns the mode used. */
export function applyAppearance(a: Appearance): Mode {
  const mode = effectiveMode(a.mode, systemIsDark());
  const tokens = resolveTokens(getTheme(a.theme), mode);
  const root = document.documentElement;
  for (const [name, value] of Object.entries(tokens)) root.style.setProperty(name, value);
  root.dataset.theme = a.theme;
  root.dataset.mode = mode;
  root.style.colorScheme = mode;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', tokens['--bg']);
  try { tg?.setHeaderColor?.(tokens['--bg']); tg?.setBackgroundColor?.(tokens['--bg']); tg?.setBottomBarColor?.(tokens['--surface']); } catch { /* older Telegram versions */ }
  return mode;
}

/** Choose and apply at once, and remember it. */
export function setAppearance(a: Appearance) { saveAppearance(a); applyAppearance(a); }

/** Clears saved theme/mode preference and restores the default appearance. */
export function resetAppearance() {
  try { localStorage.removeItem(KEY); } catch { /* ignore */ }
  applyAppearance(DEFAULT_APPEARANCE);
}
