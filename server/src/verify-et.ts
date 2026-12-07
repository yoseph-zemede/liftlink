import { createHmac, timingSafeEqual } from 'node:crypto';

const VERIFY_ET_API = 'https://verify.et';

export const VERIFY_ET_BANKS = [
  { id: 'telebirr', label: 'Telebirr', hint: 'Enter your Telebirr transaction ID (e.g. CE25...)' },
  { id: 'cbe', label: 'Commercial Bank of Ethiopia (CBE)', hint: 'Enter your FT reference or mbreciept link' },
  { id: 'boa', label: 'Bank of Abyssinia (BOA)', hint: 'Enter your BOA transaction reference' },
  { id: 'awash', label: 'Awash Bank', hint: 'Enter your Awash transaction reference' },
  { id: 'dashen', label: 'Dashen Bank', hint: 'Enter your Dashen transaction reference' },
  { id: 'mpesa', label: 'M-Pesa Ethiopia', hint: 'Enter your M-Pesa transaction code' },
] as const;

export type VerifyEtBank = (typeof VERIFY_ET_BANKS)[number]['id'];

export interface VerifyEtAccountConfig {
  bank: VerifyEtBank;
  enabled: boolean;
  account_number: string;
  account_name: string;
}

export interface CustomerBankOption {
  id: VerifyEtBank;
  label: string;
  hint: string;
  account_number: string;
  account_name: string;
}

const VALID_BANK_IDS = new Set<VerifyEtBank>(VERIFY_ET_BANKS.map((b) => b.id));

/**
 * Normalizes per-bank Verify.et receiving accounts (supports legacy single-name columns seamlessly).
 */
export function resolveVerifyEtAccounts(
  rawAccounts: unknown,
  legacy?: { telebirr?: string | null; cbe?: string | null; accountName?: string | null },
): VerifyEtAccountConfig[] {
  const byBank = new Map<VerifyEtBank, VerifyEtAccountConfig>();
  if (Array.isArray(rawAccounts)) {
    for (const item of rawAccounts) {
      if (!item || typeof item !== 'object') continue;
      const o = item as Record<string, unknown>;
      const bank = o.bank as VerifyEtBank;
      if (!VALID_BANK_IDS.has(bank)) continue;
      const num = typeof o.account_number === 'string' ? o.account_number.trim() : '';
      const name = typeof o.account_name === 'string' ? o.account_name.trim() : '';
      const enabled = typeof o.enabled === 'boolean' ? o.enabled : Boolean(num);
      byBank.set(bank, { bank, enabled, account_number: num, account_name: name });
    }
  }

  if (byBank.size === 0 && legacy) {
    const sharedName = legacy.accountName?.trim() ?? '';
    const tb = legacy.telebirr?.trim() ?? '';
    const cbe = legacy.cbe?.trim() ?? '';
    if (tb) byBank.set('telebirr', { bank: 'telebirr', enabled: true, account_number: tb, account_name: sharedName });
    if (cbe) byBank.set('cbe', { bank: 'cbe', enabled: true, account_number: cbe, account_name: sharedName });
  }

  return VERIFY_ET_BANKS.map((meta) => (
    byBank.get(meta.id) ?? { bank: meta.id, enabled: false, account_number: '', account_name: '' }
  ));
}

export function activeVerifyEtOptions(accounts: VerifyEtAccountConfig[]): CustomerBankOption[] {
  const metaMap = new Map(VERIFY_ET_BANKS.map((m) => [m.id, m]));
  return accounts
    .filter((a) => a.enabled && a.account_number.trim().length > 0)
    .map((a) => {
      const m = metaMap.get(a.bank)!;
      return {
        id: a.bank,
        label: m.label,
        hint: m.hint,
        account_number: a.account_number.trim(),
        account_name: a.account_name.trim(),
      };
    });
}

export function buildVerifyEtPayload(input: {
  bank: VerifyEtBank;
  reference: string;
  cbeAccount?: string | null;
}): Record<string, string> {
  const ref = input.reference.trim();
  if (input.bank === 'telebirr') {
    return { bank: 'telebirr', transactionNumber: ref };
  }
  if (input.bank === 'cbe') {
    const acct = input.cbeAccount?.replace(/\s+/g, '') ?? '';
    const out: Record<string, string> = { bank: 'cbe', reference: ref };
    if (/^\d{8}$/.test(acct)) out.accountSuffix = acct;
    else if (acct.length >= 8) out.accountNumber = acct;
    return out;
  }
  return { bank: input.bank, reference: ref };
}

/**
 * Verifies incoming Verify.et webhook requests.
 * Per Verify.et docs: HMAC-SHA256 of `${X-Webhook-Timestamp}.${rawBody}` formatted as `sha256=<hex>`.
 */
export function verifyVerifyEtWebhookSignature(
  rawBody: string,
  timestampHeader: string | undefined,
  signatureHeader: string | undefined,
  secret: string,
  nowMs = Date.now(),
): boolean {
  if (!timestampHeader || !signatureHeader || !secret) return false;
  const ts = /^\d+$/.test(timestampHeader.trim())
    ? Number(timestampHeader.trim()) * 1000
    : Date.parse(timestampHeader.trim());
  if (!Number.isFinite(ts) || Math.abs(nowMs - ts) > 5 * 60 * 1000) return false;

  const expected = createHmac('sha256', secret).update(`${timestampHeader.trim()}.${rawBody}`).digest();
  const tokens = signatureHeader.split(/[\s,]+/).filter(Boolean);

  for (const tok of tokens) {
    const clean = tok.startsWith('sha256=') ? tok.slice(7) : tok;
    if (!/^[a-f0-9]+$/i.test(clean)) continue;
    const provided = Buffer.from(clean, 'hex');
    if (provided.length === expected.length && timingSafeEqual(provided, expected)) return true;
  }
  return false;
}

export interface VerifyEtResult {
  verified: boolean;
  pending: boolean;
  status: 'paid' | 'pending' | 'failed';
  verificationId: string | null;
  amount: number;
  currency: string;
  reference: string | null;
  payer: string | null;
  receiver: string | null;
  error: string | null;
}

export function normalizeVerifyEtResponse(raw: unknown, fallbackRef: string): VerifyEtResult {
  const body = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const data = (body.data && typeof body.data === 'object' ? body.data : body) as Record<string, unknown>;

  const verificationId = typeof data.verificationId === 'string'
    ? data.verificationId
    : typeof body.verificationId === 'string'
      ? body.verificationId
      : typeof data.requestId === 'string'
        ? data.requestId
        : null;

  const verifiedFlag = data.verified === true || (body.success === true && data.status === 'completed' && data.verified !== false);
  const rawStatus = String(data.status ?? body.status ?? '').toLowerCase();
  const pending = !verifiedFlag && (rawStatus === 'pending' || rawStatus === 'processing' || rawStatus === 'queued');

  const amountVal = Number(data.amount ?? body.amount ?? 0);
  const currencyVal = String(data.currency ?? body.currency ?? 'ETB').toUpperCase();
  const reference = String(data.referenceNumber ?? data.receiptNumber ?? data.reference ?? body.reference ?? fallbackRef);
  const payer = typeof data.senderName === 'string' ? data.senderName : typeof data.payer === 'string' ? data.payer : null;
  const receiver = typeof data.receiverName === 'string' ? data.receiverName : null;
  const errMsg = typeof data.error === 'string' ? data.error : typeof body.message === 'string' && !verifiedFlag && !pending ? body.message : null;

  return {
    verified: verifiedFlag,
    pending,
    status: verifiedFlag ? 'paid' : pending ? 'pending' : 'failed',
    verificationId,
    amount: Number.isFinite(amountVal) ? amountVal : 0,
    currency: currencyVal,
    reference,
    payer,
    receiver,
    error: errMsg,
  };
}

export async function submitVerifyEtVerification(input: {
  apiKey: string;
  bank: VerifyEtBank;
  reference: string;
  cbeAccount?: string | null;
  idempotencyKey: string;
}): Promise<VerifyEtResult> {
  const payload = buildVerifyEtPayload({
    bank: input.bank,
    reference: input.reference,
    cbeAccount: input.cbeAccount,
  });

  const res = await fetch(`${VERIFY_ET_API}/api/verify?waitMs=8000`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': input.apiKey,
      'idempotency-key': input.idempotencyKey,
    },
    body: JSON.stringify(payload),
  });

  const raw = await res.json().catch(() => ({}));
  if (res.status === 202) {
    const parsed = normalizeVerifyEtResponse(raw, input.reference);
    return { ...parsed, pending: true, verified: false, status: 'pending' };
  }
  if (!res.ok) {
    const msg = (raw && typeof raw === 'object' && typeof (raw as { message?: unknown }).message === 'string')
      ? (raw as { message: string }).message
      : (raw && typeof raw === 'object' && typeof (raw as { error?: unknown }).error === 'string')
        ? (raw as { error: string }).error
        : `Verify.et rejected verification (${res.status})`;
    throw new Error(msg);
  }
  return normalizeVerifyEtResponse(raw, input.reference);
}

export async function pollVerifyEtVerification(apiKey: string, verificationId: string, fallbackRef: string): Promise<VerifyEtResult> {
  const res = await fetch(`${VERIFY_ET_API}/api/verify/${encodeURIComponent(verificationId)}`, {
    headers: { 'x-api-key': apiKey },
  });
  const raw = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = (raw && typeof raw === 'object' && typeof (raw as { message?: unknown }).message === 'string')
      ? (raw as { message: string }).message
      : `Verify.et lookup failed (${res.status})`;
    throw new Error(msg);
  }
  return normalizeVerifyEtResponse(raw, fallbackRef);
}
