import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
export const PIN_RE = /^\d{4}$/;
/** Hashes a 4-digit PIN with a per-user random salt using scrypt. */
export function hashPin(pin) {
    if (!PIN_RE.test(pin))
        throw new Error('PIN must be 4 digits.');
    const salt = randomBytes(16).toString('hex');
    const key = scryptSync(pin, salt, 32).toString('hex');
    return `${salt}:${key}`;
}
/** Constant-time verification of a 4-digit PIN against a stored salt:hash string. */
export function verifyPin(pin, stored) {
    if (!PIN_RE.test(pin))
        return false;
    const parts = stored.split(':');
    if (parts.length !== 2)
        return false;
    const [salt, hex] = parts;
    if (!salt || !hex)
        return false;
    const expected = Buffer.from(hex, 'hex');
    if (expected.length !== 32)
        return false;
    const actual = scryptSync(pin, salt, 32);
    return timingSafeEqual(actual, expected);
}
