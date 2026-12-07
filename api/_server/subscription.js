// Pure 2-week trial, paid subscription access, and billing expiry helpers.
const DAY_MS = 86_400_000;
function toDate(v) {
    if (!v)
        return null;
    const d = v instanceof Date ? v : new Date(v);
    return Number.isFinite(d.getTime()) ? d : null;
}
/**
 * Evaluates whether a user is on a paid subscription, within their free trial (default 14 days), or expired.
 * Users who have not completed onboarding yet are always allowed through onboarding first.
 */
export function evaluateSubscriptionAccess(user, policy = { trial_days: 14, enforced: true }, now = new Date()) {
    const trialDays = Math.max(0, Math.min(365, Math.round(policy.trial_days)));
    const enforced = policy.enforced;
    const nowMs = now.getTime();
    const paidUntil = toDate(user.subscription_expires_at);
    if (paidUntil && paidUntil.getTime() > nowMs) {
        const daysLeft = Math.max(1, Math.ceil((paidUntil.getTime() - nowMs) / DAY_MS));
        return {
            status: 'active',
            access_allowed: true,
            enforced,
            trial_days: trialDays,
            trial_ends_at: null,
            expires_at: paidUntil.toISOString(),
            days_left: daysLeft,
            plan_name: user.subscription_plan_name ?? 'Pro',
        };
    }
    const trialOrigin = toDate(user.trial_started_at) ?? toDate(user.created_at) ?? toDate(user.onboarded_at) ?? now;
    const trialEnd = new Date(trialOrigin.getTime() + trialDays * DAY_MS);
    const onboarded = Boolean(user.onboarded_at);
    if (trialEnd.getTime() > nowMs || !onboarded) {
        const remainingMs = Math.max(0, trialEnd.getTime() - nowMs);
        return {
            status: 'trialing',
            access_allowed: true,
            enforced,
            trial_days: trialDays,
            trial_ends_at: trialEnd.toISOString(),
            expires_at: null,
            days_left: Math.max(0, Math.ceil(remainingMs / DAY_MS)),
            plan_name: null,
        };
    }
    return {
        status: 'expired',
        access_allowed: !enforced,
        enforced,
        trial_days: trialDays,
        trial_ends_at: trialEnd.toISOString(),
        expires_at: paidUntil ? paidUntil.toISOString() : null,
        days_left: 0,
        plan_name: null,
    };
}
/** Extends an active or expired subscription cleanly using UTC calendar units (days, months, years). */
export function computeExtendedExpiry(currentExpiry, unit, count, now = new Date()) {
    const cur = toDate(currentExpiry);
    const base = cur && cur.getTime() > now.getTime() ? new Date(cur.getTime()) : new Date(now.getTime());
    const safeCount = Math.max(1, Math.round(count));
    if (unit === 'day') {
        base.setUTCDate(base.getUTCDate() + safeCount);
    }
    else if (unit === 'month') {
        base.setUTCMonth(base.getUTCMonth() + safeCount);
    }
    else {
        base.setUTCFullYear(base.getUTCFullYear() + safeCount);
    }
    return base;
}
/** Endpoints that remain accessible even when a user's trial has expired (so they can check status or subscribe). */
export function isSubscriptionBypassPath(url) {
    const path = url.split('?')[0];
    return (path === '/api/health'
        || path === '/api/me'
        || path === '/api/onboarding'
        || path.startsWith('/api/me/pin')
        || path.startsWith('/api/feedback')
        || path.startsWith('/api/billing')
        || path.startsWith('/api/webhooks/')
        || path === '/api/admin'
        || path.startsWith('/api/admin/'));
}
