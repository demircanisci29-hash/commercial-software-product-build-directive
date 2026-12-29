import { createHash, randomBytes } from 'node:crypto';

const ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz';

/** A readable random id such as "inv_7k2m9x4q0s8c1v5b" with 80 random bits. */
export function newId(prefix: string): string {
  let id = '';
  for (const byte of randomBytes(16)) id += ALPHABET[byte & 31];
  return `${prefix}_${id}`;
}

/** A secret for links, sessions and API access. */
export function newToken(prefix = ''): string {
  return prefix + randomBytes(32).toString('base64url');
}

/** Tokens are stored as hashes, so a leaked database does not let anyone in. */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
