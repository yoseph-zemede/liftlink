// The app's colour themes. Pure functions and data, so the app, the theme picker and the tests all use the same source.
// Each theme has its own light and dark palette. Everything else (lines, pressed states, tinted surfaces) is derived,
// so a theme only has to say what makes it different.

export type Mode = 'light' | 'dark';
export type ThemeId = 'cobalt' | 'ocean' | 'forest' | 'ember' | 'rose' | 'violet' | 'mocha' | 'graphite';

interface Palette {
  bg: string; surface: string; text: string; muted: string;
  accent: string; onAccent: string; accentText: string; accentSoft: string;
}
export interface Theme { id: ThemeId; name: string; blurb: string; light: Palette; dark: Palette }

// Neutrals are tinted toward each theme's hue, so a theme changes the whole feel and not only the buttons.
export const THEMES: Theme[] = [
  { id: 'cobalt', name: 'Cobalt', blurb: 'Clean and focused',
    light: { bg: '#F3F5FB', surface: '#FFFFFF', text: '#0E1322', muted: '#566077', accent: '#2F55F4', onAccent: '#FFFFFF', accentText: '#2342CC', accentSoft: '#E7EBFF' },
    dark: { bg: '#0A0D14', surface: '#121722', text: '#EDF0F7', muted: '#9AA4BA', accent: '#4562F5', onAccent: '#FFFFFF', accentText: '#9DB1FF', accentSoft: '#19234A' } },
  { id: 'ocean', name: 'Ocean', blurb: 'Cool and clear',
    light: { bg: '#F0F7F8', surface: '#FFFFFF', text: '#0C1C20', muted: '#4A646D', accent: '#0B7A8A', onAccent: '#FFFFFF', accentText: '#08626F', accentSoft: '#DDF1F4' },
    dark: { bg: '#080F12', surface: '#0F181C', text: '#E8F3F5', muted: '#8FA8B0', accent: '#22C3D6', onAccent: '#04181C', accentText: '#6FDCEA', accentSoft: '#0F2F36' } },
  { id: 'forest', name: 'Forest', blurb: 'Fresh and calm',
    light: { bg: '#F1F6F2', surface: '#FFFFFF', text: '#0F1F16', muted: '#4A6455', accent: '#0F7A4F', onAccent: '#FFFFFF', accentText: '#0B6742', accentSoft: '#DCF2E5' },
    dark: { bg: '#09100C', surface: '#111A15', text: '#E7F2EB', muted: '#92A99C', accent: '#3BD38F', onAccent: '#03160C', accentText: '#6FE5B0', accentSoft: '#123225' } },
  { id: 'ember', name: 'Ember', blurb: 'Warm and energetic',
    light: { bg: '#F8F4F1', surface: '#FFFFFF', text: '#1F1511', muted: '#665750', accent: '#D0390F', onAccent: '#FFFFFF', accentText: '#A92C09', accentSoft: '#FFE8DF' },
    dark: { bg: '#110C0A', surface: '#1B1411', text: '#F6EDE8', muted: '#B3A096', accent: '#FF7A4D', onAccent: '#1B0A03', accentText: '#FF9E7B', accentSoft: '#3A1B10' } },
  { id: 'rose', name: 'Rose', blurb: 'Soft and friendly',
    light: { bg: '#FBF3F6', surface: '#FFFFFF', text: '#26121B', muted: '#6F525E', accent: '#D32F6B', onAccent: '#FFFFFF', accentText: '#B01F55', accentSoft: '#FFE3EC' },
    dark: { bg: '#130B0F', surface: '#1E1319', text: '#F8EBF0', muted: '#BBA0AC', accent: '#FF6B9A', onAccent: '#2B0A16', accentText: '#FF9EBF', accentSoft: '#43202F' } },
  { id: 'violet', name: 'Violet', blurb: 'Modern and bold',
    light: { bg: '#F6F4FC', surface: '#FFFFFF', text: '#181330', muted: '#585274', accent: '#6B47F2', onAccent: '#FFFFFF', accentText: '#5430D6', accentSoft: '#EDE8FF' },
    dark: { bg: '#0C0A15', surface: '#151223', text: '#EEEAFA', muted: '#A39DBE', accent: '#9B84FF', onAccent: '#130B30', accentText: '#BBA9FF', accentSoft: '#281F52' } },
  { id: 'mocha', name: 'Mocha', blurb: 'Warm and grounded',
    light: { bg: '#F7F3EF', surface: '#FFFDFB', text: '#211812', muted: '#695A4E', accent: '#8A5A3C', onAccent: '#FFFFFF', accentText: '#744A30', accentSoft: '#F1E4DA' },
    dark: { bg: '#100C0A', surface: '#1A1410', text: '#F3EBE4', muted: '#B5A498', accent: '#D9A47A', onAccent: '#1D1209', accentText: '#E8BE9B', accentSoft: '#33241A' } },
  { id: 'graphite', name: 'Graphite', blurb: 'Quiet and minimal',
    light: { bg: '#F5F5F6', surface: '#FFFFFF', text: '#101012', muted: '#5E5E66', accent: '#17171A', onAccent: '#FFFFFF', accentText: '#17171A', accentSoft: '#E9E9EB' },
    dark: { bg: '#0B0B0C', surface: '#141416', text: '#F2F2F3', muted: '#9B9BA3', accent: '#F2F2F3', onAccent: '#101012', accentText: '#F2F2F3', accentSoft: '#27272B' } },
];
export const DEFAULT_THEME: ThemeId = 'cobalt';

// ---------- colour maths ----------

const toRgb = (hex: string): [number, number, number] => {
  const h = hex.replace('#', '');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
};
const toHex = (rgb: number[]) => '#' + rgb.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('').toUpperCase();

/** `t` of the way from colour a to colour b. */
export function mix(a: string, b: string, t: number): string {
  const [x, y] = [toRgb(a), toRgb(b)];
  return toHex(x.map((v, i) => v + (y[i] - v) * t));
}
export const rgba = (hex: string, alpha: number) => `rgba(${toRgb(hex).join(', ')}, ${alpha})`;

const channel = (v: number) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
const luminance = (hex: string) => { const [r, g, b] = toRgb(hex); return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b); };

/** WCAG contrast ratio between two colours: 1 (none) to 21 (black on white). Body text needs 4.5, large text 3. */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// ---------- tokens ----------

const FIXED = {
  light: { record: '#E9A800', recordSoft: '#FFF1C2', ok: '#12804A', danger: '#BC1F24', shadow: '0 1px 2px rgba(16, 24, 40, .04)', float: '0 10px 30px -6px rgba(16, 24, 40, .22), 0 2px 6px rgba(16, 24, 40, .08)' },
  dark: { record: '#FFC83D', recordSoft: '#3A2F10', ok: '#3DD68C', danger: '#FF7A7E', shadow: '0 1px 2px rgba(0, 0, 0, .3)', float: '0 12px 32px -6px rgba(0, 0, 0, .6), 0 2px 6px rgba(0, 0, 0, .3)' },
} as const;

export const getTheme = (id: string | null | undefined): Theme => THEMES.find((t) => t.id === id) ?? THEMES[0];

/** Every CSS custom property for a theme in a mode. The stylesheet only ever reads these. */
export function resolveTokens(theme: Theme, mode: Mode): Record<string, string> {
  const p = theme[mode];
  const f = FIXED[mode];
  const light = mode === 'light';
  return {
    '--bg': p.bg,
    '--surface': p.surface,
    '--surface-2': mix(p.surface, p.text, light ? 0.05 : 0.08),
    '--text': p.text,
    '--muted': p.muted,
    '--line': mix(p.bg, p.text, light ? 0.09 : 0.1),
    '--line-strong': mix(p.bg, p.text, 0.22),
    '--accent': p.accent,
    // Pressing moves away from the label colour's opposite, so the label never gets harder to read mid-tap.
    '--accent-press': mix(p.accent, luminance(p.onAccent) > 0.5 ? '#000000' : '#FFFFFF', 0.12),
    '--accent-2': mix(p.accent, '#000000', light ? 0.32 : 0.3),
    '--accent-text': p.accentText,
    '--accent-soft': p.accentSoft,
    '--on-accent': p.onAccent,
    '--on-accent-ring': rgba(p.onAccent, 0.2),
    '--record': f.record,
    '--record-soft': f.recordSoft,
    '--ok': f.ok,
    '--danger': f.danger,
    '--danger-soft': mix(p.surface, f.danger, 0.13),
    '--shadow': f.shadow,
    '--shadow-float': f.float,
    // The tab bar is the page's surface seen through frosted glass.
    '--glass': rgba(p.surface, light ? 0.86 : 0.82),
  };
}

// ---------- the person's choice ----------

export type ModePref = 'auto' | 'light' | 'dark';
export interface Appearance { theme: ThemeId; mode: ModePref }
export const DEFAULT_APPEARANCE: Appearance = { theme: DEFAULT_THEME, mode: 'auto' };

/** Reads a saved choice defensively: anything missing, old or damaged falls back to the defaults. */
export function parseAppearance(raw: string | null): Appearance {
  try {
    const o = JSON.parse(raw ?? '') as Partial<Appearance>;
    return {
      theme: THEMES.some((t) => t.id === o.theme) ? (o.theme as ThemeId) : DEFAULT_THEME,
      mode: o.mode === 'light' || o.mode === 'dark' || o.mode === 'auto' ? o.mode : 'auto',
    };
  } catch { return DEFAULT_APPEARANCE; }
}

/** Auto follows Telegram or the device; light and dark are fixed. */
export const effectiveMode = (pref: ModePref, systemDark: boolean): Mode => (pref === 'auto' ? (systemDark ? 'dark' : 'light') : pref);
