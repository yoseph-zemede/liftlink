import { createHmac, timingSafeEqual } from 'node:crypto';

export interface TelegramUser {
  id: number;
  first_name: string;
  last_name?: string;
  username?: string;
  language_code?: string;
}

export interface ValidatedInitData {
  user: TelegramUser;
  authDate: number;
  startParam?: string;
}

/**
 * Validates the `initData` string a Telegram Mini App sends, as described in Telegram's docs:
 * secret = HMAC_SHA256(key="WebAppData", msg=botToken); hash = HMAC_SHA256(key=secret, msg=dataCheckString).
 * Throws on any failure so callers can map it to a 401.
 */
export function validateInitData(
  initData: string,
  botToken: string,
  maxAgeSeconds = 24 * 60 * 60,
  now = Date.now(),
): ValidatedInitData {
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash) throw new Error('initData has no hash');
  params.delete('hash');

  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');

  const secret = createHmac('sha256', 'WebAppData').update(botToken).digest();
  const expected = createHmac('sha256', secret).update(dataCheckString).digest();

  const given = Buffer.from(hash, 'hex');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    throw new Error('initData signature mismatch');
  }

  const authDate = Number(params.get('auth_date'));
  if (!Number.isFinite(authDate) || authDate <= 0) throw new Error('initData has no auth_date');
  const ageSeconds = Math.floor(now / 1000) - authDate;
  if (ageSeconds > maxAgeSeconds) throw new Error('initData expired');
  if (ageSeconds < -60) throw new Error('initData is dated in the future');

  const rawUser = params.get('user');
  if (!rawUser) throw new Error('initData has no user');
  const user = JSON.parse(rawUser) as TelegramUser;
  if (typeof user.id !== 'number' || typeof user.first_name !== 'string') {
    throw new Error('initData user is malformed');
  }

  return { user, authDate, startParam: params.get('start_param') ?? undefined };
}
