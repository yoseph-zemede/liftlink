import { createRoot } from 'react-dom/client';
import { App } from './App';
import { tg } from './api';
import { applyAppearance, loadAppearance } from './appearance';
import './styles.css';

// Light or dark follows Telegram unless the person chose; the theme is whatever they picked.
const paint = () => applyAppearance(loadAppearance());
paint();
tg?.onEvent?.('themeChanged', paint);
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', paint);
tg?.ready();
tg?.expand();
createRoot(document.getElementById('root')!).render(<App />);
