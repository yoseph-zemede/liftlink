export const MAX_IMAGE_BYTES = 1_200_000;
export const MAX_THUMB_BYTES = 150_000;
export const MAX_PHOTOS_PER_USER = 150;
/**
 * Validates an uploaded image sent as base64 and returns its bytes. The client always re-encodes to JPEG,
 * so anything else (including renamed files of another type) is refused.
 */
export function decodeJpeg(base64, maxBytes) {
    if (base64.length > Math.ceil(maxBytes * 1.4))
        throw new Error('Image is too large');
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64))
        throw new Error('Image data is not valid');
    const bytes = Buffer.from(base64, 'base64');
    if (bytes.length < 4)
        throw new Error('Image data is not valid');
    if (bytes.length > maxBytes)
        throw new Error('Image is too large');
    if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff)
        throw new Error('Image must be a JPEG');
    return bytes;
}
