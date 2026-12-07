// Small pure helpers for the home screen, so they can be tested without a browser.

export interface WeekDay { key: string; label: string; done: boolean; today: boolean }

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** The current week (Monday or Sunday start), marking days that have a workout. Uses the device's local days. */
export function weekDays(now: Date, workoutStarts: string[], locale?: string, weekStart: 0 | 1 = 1): WeekDay[] {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const offset = weekStart === 0 ? start.getDay() : (start.getDay() + 6) % 7;
  start.setDate(start.getDate() - offset);
  const trained = new Set(workoutStarts.map((s) => ymd(new Date(s))));
  const weekday = new Intl.DateTimeFormat(locale, { weekday: 'narrow' });
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    const key = ymd(d);
    return { key, label: weekday.format(d), done: trained.has(key), today: key === ymd(now) };
  });
}

export function greeting(now: Date): string {
  const h = now.getHours();
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}

/** Up to two capital letters from a name, for avatars. */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  const letters = parts.length === 1 ? [...parts[0]].slice(0, 1) : [[...parts[0]][0], [...parts[parts.length - 1]][0]];
  return letters.join('').toUpperCase();
}

/** "Iron Temple Gym, Addis Ababa" from whichever parts exist. */
export const placeLine = (gym?: string | null, location?: string | null) => [gym, location].filter(Boolean).join(', ');

/** Formats a weight number with the chosen decimal precision (0, 1, or 2), trimming trailing zeros. */
export function formatWeight(value: number, decimals: 0 | 1 | 2 = 2): string {
  if (!Number.isFinite(value)) return '';
  const factor = 10 ** decimals;
  const rounded = Math.round(value * factor) / factor;
  return String(rounded);
}

export type DiagramPref = 'auto' | 'male' | 'female';
export type DiagramVariant = 'male' | 'female';

/** Resolves whether to draw the male or female muscle diagram from preference and profile gender. */
export function resolveDiagramVariant(pref: DiagramPref, profileGender?: string | null): DiagramVariant {
  if (pref === 'male' || pref === 'female') return pref;
  return profileGender === 'female' ? 'female' : 'male';
}
