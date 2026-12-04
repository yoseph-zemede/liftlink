import { createRoot } from 'react-dom/client';
import { App } from './App';
import { tg } from './api';
import './styles.css';

/** Light or dark follows Telegram (or the device), and Telegram's own bars are tinted to match the app. */
function applyTheme() {
  const dark = tg?.colorScheme ? tg.colorScheme === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches;
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', bg);
  try { tg?.setHeaderColor?.(bg); tg?.setBackgroundColor?.(bg); } catch { /* older Telegram versions */ }
}

applyTheme();
tg?.onEvent?.('themeChanged', applyTheme);
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);
tg?.ready();
tg?.expand();
createRoot(document.getElementById('root')!).render(<App />);
