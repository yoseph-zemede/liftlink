interface TelegramWebApp {
  initData: string;
  initDataUnsafe: { start_param?: string };
  colorScheme?: 'light' | 'dark';
  ready(): void;
  expand(): void;
  setHeaderColor?(color: string): void;
  setBackgroundColor?(color: string): void;
  setBottomBarColor?(color: string): void;
  onEvent?(event: string, handler: () => void): void;
  HapticFeedback?: { impactOccurred(s: 'light' | 'medium'): void; notificationOccurred(s: 'success' | 'error'): void };
  openTelegramLink(url: string): void;
  openLink?(url: string): void;
}
declare global {
  interface Window { Telegram?: { WebApp: TelegramWebApp } }
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

export const tg = window.Telegram?.WebApp;
const devUser = import.meta.env.VITE_DEV_USER as string | undefined; // browser-only testing, see README

export async function api<T = unknown>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const hasBody = init.body !== undefined;
  const headers: Record<string, string> = { 'ngrok-skip-browser-warning': '1' };
  if (hasBody) headers['content-type'] = 'application/json';
  if (tg?.initData) headers.authorization = `tma ${tg.initData}`;
  else if (devUser) headers['x-dev-user'] = devUser;

  const res = await fetch(`/api${path}`, {
    method: init.method ?? (hasBody ? 'POST' : 'GET'),
    headers,
    body: hasBody ? JSON.stringify(init.body) : undefined,
  });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, (data as { error?: string }).error ?? `Request failed (${res.status})`);
  return data as T;
}

export const haptic = (kind: 'light' | 'success' = 'light') =>
  kind === 'success' ? tg?.HapticFeedback?.notificationOccurred('success') : tg?.HapticFeedback?.impactOccurred('light');

/** Open a direct Telegram chat with a user (by @username when set, or Telegram user ID fallback). */
export function openTelegramChat(username?: string | null, telegramId?: string | number | null): boolean {
  const clean = (username ?? '').replace(/^@+/, '').trim();
  if (clean) {
    const url = `https://t.me/${encodeURIComponent(clean)}`;
    if (tg?.openTelegramLink) tg.openTelegramLink(url);
    else window.open(url, '_blank', 'noopener');
    return true;
  }
  if (telegramId != null && String(telegramId).trim() !== '') {
    const url = `tg://user?id=${encodeURIComponent(String(telegramId))}`;
    if (tg) window.location.href = url;
    else window.open(url, '_blank', 'noopener');
    return true;
  }
  return false;
}

/** Open the admin-configured Telegram support account from Mini App or web browser. */
export function openTelegramSupport(username: string) {
  openTelegramChat(username);
}

/** Fetches a binary resource (an image) with the normal sign-in header. */
export async function apiBlob(path: string): Promise<Blob> {
  const headers: Record<string, string> = { 'ngrok-skip-browser-warning': '1' };
  if (tg?.initData) headers.authorization = `tma ${tg.initData}`;
  else if (devUser) headers['x-dev-user'] = devUser;
  const res = await fetch(`/api${path}`, { headers });
  if (!res.ok) throw new ApiError(res.status, `Request failed (${res.status})`);
  return res.blob();
}
