// Coach profiles, ratings and invitation rules. Pure functions: no database, easy to test.

export const SPECIALIZATIONS = ['strength', 'muscle_gain', 'weight_loss', 'toning', 'endurance', 'mobility', 'sports_performance', 'nutrition', 'rehab', 'seniors', 'prenatal'] as const;
export type Specialization = (typeof SPECIALIZATIONS)[number];
export const SPECIALIZATION_LABELS: Record<Specialization, string> = {
  strength: 'Strength', muscle_gain: 'Muscle gain', weight_loss: 'Weight loss', toning: 'Toning', endurance: 'Endurance',
  mobility: 'Mobility', sports_performance: 'Sports performance', nutrition: 'Nutrition guidance', rehab: 'Rehab and recovery',
  seniors: 'Training for seniors', prenatal: 'Prenatal and postnatal',
};
export const FORMATS = ['in_person', 'online'] as const;

export class CoachError extends Error {}

export interface Qualification { title: string; issuer: string | null; year: number | null }
export interface CoachProfile {
  full_name: string | null;
  gym_name: string | null;
  location: string | null;
  bio: string | null;
  specializations: Specialization[];
  expertise: string[];
  qualifications: Qualification[];
  years_experience: number | null;
  approach: string | null;
  languages: string[];
  formats: (typeof FORMATS)[number][];
  availability: string | null;
}

const blank = (v: unknown) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
const clean = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ').replace(/[ \t]+/g, ' ').trim();

function text(label: string, v: unknown, min: number, max: number): string | null {
  if (blank(v)) return null;
  if (typeof v !== 'string') throw new CoachError(`${label} is not valid.`);
  const t = clean(v);
  if (t.length < min) throw new CoachError(`${label} must be at least ${min} characters.`);
  if (t.length > max) throw new CoachError(`${label} must be ${max} characters or fewer.`);
  return t;
}

/** A list of short free-text tags: trimmed, de-duplicated ignoring case, bounded. */
function tags(label: string, v: unknown, maxItems: number, maxLen: number): string[] {
  if (blank(v)) return [];
  if (!Array.isArray(v)) throw new CoachError(`${label} is not valid.`);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of v) {
    if (typeof raw !== 'string') throw new CoachError(`${label} is not valid.`);
    const t = clean(raw);
    if (!t) continue;
    if (t.length > maxLen) throw new CoachError(`Each item in ${label.toLowerCase()} must be ${maxLen} characters or fewer.`);
    if (!seen.has(t.toLowerCase())) { seen.add(t.toLowerCase()); out.push(t); }
  }
  if (out.length > maxItems) throw new CoachError(`${label} can have at most ${maxItems} items.`);
  return out;
}

export function cleanCoachProfile(input: unknown, now = new Date()): CoachProfile {
  const o = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;

  const rawSpec = Array.isArray(o.specializations) ? [...new Set(o.specializations)] : [];
  const specializations = rawSpec.filter((s): s is Specialization => SPECIALIZATIONS.includes(s as Specialization));
  if (specializations.length !== rawSpec.length) throw new CoachError('One of the specializations is not valid.');
  if (specializations.length > 8) throw new CoachError('Choose up to 8 specializations.');

  const qualifications: Qualification[] = [];
  if (!blank(o.qualifications)) {
    if (!Array.isArray(o.qualifications)) throw new CoachError('Qualifications are not valid.');
    for (const q of o.qualifications) {
      const r = (q && typeof q === 'object' ? q : {}) as Record<string, unknown>;
      if (blank(r.title) && blank(r.issuer) && blank(r.year)) continue; // an untouched empty row
      const title = text('Qualification title', r.title, 2, 80);
      if (!title) throw new CoachError('Each qualification needs a title.');
      let year: number | null = null;
      if (!blank(r.year)) {
        year = Number(r.year);
        if (!Number.isInteger(year) || year < 1950 || year > now.getUTCFullYear()) throw new CoachError(`The year for "${title}" is not valid.`);
      }
      qualifications.push({ title, issuer: text('Issuer', r.issuer, 2, 80), year });
    }
    if (qualifications.length > 10) throw new CoachError('You can list up to 10 qualifications.');
  }

  let years: number | null = null;
  if (!blank(o.years_experience)) {
    years = Number(o.years_experience);
    if (!Number.isInteger(years) || years < 0 || years > 60) throw new CoachError('Years of experience must be between 0 and 60.');
  }

  const rawFormats = Array.isArray(o.formats) ? [...new Set(o.formats)] : [];
  const formats = rawFormats.filter((f): f is (typeof FORMATS)[number] => FORMATS.includes(f as (typeof FORMATS)[number]));
  if (formats.length !== rawFormats.length) throw new CoachError('One of the training formats is not valid.');

  return {
    full_name: text('Full name', o.full_name, 2, 80),
    gym_name: text('Gym name', o.gym_name, 2, 80),
    location: text('Location', o.location, 2, 80),
    bio: text('Biography', o.bio, 10, 1000),
    specializations,
    expertise: tags('Areas of expertise', o.expertise, 10, 40),
    qualifications,
    years_experience: years,
    approach: text('Training approach', o.approach, 10, 1000),
    languages: tags('Languages', o.languages, 8, 30),
    formats,
    availability: text('Availability', o.availability, 2, 200),
  };
}

/** How complete a coach profile looks, and what is still missing, to nudge people toward a useful profile. */
export function profileCompleteness(p: CoachProfile, hasPhoto: boolean): { percent: number; missing: string[] } {
  const checks: [string, boolean][] = [
    ['a profile picture', hasPhoto], ['your full name', !!p.full_name], ['a short biography', !!p.bio],
    ['your specializations', p.specializations.length > 0], ['your qualifications', p.qualifications.length > 0],
    ['your years of experience', p.years_experience != null], ['your training approach', !!p.approach],
  ];
  const missing = checks.filter(([, ok]) => !ok).map(([label]) => label);
  return { percent: Math.round(((checks.length - missing.length) / checks.length) * 100), missing };
}

export interface RatingSummary { count: number; average: number | null; distribution: [number, number, number, number, number] }

/** Average to one decimal and a count per star (index 0 is one star). */
export function summarizeRatings(ratings: number[]): RatingSummary {
  const distribution: RatingSummary['distribution'] = [0, 0, 0, 0, 0];
  let sum = 0;
  let count = 0;
  for (const r of ratings) {
    if (!Number.isInteger(r) || r < 1 || r > 5) continue;
    distribution[r - 1]++;
    sum += r;
    count++;
  }
  return { count, average: count ? Math.round((sum / count) * 10) / 10 : null, distribution };
}

export function cleanReview(input: unknown): { rating: number; body: string | null; anonymous: boolean } {
  const o = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const rating = Number(o.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new CoachError('Choose a rating from 1 to 5 stars.');
  return { rating, body: text('Review', o.body, 2, 1000), anonymous: o.anonymous === true };
}

export const DAY_MS = 86_400_000;

/**
 * Only real clients can review: there must be (or have been) an accepted coaching link, and enough time
 * together that the review means something. `minDays` is configurable so testing does not need a week.
 */
export function reviewEligibility(link: { status: string; accepted_at: Date | string | null } | null, now: Date, minDays: number): { allowed: boolean; reason?: string } {
  if (!link || !link.accepted_at || (link.status !== 'active' && link.status !== 'ended')) {
    return { allowed: false, reason: 'Only clients who have trained with this coach can leave a review.' };
  }
  const days = (now.getTime() - new Date(link.accepted_at).getTime()) / DAY_MS;
  if (days < minDays) {
    const left = Math.ceil(minDays - days);
    return { allowed: false, reason: `You can review this coach after ${minDays} days together. ${left} ${left === 1 ? 'day' : 'days'} to go.` };
  }
  return { allowed: true };
}

export const MAX_PENDING_INVITES = 50;
export const MAX_PENDING_REQUESTS = 20;
export const REINVITE_AFTER_DECLINE_DAYS = 14;

export interface LinkDecision {
  action: 'create' | 'refresh' | 'accept_existing' | 'blocked';
  reason?: string;
}

function linkRequestDecision(
  existing: { status: string; responded_at: Date | string | null } | null,
  pendingCount: number,
  now: Date,
  opts: {
    selfPendingStatus: 'invited' | 'requested';
    reversePendingStatus: 'requested' | 'invited';
    maxPending: number;
    alreadyActiveMsg: string;
    alreadyPendingMsg: string;
    tooManyPendingMsg: string;
    recentDeclineMsg: string;
  },
): LinkDecision {
  if (existing?.status === 'active') return { action: 'blocked', reason: opts.alreadyActiveMsg };
  if (existing?.status === opts.selfPendingStatus) return { action: 'blocked', reason: opts.alreadyPendingMsg };
  if (existing?.status === opts.reversePendingStatus) return { action: 'accept_existing' };
  if (pendingCount >= opts.maxPending) return { action: 'blocked', reason: opts.tooManyPendingMsg };
  if (existing?.status === 'declined' && existing.responded_at) {
    const days = (now.getTime() - new Date(existing.responded_at).getTime()) / DAY_MS;
    if (days < REINVITE_AFTER_DECLINE_DAYS) return { action: 'blocked', reason: opts.recentDeclineMsg };
  }
  return { action: existing ? 'refresh' : 'create' };
}

/** Whether a trainer may send (or resend) an invitation to a registered customer. */
export function inviteDecision(
  existing: { status: string; responded_at: Date | string | null } | null,
  pendingSent: number,
  now: Date,
): LinkDecision {
  return linkRequestDecision(existing, pendingSent, now, {
    selfPendingStatus: 'invited',
    reversePendingStatus: 'requested',
    maxPending: MAX_PENDING_INVITES,
    alreadyActiveMsg: 'This person is already your client.',
    alreadyPendingMsg: 'You have already invited this person. Wait for their answer or cancel the invitation.',
    tooManyPendingMsg: `You have ${MAX_PENDING_INVITES} invitations waiting for an answer. Cancel some before sending more.`,
    recentDeclineMsg: `This person declined recently. You can invite them again after ${REINVITE_AFTER_DECLINE_DAYS} days.`,
  });
}

/** Whether a trainee (including a trainer seeking their own coach) may request a trainer. */
export function requestDecision(
  existing: { status: string; responded_at: Date | string | null } | null,
  pendingSent: number,
  now: Date,
): LinkDecision {
  return linkRequestDecision(existing, pendingSent, now, {
    selfPendingStatus: 'requested',
    reversePendingStatus: 'invited',
    maxPending: MAX_PENDING_REQUESTS,
    alreadyActiveMsg: 'You are already training with this coach.',
    alreadyPendingMsg: 'You already sent a request to this coach. Wait for their reply or cancel it.',
    tooManyPendingMsg: `You have ${MAX_PENDING_REQUESTS} coaching requests waiting for an answer. Cancel one before sending another.`,
    recentDeclineMsg: `This coach declined recently. You can send a new request after ${REINVITE_AFTER_DECLINE_DAYS} days.`,
  });
}
