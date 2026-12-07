import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

export const ADMIN_ROLES = ['owner', 'sysadmin', 'support', 'developer'] as const;
export type AdminRole = (typeof ADMIN_ROLES)[number];

export type AdminPermission =
  | 'view_overview'
  | 'view_users'
  | 'support_actions'
  | 'suspend_users'
  | 'moderate_content'
  | 'manage_exercises'
  | 'view_telemetry'
  | 'view_billing'
  | 'manage_billing'
  | 'manage_team'
  | 'view_audit';

export const ROLE_META: Record<AdminRole, { label: string; summary: string; permissions: AdminPermission[] }> = {
  owner: {
    label: 'Owner',
    summary: 'Full platform ownership, pricing & Chapa billing, KPIs, and team governance',
    permissions: [
      'view_overview', 'view_users', 'support_actions', 'suspend_users',
      'moderate_content', 'manage_exercises', 'view_telemetry', 'view_billing', 'manage_billing', 'manage_team', 'view_audit',
    ],
  },
  sysadmin: {
    label: 'System Admin',
    summary: 'User accounts, moderation, catalog & subscription plan management',
    permissions: [
      'view_overview', 'view_users', 'support_actions', 'suspend_users',
      'moderate_content', 'manage_exercises', 'view_telemetry', 'view_billing', 'manage_billing', 'manage_team', 'view_audit',
    ],
  },
  support: {
    label: 'Customer Support',
    summary: 'User lookup, PIN lock recovery, billing lookup, support notes & moderation',
    permissions: [
      'view_overview', 'view_users', 'support_actions', 'moderate_content', 'view_billing', 'view_audit',
    ],
  },
  developer: {
    label: 'Developer',
    summary: 'System health, database diagnostics, API telemetry, exercise schema & logs',
    permissions: [
      'view_overview', 'view_users', 'manage_exercises', 'view_telemetry', 'view_audit',
    ],
  },
};

export function hasPermission(role: AdminRole, perm: AdminPermission): boolean {
  return ROLE_META[role]?.permissions.includes(perm) ?? false;
}

const PASSWORD_KEY_LEN = 64;

/** Salted scrypt hash for portal staff passwords. */
export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, PASSWORD_KEY_LEN).toString('hex');
  return `scrypt:${salt}:${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hex] = parts;
  if (!salt || !hex || hex.length !== PASSWORD_KEY_LEN * 2) return false;
  try {
    const derived = scryptSync(password, salt, PASSWORD_KEY_LEN);
    const expected = Buffer.from(hex, 'hex');
    if (derived.length !== expected.length) return false;
    return timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export interface AdminTokenPayload {
  sub: string;
  email: string;
  role: AdminRole;
  exp: number;
}

export function deriveSigningSecret(configuredSecret: string, botToken: string, databaseUrl: string): Buffer {
  if (configuredSecret) return createHash('sha256').update(configuredSecret).digest();
  return createHash('sha256').update(`liftlink-admin:${botToken}:${databaseUrl}`).digest();
}

export function signAdminToken(
  payload: Omit<AdminTokenPayload, 'exp'>,
  secret: Buffer,
  ttlSeconds = 12 * 3600,
): string {
  const full: AdminTokenPayload = { ...payload, exp: Math.floor(Date.now() / 1000) + ttlSeconds };
  const body = Buffer.from(JSON.stringify(full)).toString('base64url');
  const sig = createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${sig}`;
}

export function verifyAdminToken(token: string, secret: Buffer, nowSec = Math.floor(Date.now() / 1000)): AdminTokenPayload | null {
  const dot = token.indexOf('.');
  if (dot <= 0) return null;
  const body = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (!body || !sig) return null;
  const expected = createHmac('sha256', secret).update(body).digest();
  let provided: Buffer;
  try {
    provided = Buffer.from(sig, 'base64url');
  } catch {
    return null;
  }
  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Partial<AdminTokenPayload>;
    if (!parsed.sub || !parsed.email || !parsed.role || !ADMIN_ROLES.includes(parsed.role)) return null;
    if (typeof parsed.exp !== 'number' || parsed.exp <= nowSec) return null;
    return parsed as AdminTokenPayload;
  } catch {
    return null;
  }
}

/** Constant-time verification of the setup key (ADMIN_KEY if configured, otherwise BOT_TOKEN). */
export function verifySetupSecret(candidate: string, expected: string): boolean {
  if (!candidate || !expected) return false;
  const a = createHash('sha256').update(candidate).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

// ---------- lightweight developer request telemetry ring buffer ----------

export interface TelemetryEntry {
  at: string;
  method: string;
  path: string;
  status: number;
  ms: number;
}

const MAX_TELEMETRY = 120;
const entries: TelemetryEntry[] = [];
let totalRequests = 0;
let clientErrors = 0;
let serverErrors = 0;
let latencySum = 0;

export function recordTelemetry(method: string, url: string, status: number, ms: number): void {
  totalRequests++;
  if (status >= 500) serverErrors++;
  else if (status >= 400) clientErrors++;
  latencySum += ms;
  const cleanPath = url.split('?')[0];
  entries.unshift({ at: new Date().toISOString(), method, path: cleanPath, status, ms: Math.round(ms * 10) / 10 });
  if (entries.length > MAX_TELEMETRY) entries.length = MAX_TELEMETRY;
}

export function telemetrySnapshot() {
  return {
    summary: {
      total_requests: totalRequests,
      errors_4xx: clientErrors,
      errors_5xx: serverErrors,
      avg_ms: totalRequests ? Math.round((latencySum / totalRequests) * 10) / 10 : 0,
    },
    recent: entries.slice(0, 60),
  };
}
