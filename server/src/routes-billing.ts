import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { HttpError } from './access.ts';
import { deriveSigningSecret } from './admin.ts';
import {
  chapaInitializeTransaction, chapaVerifyTransaction, decryptSecret, maskApiKey, verifyChapaWebhookSignature,
} from './chapa.ts';
import { config } from './config.ts';
import { pool, tx } from './db.ts';
import {
  computeExtendedExpiry, evaluateSubscriptionAccess, type BillingPolicy, type IntervalUnit,
} from './subscription.ts';
import {
  activeVerifyEtOptions, normalizeVerifyEtResponse, pollVerifyEtVerification, resolveVerifyEtAccounts,
  submitVerifyEtVerification, VERIFY_ET_BANKS, verifyVerifyEtWebhookSignature,
  type VerifyEtAccountConfig, type VerifyEtBank, type VerifyEtResult,
} from './verify-et.ts';

export interface BillingRuntime {
  trial_days: number;
  enforced: boolean;
  verify_et_enabled: boolean;
  verify_et_api_key: string;
  verify_et_webhook_secret: string;
  verify_et_telebirr: string;
  verify_et_cbe_account: string;
  verify_et_account_name: string;
  verify_et_instructions: string;
  verify_et_accounts: VerifyEtAccountConfig[];
  verify_et_ready: boolean;
  support_telegram_username: string;
  chapa_enabled: boolean;
  chapa_mode: 'test' | 'live';
  public_key: string;
  secret_key: string;
  encryption_key: string;
  webhook_secret: string;
  chapa_ready: boolean;
}

export async function loadBillingRuntime(): Promise<BillingRuntime> {
  const secretSeed = deriveSigningSecret(config.adminSessionSecret, config.botToken, config.databaseUrl);
  const res = await pool
    .query(
      `SELECT trial_days, enforced, chapa_enabled, verify_et_enabled,
              chapa_mode, chapa_public_key, chapa_secret_enc, chapa_encryption_enc, chapa_webhook_secret_enc,
              verify_et_api_key_enc, verify_et_webhook_secret_enc,
              verify_et_telebirr, verify_et_cbe_account, verify_et_account_name, verify_et_instructions,
              verify_et_accounts, support_telegram_username
       FROM billing_settings WHERE id = 1`,
    )
    .catch(() => ({ rows: [] as Record<string, unknown>[] }));

  const row = res.rows[0] as Record<string, unknown> | undefined;
  const trial_days = typeof row?.trial_days === 'number' ? row.trial_days : config.trialDays;
  const enforced = typeof row?.enforced === 'boolean' ? row.enforced : true;

  const verify_et_enabled = typeof row?.verify_et_enabled === 'boolean' ? row.verify_et_enabled : true;
  const verify_et_api_key = decryptSecret(row?.verify_et_api_key_enc as string | undefined, secretSeed) || config.verifyEtApiKey;
  const verify_et_webhook_secret = decryptSecret(row?.verify_et_webhook_secret_enc as string | undefined, secretSeed) || config.verifyEtWebhookSecret;
  const verify_et_telebirr = typeof row?.verify_et_telebirr === 'string' ? row.verify_et_telebirr : '';
  const legacyCbe = typeof row?.verify_et_cbe_account === 'string' ? row.verify_et_cbe_account : '';
  const verify_et_account_name = typeof row?.verify_et_account_name === 'string' ? row.verify_et_account_name : '';
  const verify_et_instructions = typeof row?.verify_et_instructions === 'string' ? row.verify_et_instructions : '';
  const verify_et_accounts = resolveVerifyEtAccounts(row?.verify_et_accounts, {
    telebirr: verify_et_telebirr,
    cbe: legacyCbe,
    accountName: verify_et_account_name,
  });
  const cbeFromList = verify_et_accounts.find((a) => a.bank === 'cbe' && a.enabled)?.account_number ?? '';
  const verify_et_cbe_account = cbeFromList || legacyCbe;

  const chapa_enabled = typeof row?.chapa_enabled === 'boolean' ? row.chapa_enabled : false;
  const support_telegram_username = typeof row?.support_telegram_username === 'string' ? row.support_telegram_username : '';
  const chapa_mode = row?.chapa_mode === 'live' ? 'live' : 'test';
  const public_key = (typeof row?.chapa_public_key === 'string' && row.chapa_public_key.trim()) || config.chapaPublicKey;
  const secret_key = decryptSecret(row?.chapa_secret_enc as string | undefined, secretSeed) || config.chapaSecretKey;
  const encryption_key = decryptSecret(row?.chapa_encryption_enc as string | undefined, secretSeed) || config.chapaEncryptionKey;
  const webhook_secret = decryptSecret(row?.chapa_webhook_secret_enc as string | undefined, secretSeed) || config.chapaWebhookSecret;

  return {
    trial_days,
    enforced,
    verify_et_enabled,
    verify_et_api_key,
    verify_et_webhook_secret,
    verify_et_telebirr,
    verify_et_cbe_account,
    verify_et_account_name,
    verify_et_instructions,
    verify_et_accounts,
    verify_et_ready: Boolean(verify_et_api_key),
    support_telegram_username,
    chapa_enabled,
    chapa_mode,
    public_key,
    secret_key,
    encryption_key,
    webhook_secret,
    chapa_ready: Boolean(public_key && secret_key),
  };
}

export function sanitizeBillingSettings(rt: BillingRuntime) {
  return {
    trial_days: rt.trial_days,
    enforced: rt.enforced,
    verify_et_enabled: rt.verify_et_enabled,
    verify_et_ready: rt.verify_et_ready,
    has_verify_et_api_key: Boolean(rt.verify_et_api_key),
    verify_et_api_key_masked: maskApiKey(rt.verify_et_api_key),
    has_verify_et_webhook_secret: Boolean(rt.verify_et_webhook_secret),
    verify_et_telebirr: rt.verify_et_telebirr,
    verify_et_cbe_account: rt.verify_et_cbe_account,
    verify_et_account_name: rt.verify_et_account_name,
    verify_et_instructions: rt.verify_et_instructions,
    verify_et_accounts: rt.verify_et_accounts,
    verify_et_bank_catalog: VERIFY_ET_BANKS,
    support_telegram_username: rt.support_telegram_username || null,
    chapa_enabled: rt.chapa_enabled,
    chapa_mode: rt.chapa_mode,
    chapa_public_key: rt.public_key,
    has_secret_key: Boolean(rt.secret_key),
    secret_key_masked: maskApiKey(rt.secret_key),
    has_encryption_key: Boolean(rt.encryption_key),
    encryption_key_masked: maskApiKey(rt.encryption_key),
    has_webhook_secret: Boolean(rt.webhook_secret),
    webhook_secret_masked: maskApiKey(rt.webhook_secret),
    chapa_ready: rt.chapa_ready,
  };
}

interface PaymentRecord {
  id: string;
  user_id: string;
  plan_name: string;
  tx_ref: string;
  chapa_ref: string | null;
  provider: 'chapa' | 'verify_et';
  bank: string | null;
  external_ref: string | null;
  amount: number;
  currency: string;
  interval_unit: IntervalUnit;
  interval_count: number;
  status: 'pending' | 'pending_review' | 'paid' | 'failed' | 'rejected';
}

export async function grantSubscriptionInTx(
  txRef: string,
  meta: {
    upstreamRef: string | null;
    method: string | null;
    externalRef?: string | null;
    reviewNote?: string | null;
    reviewedBy?: string | null;
  },
) {
  await tx(async (c) => {
    const locked = (
      await c.query(
        `SELECT id, status, user_id, plan_name, interval_unit, interval_count
         FROM payments WHERE tx_ref = $1 FOR UPDATE`,
        [txRef],
      )
    ).rows[0] as PaymentRecord | undefined;

    if (!locked || locked.status === 'paid') return;

    await c.query(
      `UPDATE payments
       SET status = 'paid',
           chapa_ref = COALESCE($2, chapa_ref),
           payment_method = COALESCE($3, payment_method),
           external_ref = COALESCE($4, external_ref),
           review_note = COALESCE($5, review_note),
           reviewed_by = COALESCE($6, reviewed_by),
           reviewed_at = CASE WHEN $6 IS NOT NULL THEN now() ELSE reviewed_at END,
           verified_at = now()
       WHERE id = $1`,
      [locked.id, meta.upstreamRef, meta.method, meta.externalRef ?? null, meta.reviewNote ?? null, meta.reviewedBy ?? null],
    );

    const userRow = (await c.query(`SELECT subscription_expires_at FROM users WHERE id = $1 FOR UPDATE`, [locked.user_id])).rows[0];
    const nextExpiry = computeExtendedExpiry(
      userRow?.subscription_expires_at as string | null | undefined,
      locked.interval_unit,
      locked.interval_count,
      new Date(),
    );

    await c.query(
      `UPDATE users
       SET subscription_expires_at = $2, subscription_plan_name = $3
       WHERE id = $1`,
      [locked.user_id, nextExpiry.toISOString(), locked.plan_name],
    );
  });
}

async function applyVerifyEtResult(
  existing: PaymentRecord,
  res: VerifyEtResult,
  onFailStatus: 'failed' | 'pending_review' = 'failed',
): Promise<{ paid: boolean; status: string }> {
  if (res.pending) {
    if (res.verificationId && !existing.chapa_ref) {
      await pool.query(`UPDATE payments SET chapa_ref = $2 WHERE id = $1`, [existing.id, res.verificationId]);
    }
    return { paid: false, status: 'pending' };
  }
  if (!res.verified) {
    await pool.query(
      `UPDATE payments SET status = $3, failure_reason = COALESCE($2, failure_reason) WHERE id = $1 AND status IN ('pending', 'pending_review')`,
      [existing.id, res.error ?? 'Not verified automatically', onFailStatus],
    );
    return { paid: false, status: onFailStatus };
  }
  if (res.currency && res.currency !== existing.currency.toUpperCase()) {
    const reason = 'Payment currency mismatch.';
    await pool.query(`UPDATE payments SET status = $3, failure_reason = $2 WHERE id = $1`, [existing.id, reason, onFailStatus]);
    return { paid: false, status: onFailStatus };
  }
  if (res.amount + 0.01 < Number(existing.amount)) {
    const reason = `Verified transfer amount (${res.amount} ${res.currency}) is less than the plan price (${existing.amount} ${existing.currency}).`;
    await pool.query(`UPDATE payments SET status = $3, failure_reason = $2 WHERE id = $1`, [existing.id, reason, onFailStatus]);
    return { paid: false, status: onFailStatus };
  }

  try {
    await grantSubscriptionInTx(existing.tx_ref, {
      upstreamRef: res.verificationId,
      method: existing.bank ? `verify.et (${existing.bank})` : 'verify.et',
      externalRef: res.reference ?? existing.external_ref,
    });
  } catch (e) {
    if ((e as { code?: string }).code === '23505') {
      throw new HttpError(409, 'This transaction reference has already been redeemed.');
    }
    throw e;
  }
  return { paid: true, status: 'paid' };
}

export async function verifyAndFulfillPayment(txRef: string, runtime?: BillingRuntime): Promise<{ paid: boolean; status: string }> {
  const rt = runtime ?? (await loadBillingRuntime());

  const existing = (
    await pool.query(
      `SELECT id, user_id, plan_name, tx_ref, chapa_ref, provider, bank, external_ref,
              amount, currency, interval_unit, interval_count, status
       FROM payments WHERE tx_ref = $1`,
      [txRef],
    )
  ).rows[0] as PaymentRecord | undefined;

  if (!existing) throw new HttpError(404, 'Payment transaction not found.');
  if (existing.status === 'paid') return { paid: true, status: 'paid' };

  if (existing.provider === 'verify_et') {
    if (!rt.verify_et_api_key) throw new HttpError(503, 'This payment method has not been set up yet.');
    const verificationId = existing.chapa_ref;
    const res = verificationId
      ? await pollVerifyEtVerification(rt.verify_et_api_key, verificationId, existing.external_ref ?? existing.tx_ref)
      : await submitVerifyEtVerification({
          apiKey: rt.verify_et_api_key,
          bank: (existing.bank as VerifyEtBank) || 'telebirr',
          reference: existing.external_ref ?? existing.tx_ref,
          cbeAccount: rt.verify_et_cbe_account || null,
          idempotencyKey: existing.tx_ref,
        });
    return applyVerifyEtResult(existing, res, existing.status === 'pending_review' ? 'pending_review' : 'failed');
  }

  if (!rt.secret_key) throw new HttpError(503, 'This payment method has not been set up yet.');

  const verified = await chapaVerifyTransaction(txRef, rt.secret_key);
  if (!verified.paid) {
    if (verified.status === 'failed' || verified.status === 'cancelled') {
      await pool.query(`UPDATE payments SET status = 'failed' WHERE id = $1 AND status = 'pending'`, [existing.id]);
    }
    return { paid: false, status: verified.status };
  }

  if (verified.currency && verified.currency !== existing.currency.toUpperCase()) {
    throw new HttpError(400, 'Payment currency mismatch.');
  }
  if (verified.amount + 0.01 < Number(existing.amount)) {
    throw new HttpError(400, 'Paid amount does not match plan price.');
  }

  await grantSubscriptionInTx(existing.tx_ref, {
    upstreamRef: verified.chapa_ref,
    method: verified.method ?? 'chapa',
  });
  return { paid: true, status: 'paid' };
}

export function registerBillingRoutes(app: FastifyInstance) {
  app.get('/api/billing/plans', async () => {
    const [rt, plansRes] = await Promise.all([
      loadBillingRuntime(),
      pool.query(
        `SELECT id, name, description, price, currency, interval_unit, interval_count, badge, features
         FROM subscription_plans WHERE active ORDER BY sort_order, price`,
      ),
    ]);
    return {
      trial_days: rt.trial_days,
      enforced: rt.enforced,
      chapa_ready: rt.chapa_enabled && rt.chapa_ready,
      chapa_mode: rt.chapa_mode,
      public_key: rt.chapa_enabled ? (rt.public_key || null) : null,
      support_telegram_username: rt.support_telegram_username || null,
      providers: {
        verify_et: {
          enabled: rt.verify_et_enabled,
          ready: rt.verify_et_ready && activeVerifyEtOptions(rt.verify_et_accounts).length > 0,
          banks: activeVerifyEtOptions(rt.verify_et_accounts),
          instructions: rt.verify_et_instructions || null,
        },
        chapa: {
          enabled: rt.chapa_enabled,
          ready: rt.chapa_ready,
          mode: rt.chapa_mode,
          public_key: rt.chapa_enabled ? (rt.public_key || null) : null,
        },
      },
      plans: plansRes.rows,
    };
  });

  app.get('/api/billing/history', async (req) => {
    const { rows } = await pool.query(
      `SELECT id, provider, bank, external_ref, plan_name, tx_ref, amount, currency, interval_unit, interval_count,
              status, payment_method, failure_reason, review_note, verified_at, reviewed_at, created_at
       FROM payments WHERE user_id = $1 ORDER BY created_at DESC LIMIT 20`,
      [req.user.id],
    );
    return rows;
  });

  // Verify.et bank / mobile money transfer verification (falls back cleanly to manual admin review on failure)
  const bankIds = VERIFY_ET_BANKS.map((b) => b.id) as [VerifyEtBank, ...VerifyEtBank[]];
  app.post('/api/billing/verify-et', async (req) => {
    const b = z.object({
      plan_id: z.string().uuid(),
      bank: z.enum(bankIds),
      reference: z.string().trim().min(4, 'Enter the transaction reference from your payment receipt.').max(250),
    }).parse(req.body);

    const rt = await loadBillingRuntime();
    if (!rt.verify_et_enabled) throw new HttpError(400, 'This payment method is currently unavailable.');
    if (!rt.verify_et_api_key) throw new HttpError(503, 'This payment method has not been set up yet. Please contact support.');
    const allowedBanks = activeVerifyEtOptions(rt.verify_et_accounts);
    if (!allowedBanks.some((opt) => opt.id === b.bank)) {
      throw new HttpError(400, 'The selected bank or wallet is not enabled for payments.');
    }

    const plan = (
      await pool.query(
        `SELECT id, name, price, currency, interval_unit, interval_count
         FROM subscription_plans WHERE id = $1 AND active`,
        [b.plan_id],
      )
    ).rows[0] as { id: string; name: string; price: number; currency: string; interval_unit: IntervalUnit; interval_count: number } | undefined;
    if (!plan) throw new HttpError(404, 'Selected subscription plan is not available.');

    const cleanRef = b.reference.trim();
    const dup = await pool.query(
      `SELECT id FROM payments WHERE status = 'paid' AND lower(bank) = lower($1) AND lower(external_ref) = lower($2) LIMIT 1`,
      [b.bank, cleanRef],
    );
    if (dup.rows[0]) throw new HttpError(409, 'This transaction reference has already been redeemed.');

    const tx_ref = `vet-${randomUUID()}`;
    const inserted = (
      await pool.query(
        `INSERT INTO payments (user_id, plan_id, plan_name, tx_ref, provider, bank, external_ref, amount, currency, interval_unit, interval_count, status)
         VALUES ($1, $2, $3, $4, 'verify_et', $5, $6, $7, $8, $9, $10, 'pending')
         RETURNING id, user_id, plan_name, tx_ref, chapa_ref, provider, bank, external_ref, amount, currency, interval_unit, interval_count, status`,
        [req.user.id, plan.id, plan.name, tx_ref, b.bank, cleanRef, plan.price, plan.currency, plan.interval_unit, plan.interval_count],
      )
    ).rows[0] as PaymentRecord;

    let res: VerifyEtResult | null = null;
    let internalReason = '';
    try {
      res = await submitVerifyEtVerification({
        apiKey: rt.verify_et_api_key,
        bank: b.bank,
        reference: cleanRef,
        cbeAccount: rt.verify_et_cbe_account || null,
        idempotencyKey: tx_ref,
      });
    } catch (e) {
      internalReason = (e as Error).message || 'Verification service error.';
      await pool.query(
        `UPDATE payments SET status = 'pending_review', failure_reason = $2 WHERE id = $1`,
        [inserted.id, internalReason],
      ).catch(() => undefined);
    }

    let paid = false;
    let pending = false;
    let status = 'pending_review';
    if (res) {
      const applied = await applyVerifyEtResult(inserted, res, 'pending_review');
      paid = applied.paid;
      status = applied.status;
      pending = status === 'pending';
    }

    const userRow = (
      await pool.query(
        `SELECT onboarded_at, trial_started_at, subscription_expires_at, subscription_plan_name
         FROM users WHERE id = $1`,
        [req.user.id],
      )
    ).rows[0];
    const policy: BillingPolicy = { trial_days: rt.trial_days, enforced: rt.enforced };

    return {
      tx_ref,
      verification_id: res?.verificationId ?? null,
      paid,
      pending,
      sent_for_review: status === 'pending_review',
      status,
      ...(status === 'pending_review'
        ? { message: 'We could not confirm this payment automatically, so your verification has been sent for manual review.' }
        : {}),
      subscription: evaluateSubscriptionAccess(userRow ?? req.user, policy),
    };
  });

  // Customer requests manual admin verification when Verify.et fails to auto-verify.
  app.post('/api/billing/payments/:txRef/manual-review', async (req) => {
    const { txRef } = z.object({ txRef: z.string().trim().min(6).max(120) }).parse(req.params);
    const b = z.object({ note: z.string().trim().max(300).optional() }).parse(req.body ?? {});

    const existing = (
      await pool.query(
        `SELECT id, user_id, status FROM payments WHERE tx_ref = $1`,
        [txRef],
      )
    ).rows[0] as { id: string; user_id: string; status: string } | undefined;

    if (!existing) throw new HttpError(404, 'Payment not found.');
    if (existing.user_id !== req.user.id) throw new HttpError(403, 'Not your payment.');
    if (existing.status === 'paid') throw new HttpError(400, 'This payment is already verified.');
    if (existing.status === 'rejected') throw new HttpError(400, 'This payment could not be approved. Please verify your transfer details or contact support.');

    await pool.query(
      `UPDATE payments
       SET status = 'pending_review',
           review_note = COALESCE($2, review_note)
       WHERE id = $1`,
      [existing.id, b.note || null],
    );
    return { ok: true, tx_ref: txRef, status: 'pending_review' };
  });

  // Chapa hosted checkout initialization
  app.post('/api/billing/checkout', async (req, reply) => {
    const b = z.object({
      plan_id: z.string().uuid(),
      email: z.string().trim().email().max(120),
      phone_number: z.string().trim().max(30).optional(),
    }).parse(req.body);

    const rt = await loadBillingRuntime();
    if (!rt.chapa_enabled) throw new HttpError(400, 'This payment method is currently unavailable.');
    if (!rt.secret_key || !rt.public_key) {
      throw new HttpError(503, 'This payment method has not been set up yet. Please contact support.');
    }

    const plan = (
      await pool.query(
        `SELECT id, name, price, currency, interval_unit, interval_count
         FROM subscription_plans WHERE id = $1 AND active`,
        [b.plan_id],
      )
    ).rows[0] as { id: string; name: string; price: number; currency: string; interval_unit: IntervalUnit; interval_count: number } | undefined;

    if (!plan) throw new HttpError(404, 'Selected subscription plan is not available.');

    const proto = String(req.headers['x-forwarded-proto'] ?? req.protocol ?? 'https').split(',')[0].trim();
    const host = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? 'localhost:3000').split(',')[0].trim();
    const origin = `${proto}://${host}`;
    const tx_ref = `ll-${randomUUID()}`;

    await pool.query(
      `INSERT INTO payments (user_id, plan_id, plan_name, tx_ref, provider, amount, currency, interval_unit, interval_count, status, customer_email)
       VALUES ($1, $2, $3, $4, 'chapa', $5, $6, $7, $8, 'pending', $9)`,
      [req.user.id, plan.id, plan.name, tx_ref, plan.price, plan.currency, plan.interval_unit, plan.interval_count, b.email],
    );

    try {
      const init = await chapaInitializeTransaction({
        secretKey: rt.secret_key,
        amount: Number(plan.price),
        currency: plan.currency,
        email: b.email,
        first_name: req.user.first_name || 'Member',
        phone_number: b.phone_number || undefined,
        tx_ref,
        callback_url: `${origin}/api/webhooks/chapa`,
        return_url: `${origin}/?tx_ref=${encodeURIComponent(tx_ref)}`,
        title: 'LiftLink',
        description: `${plan.name} subscription`,
      });
      await pool.query(`UPDATE payments SET checkout_url = $2 WHERE tx_ref = $1`, [tx_ref, init.checkout_url]);
      return reply.code(201).send({
        tx_ref,
        checkout_url: init.checkout_url,
        public_key: rt.public_key,
        mode: rt.chapa_mode,
      });
    } catch (e) {
      await pool.query(`UPDATE payments SET status = 'failed' WHERE tx_ref = $1`, [tx_ref]).catch(() => undefined);
      throw new HttpError(502, `Could not start Chapa checkout: ${(e as Error).message}`);
    }
  });

  app.get('/api/billing/verify/:txRef', async (req) => {
    const { txRef } = z.object({ txRef: z.string().trim().min(6).max(120) }).parse(req.params);
    const ownerCheck = (await pool.query(`SELECT user_id FROM payments WHERE tx_ref = $1`, [txRef])).rows[0];
    if (!ownerCheck) throw new HttpError(404, 'Payment not found');
    if (ownerCheck.user_id !== req.user.id) throw new HttpError(403, 'Not your payment');

    const rt = await loadBillingRuntime();
    const res = await verifyAndFulfillPayment(txRef, rt);
    const userRow = (
      await pool.query(
        `SELECT onboarded_at, trial_started_at, subscription_expires_at, subscription_plan_name
         FROM users WHERE id = $1`,
        [req.user.id],
      )
    ).rows[0];

    const policy: BillingPolicy = { trial_days: rt.trial_days, enforced: rt.enforced };
    return {
      ...res,
      subscription: evaluateSubscriptionAccess(userRow ?? req.user, policy),
    };
  });

  // Verify.et asynchronous webhook
  app.post('/api/webhooks/verify-et', async (req, reply) => {
    const rt = await loadBillingRuntime();
    const secret = rt.verify_et_webhook_secret || rt.verify_et_api_key;
    const rawBody = typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {});
    const tsHeader = String(req.headers['x-webhook-timestamp'] ?? '');
    const sigHeader = String(req.headers['x-webhook-signature'] ?? '');

    if (!verifyVerifyEtWebhookSignature(rawBody, tsHeader, sigHeader, secret)) {
      throw new HttpError(401, 'Invalid Verify.et webhook signature.');
    }

    const normalized = normalizeVerifyEtResponse(req.body, '');
    const match = normalized.verificationId
      ? (await pool.query(
          `SELECT id, user_id, plan_name, tx_ref, chapa_ref, provider, bank, external_ref, amount, currency, interval_unit, interval_count, status
           FROM payments WHERE chapa_ref = $1 LIMIT 1`,
          [normalized.verificationId],
        )).rows[0]
      : normalized.reference
        ? (await pool.query(
            `SELECT id, user_id, plan_name, tx_ref, chapa_ref, provider, bank, external_ref, amount, currency, interval_unit, interval_count, status
             FROM payments WHERE provider = 'verify_et' AND status = 'pending' AND lower(external_ref) = lower($1) LIMIT 1`,
            [normalized.reference],
          )).rows[0]
        : null;

    if (match && match.status !== 'paid') {
      await applyVerifyEtResult(match as PaymentRecord, normalized).catch(() => undefined);
    }
    return reply.code(200).send({ ok: true });
  });

  // Chapa asynchronous payment webhook (verified via HMAC-SHA256 signature + Chapa verify API).
  app.post('/api/webhooks/chapa', async (req, reply) => {
    const rt = await loadBillingRuntime();
    const webhookSecret = rt.webhook_secret || rt.secret_key;
    const rawBody = typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {});
    const sig = String(req.headers['chapa-signature'] ?? req.headers['x-chapa-signature'] ?? '');

    if (!verifyChapaWebhookSignature(rawBody, sig, webhookSecret)) {
      throw new HttpError(401, 'Invalid Chapa webhook signature.');
    }

    const payload = (typeof req.body === 'object' && req.body ? req.body : {}) as Record<string, unknown>;
    const nested = (payload.data && typeof payload.data === 'object' ? payload.data : null) as Record<string, unknown> | null;
    const txRef = typeof payload.tx_ref === 'string' ? payload.tx_ref : typeof nested?.tx_ref === 'string' ? nested.tx_ref : null;
    if (!txRef) return reply.code(200).send({ ok: true, ignored: true });

    try {
      await verifyAndFulfillPayment(txRef, rt);
    } catch {
      // Acknowledge receipt so transient verify lookups can be retried cleanly.
    }
    return reply.code(200).send({ ok: true });
  });
}
