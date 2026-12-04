// Checks for the details people enter about themselves (gym and location). Pure, so it is easy to test.

export class ProfileError extends Error {}

/** Trims, collapses whitespace, strips control characters, and enforces a sensible length. */
function cleanText(label: string, value: unknown): string {
  if (typeof value !== 'string') throw new ProfileError(`${label} is required.`);
  const text = value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (text.length < 2) throw new ProfileError(`${label} must be at least 2 characters.`);
  if (text.length > 80) throw new ProfileError(`${label} must be 80 characters or fewer.`);
  if (!/[\p{L}\p{N}]/u.test(text)) throw new ProfileError(`${label} must contain letters or numbers.`);
  return text;
}

export const cleanGymName = (value: unknown) => cleanText('Gym name', value);
export const cleanLocation = (value: unknown) => cleanText('Location', value);

/** A trainer with active clients cannot switch back to a normal member, or those clients would be orphaned. */
export const canStopBeingTrainer = (activeClients: number) => activeClients === 0;
