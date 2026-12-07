import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const CHAPA_API = 'https://api.chapa.co/v1';

/** Encrypts sensitive payment keys at rest using AES-256-GCM before storing in Postgres. */
export function encryptSecret(plaintext: string, keySeed: Buffer): string {
  const key = createHash('sha256').update(keySeed).digest();
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `aesgcm:${iv.toString('base64url')}:${tag.toString('base64url')}:${enc.toString('base64url')}`;
}

export function decryptSecret(stored: string | null | undefined, keySeed: Buffer): string {
  if (!stored) return '';
  if (!stored.startsWith('aesgcm:')) return stored;
  const parts = stored.split(':');
  if (parts.length !== 4) return '';
  try {
    const key = createHash('sha256').update(keySeed).digest();
    const iv = Buffer.from(parts[1], 'base64url');
    const tag = Buffer.from(parts[2], 'base64url');
    const data = Buffer.from(parts[3], 'base64url');
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

export function maskApiKey(val: string): string {
  if (!val) return '';
  if (val.length <= 8) return '••••';
  return `${val.slice(0, Math.min(12, val.length - 4))}••••${val.slice(-4)}`;
}

/**
 * Verifies Chapa webhook signature (`chapa-signature` or `x-chapa-signature`).
 * Per Chapa docs, a webhook signature may match HMAC-SHA256(secret, rawBody) or HMAC-SHA256(secret, secret).
 */
export function verifyChapaWebhookSignature(rawBody: string, headerValue: string | undefined, secret: string): boolean {
  if (!headerValue || !secret) return false;
  const cleanHeader = headerValue.trim().toLowerCase();
  if (!/^[a-f0-9]+$/.test(cleanHeader)) return false;
  const provided = Buffer.from(cleanHeader, 'hex');

  const bodyDigest = createHmac('sha256', secret).update(rawBody).digest();
  if (provided.length === bodyDigest.length && timingSafeEqual(provided, bodyDigest)) return true;

  const secretDigest = createHmac('sha256', secret).update(secret).digest();
  return provided.length === secretDigest.length && timingSafeEqual(provided, secretDigest);
}

/**
 * Chapa 3DES-ECB payload encryption helper (for direct-charge flows requiring an encryption key).
 */
export function encryptChapaDirectPayload(payload: object, encryptionKey: string): string {
  const keyBuf = Buffer.from(encryptionKey, 'utf8').subarray(0, 24);
  const cipher = createCipheriv('des-ede3', keyBuf, null);
  cipher.setAutoPadding(true);
  const raw = JSON.stringify(payload);
  return Buffer.concat([cipher.update(raw, 'utf8'), cipher.final()]).toString('base64');
}

export interface ChapaInitInput {
  secretKey: string;
  amount: number;
  currency: string;
  email: string;
  first_name: string;
  last_name?: string;
  phone_number?: string;
  tx_ref: string;
  callback_url: string;
  return_url: string;
  title: string;
  description: string;
}

export interface ChapaInitResult {
  checkout_url: string;
}

export async function chapaInitializeTransaction(input: ChapaInitInput): Promise<ChapaInitResult> {
  const res = await fetch(`${CHAPA_API}/transaction/initialize`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${input.secretKey}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      amount: String(input.amount),
      currency: input.currency.toUpperCase(),
      email: input.email,
      first_name: input.first_name,
      last_name: input.last_name ?? 'LiftLink',
      ...(input.phone_number ? { phone_number: input.phone_number } : {}),
      tx_ref: input.tx_ref,
      callback_url: input.callback_url,
      return_url: input.return_url,
      customization: {
        title: input.title.slice(0, 16),
        description: input.description.slice(0, 50),
      },
    }),
  });

  const data = (await res.json().catch(() => ({}))) as {
    status?: string;
    message?: unknown;
    data?: { checkout_url?: string };
  };
  const checkoutUrl = data?.data?.checkout_url;
  if (!res.ok || data?.status !== 'success' || !checkoutUrl) {
    const msg = typeof data?.message === 'string' ? data.message : `Chapa error (${res.status})`;
    throw new Error(msg);
  }
  return { checkout_url: checkoutUrl };
}

export interface ChapaVerifyResult {
  paid: boolean;
  status: string;
  amount: number;
  currency: string;
  tx_ref: string;
  chapa_ref: string | null;
  method: string | null;
}

export async function chapaVerifyTransaction(txRef: string, secretKey: string): Promise<ChapaVerifyResult> {
  const res = await fetch(`${CHAPA_API}/transaction/verify/${encodeURIComponent(txRef)}`, {
    headers: { authorization: `Bearer ${secretKey}` },
  });
  const body = (await res.json().catch(() => ({}))) as {
    status?: string;
    message?: unknown;
    data?: {
      status?: string;
      amount?: string | number;
      currency?: string;
      tx_ref?: string;
      reference?: string;
      method?: string;
    };
  };

  if (!res.ok) {
    const msg = typeof body?.message === 'string' ? body.message : `Chapa verify failed (${res.status})`;
    throw new Error(msg);
  }

  const d = body.data ?? {};
  const txStatus = String(d.status ?? body.status ?? '').toLowerCase();
  return {
    paid: body.status === 'success' && txStatus === 'success',
    status: txStatus || 'pending',
    amount: Number(d.amount ?? 0),
    currency: String(d.currency ?? '').toUpperCase(),
    tx_ref: String(d.tx_ref ?? txRef),
    chapa_ref: d.reference ? String(d.reference) : null,
    method: d.method ? String(d.method) : null,
  };
}
