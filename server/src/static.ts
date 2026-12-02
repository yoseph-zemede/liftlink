import { extname, resolve, sep } from 'node:path';

/**
 * Maps a URL path to a file inside `root`, or null if it would escape it
 * (path traversal, encoded `..`, NUL bytes, malformed escapes).
 */
export function safeJoin(root: string, urlPath: string): string | null {
  let decoded: string;
  try { decoded = decodeURIComponent(urlPath); } catch { return null; }
  if (decoded.includes('\0')) return null;
  const base = resolve(root);
  const full = resolve(base, '.' + decoded.replaceAll('\\', '/'));
  return full === base || full.startsWith(base + sep) ? full : null;
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.map': 'application/json',
};
export const mimeFor = (file: string) => MIME[extname(file).toLowerCase()] ?? 'application/octet-stream';

/** The database name from a postgres:// URL, only if it is safe to put in CREATE DATABASE. */
export function dbNameFromUrl(url: string): string | null {
  try {
    const name = decodeURIComponent(new URL(url).pathname.slice(1));
    return /^[A-Za-z0-9_]{1,63}$/.test(name) ? name : null;
  } catch { return null; }
}
