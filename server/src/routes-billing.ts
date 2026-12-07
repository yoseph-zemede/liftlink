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

export interface BillingRuntime {
  trial_days: number;
  enforced: boolean;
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
      `SELECT trial_days, enforced, chapa_mode, chapa_public_key, chapa_secret_enc,
              chapa_encryption_enc, chapa_webhook_secret_enc
       FROM billing_settings WHERE id = 1`,
    )
    .catch(() => ({ rows: [] as Record<string, unknown>[] }));

  const row = res.rows[0] as Record<string, unknown> | undefined;
  const trial_days = typeof row?.trial_days === 'number' ? row.trial_days : config.trialDays;
  const enforced = typeof row?.enforced === 'boolean' ? row.enforced : true;
  const chapa_mode = row?.chapa_mode === 'live' ? 'live' : 'test';
  const public_key = (typeof row?.chapa_public_key === 'string' && row.chapa_public_key.trim()) || config.chapaPublicKey;
  const secret_key = decryptSecret(row?.chapa_secret_enc as string | undefined, secretSeed) || config.chapaSecretKey;
  const encryption_key = decryptSecret(row?.chapa_encryption_enc as string | undefined, secretSeed) || config.chapaEncryptionKey;
  const webhook_secret = decryptSecret(row?.chapa_webhook_secret_enc as string | undefined, secretSeed) || config.chapaWebhookSecret;

  return {
    trial_days,
    enforced,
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
  amount: number;
  currency: string;
  interval_unit: IntervalUnit;
  interval_count: number;
  status: 'pending' | 'paid' | 'failed';
}

export async function verifyAndFulfillPayment(txRef: string, runtime?: BillingRuntime): Promise<{ paid: boolean; status: string }> {
  const rt = runtime ?? (await loadBillingRuntime());
  if (!rt.secret_key) throw new HttpError(503, 'Chapa secret key is not configured yet.');

  const existing = (
    await pool.query(
      `SELECT id, user_id, plan_name, tx_ref, amount, currency, interval_unit, interval_count, status
       FROM payments WHERE tx_ref = $1`,
      [txRef],
    )
  ).rows[0] as PaymentRecord | undefined;

  if (!existing) throw new HttpError(404, 'Payment transaction not found.');
  if (existing.status === 'paid') return { paid: true, status: 'paid' };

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
       SET status = 'paid', chapa_ref = $2, payment_method = $3, verified_at = now()
       WHERE id = $1`,
      [locked.id, verified.chapa_ref, verified.method],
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
      chapa_ready: rt.chapa_ready,
      chapa_mode: rt.chapa_mode,
      public_key: rt.public_key || null,
      plans: plansRes.rows,
    };
  });

  app.get('/api/billing/history', async (req) => {
    const { rows } = await pool.query(
      `SELECT id, plan_name, tx_ref, amount, currency, interval_unit, interval_count, status, payment_method, verified_at, created_at
       FROM payments WHERE user_id = $1 ORDER BY created_at DESC LIMIT 20`,
      [req.user.id],
    );
    return rows;
  });

  app.post('/api/billing/checkout', async (req, reply) => {
    const b = z.object({
      plan_id: z.string().uuid(),
      email: z.string().trim().email().max(120),
      phone_number: z.string().trim().max(30).optional(),
    }).parse(req.body);

    const rt = await loadBillingRuntime();
    if (!rt.secret_key || !rt.public_key) {
      throw new HttpError(503, 'Chapa payment gateway is not configured yet. Contact support.');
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
      `INSERT INTO payments (user_id, plan_id, plan_name, tx_ref, amount, currency, interval_unit, interval_count, status, customer_email)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'pending', $9)`,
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
