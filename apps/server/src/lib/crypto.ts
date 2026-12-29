import { createCipheriv, createDecipheriv, createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { availableParallelism } from 'node:os';
import { say } from '@obelus/i18n';
import { AppError } from './errors.ts';
import { Turns } from './turns.ts';

/** scrypt with 32 MB of memory and three passes, one of the settings OWASP recommends. Built into Node. */
export const PASSWORD_COST = 15;
const R = 8;
const P = 3;
const KEY_LENGTH = 32;

/**
 * One check keeps a processor core busy for a fifth of a second, on the same few threads that read files from the disk. So
 * one thread and one core always stay free, and a crowd that signs in at once does not hold up everyone else.
 */
const THREADS = Number(process.env['UV_THREADPOOL_SIZE'] ?? 4);
const checks = new Turns(Math.max(1, Math.min(THREADS, availableParallelism()) - 1), 300);
const busy = () => new AppError(503, 'busy', say`Too many people are signing in right now. Try again in a minute.`);

function derive(password: string, salt: Buffer, logN: number, r: number, p: number): Promise<Buffer> {
  const work = () =>
    new Promise<Buffer>((resolve, reject) => {
      scrypt(password.normalize('NFKC'), salt, KEY_LENGTH, { N: 2 ** logN, r, p, maxmem: 256 * 2 ** logN * r }, (error, key) => (error ? reject(error) : resolve(key)));
    });
  return checks.take(work, busy);
}

export async function hashPassword(password: string, cost = PASSWORD_COST): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt, cost, R, P);
  return ['scrypt', cost, R, P, salt.toString('base64url'), key.toString('base64url')].join('$');
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, logN, r, p, salt, hash] = stored.split('$');
  if (scheme !== 'scrypt' || !logN || !r || !p || !salt || !hash) return false;
  const expected = Buffer.from(hash, 'base64url');
  const actual = await derive(password, Buffer.from(salt, 'base64url'), Number(logN), Number(r), Number(p));
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

/** Spends the same time as a real check, so that response times do not reveal which email addresses exist. */
let decoy: Promise<string> | null = null;
export async function pretendToVerify(password: string, cost = PASSWORD_COST): Promise<void> {
  decoy ??= hashPassword(randomBytes(16).toString('hex'), cost);
  await verifyPassword(password, await decoy);
}

/** AES-256-GCM for secrets that must be read back, such as two-factor keys. */
export function encrypt(plain: string, key: Buffer): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]);
}

export function decrypt(data: Buffer, key: Buffer): string {
  const decipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12));
  decipher.setAuthTag(data.subarray(12, 28));
  return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8');
}

// --- Time-based one-time passwords (RFC 6238) ------------------------------------------------------------------------

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const STEP_SECONDS = 30;

export function newTotpSecret(): string {
  let bits = '';
  for (const byte of randomBytes(20)) bits += byte.toString(2).padStart(8, '0');
  return (bits.match(/.{5}/g) ?? []).map((chunk) => BASE32[Number.parseInt(chunk, 2)]).join('');
}

function base32Decode(text: string): Buffer {
  let bits = '';
  for (const character of text.toUpperCase().replace(/[^A-Z2-7]/g, '')) bits += BASE32.indexOf(character).toString(2).padStart(5, '0');
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((byte) => Number.parseInt(byte, 2)));
}

export function totpCode(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = createHmac('sha1', base32Decode(secret)).update(counter).digest();
  const offset = (digest[digest.length - 1] as number) & 15;
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

export const totpStep = (now: Date): number => Math.floor(now.getTime() / 1000 / STEP_SECONDS);

/** Accepts the current code and its neighbours, but never one that was used before. Returns the matching step. */
export function checkTotp(secret: string, code: string, now: Date, lastStep: number | null): number | null {
  const digits = code.replace(/\s/g, '');
  if (!/^\d{6}$/.test(digits)) return null;
  const current = totpStep(now);
  for (const step of [current, current - 1, current + 1]) {
    if (lastStep !== null && step <= lastStep) continue;
    if (timingSafeEqual(Buffer.from(totpCode(secret, step)), Buffer.from(digits))) return step;
  }
  return null;
}

/** Ten codes for the day the phone is lost, such as "4F7K-9QXM". */
export function newRecoveryCodes(): string[] {
  const alphabet = '23456789ABCDEFGHJKMNPQRSTVWXYZ';
  return Array.from({ length: 10 }, () => {
    const letters = Array.from({ length: 8 }, () => {
      let byte: number;
      do byte = randomBytes(1)[0] as number;
      while (byte >= 240);
      return alphabet[byte % alphabet.length];
    });
    return `${letters.slice(0, 4).join('')}-${letters.slice(4).join('')}`;
  });
}

export const normaliseRecoveryCode = (code: string): string => code.toUpperCase().replace(/[^A-Z0-9]/g, '');
