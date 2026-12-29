import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import { PROJECT_DIR } from './paths.ts';

const flag = z
  .enum(['true', 'false', '1', '0'])
  .transform((v) => v === 'true' || v === '1')
  .optional();
const blank = (value: unknown) => (value === '' ? undefined : value);
const optional = z.preprocess(blank, z.string().optional());

const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  HOST: z.string().default('127.0.0.1'),
  PORT: z.coerce.number().int().min(0).max(65535).default(4600),
  PUBLIC_URL: z.preprocess(blank, z.url().optional()),
  DATA_DIR: z.preprocess(blank, z.string().optional()),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  SECRET_KEY: optional,
  TRUST_PROXY: flag,
  SIGNUPS_OPEN: flag,
  SMTP_URL: optional,
  MAIL_FROM: optional,
  SUPPORT_EMAIL: optional,
  OPERATOR_NAME: optional,
  OPERATOR_ADDRESS: optional,
  OPERATOR_DETAILS: optional,
  STRIPE_SECRET_KEY: optional,
  STRIPE_WEBHOOK_SECRET: optional,
  STRIPE_API_BASE: z.preprocess(blank, z.url().optional()),
  STRIPE_TAX: flag,
  STRIPE_PORTAL_CONFIGURATION: optional,
  STRIPE_PRICE_SHOP_MONTH: optional,
  STRIPE_PRICE_SHOP_YEAR: optional,
  STRIPE_PRICE_BUSINESS_MONTH: optional,
  STRIPE_PRICE_BUSINESS_YEAR: optional,
  STRIPE_PRICE_PRACTICE_MONTH: optional,
  STRIPE_PRICE_PRACTICE_YEAR: optional,
});

export interface StripeConfig {
  secretKey: string;
  webhookSecret: string;
  apiBase: string | null;
  /** Let Stripe Tax work out VAT. Needs to be set up in the Stripe dashboard first. */
  automaticTax: boolean;
  /** The customer page made by the stripe-setup command. Without it, the default page of the Stripe account is used. */
  portal: string | null;
  prices: Record<string, string>;
}

/** The company behind an installation. The law in most countries wants it on the website. */
export interface Operator {
  name: string;
  address: string;
  /** Register number, VAT number, managing directors: whatever the law asks for. */
  details: string | null;
}

export interface Config {
  env: 'development' | 'production' | 'test';
  host: string;
  port: number;
  /** Address people use to reach the app, without a trailing slash. */
  publicUrl: string;
  dataDir: string;
  webDir: string;
  /** The folder watcher as a single file, for people to download. */
  courierFile: string;
  logLevel: string;
  /** 32 bytes used to encrypt secrets at rest. */
  secretKey: Buffer;
  trustProxy: boolean;
  signupsOpen: boolean;
  smtpUrl: string | null;
  mailFrom: string;
  supportEmail: string | null;
  operator: Operator | null;
  stripe: StripeConfig | null;
}

export class ConfigError extends Error {}

/** Reads settings from the .env file in the project folder. Real environment variables win. */
export function loadEnvFile(path = join(PROJECT_DIR, '.env')): void {
  if (existsSync(path)) process.loadEnvFile(path);
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new ConfigError(`The configuration is not valid:\n${problems}`);
  }
  const v = parsed.data;
  const dataDir = resolve(v.DATA_DIR ?? join(PROJECT_DIR, 'data'));
  mkdirSync(join(dataDir, 'files'), { recursive: true });
  const publicUrl = (v.PUBLIC_URL ?? `http://localhost:${v.PORT}`).replace(/\/+$/, '');
  if (v.NODE_ENV === 'production' && !publicUrl.startsWith('https://') && !/^http:\/\/(localhost|127\.0\.0\.1)(:|$)/.test(publicUrl)) {
    throw new ConfigError('PUBLIC_URL must start with https:// in production, because sign-in cookies are only sent over HTTPS.');
  }

  return {
    env: v.NODE_ENV,
    host: v.HOST,
    port: v.PORT,
    publicUrl,
    dataDir,
    webDir: join(PROJECT_DIR, 'apps/web/dist'),
    courierFile: join(PROJECT_DIR, 'apps/courier/dist/obelus-courier.mjs'),
    logLevel: v.LOG_LEVEL,
    secretKey: readSecretKey(v.SECRET_KEY, v.NODE_ENV, dataDir),
    trustProxy: v.TRUST_PROXY ?? false,
    signupsOpen: v.SIGNUPS_OPEN ?? true,
    smtpUrl: v.SMTP_URL ?? null,
    mailFrom: v.MAIL_FROM ?? 'Obelus <no-reply@localhost>',
    supportEmail: v.SUPPORT_EMAIL ?? null,
    operator: v.OPERATOR_NAME && v.OPERATOR_ADDRESS ? { name: v.OPERATOR_NAME, address: v.OPERATOR_ADDRESS, details: v.OPERATOR_DETAILS ?? null } : null,
    stripe: readStripe(v),
  };
}

function readSecretKey(value: string | undefined, env: string, dataDir: string): Buffer {
  if (value) {
    const key = Buffer.from(value, 'base64');
    if (key.length !== 32) throw new ConfigError('SECRET_KEY must be 32 bytes in base64. Create one with: npm run secret');
    return key;
  }
  if (env === 'production') throw new ConfigError('SECRET_KEY is required in production. Create one with: npm run secret');
  // During development a key is created once and kept next to the database.
  const path = join(dataDir, 'dev-secret.key');
  if (!existsSync(path)) writeFileSync(path, randomBytes(32).toString('base64'), { mode: 0o600 });
  return Buffer.from(readFileSync(path, 'utf8'), 'base64');
}

function readStripe(v: z.infer<typeof schema>): StripeConfig | null {
  if (!v.STRIPE_SECRET_KEY) return null;
  if (!v.STRIPE_WEBHOOK_SECRET) throw new ConfigError('STRIPE_WEBHOOK_SECRET is required when STRIPE_SECRET_KEY is set.');
  const prices = {
    shop_month: v.STRIPE_PRICE_SHOP_MONTH,
    shop_year: v.STRIPE_PRICE_SHOP_YEAR,
    business_month: v.STRIPE_PRICE_BUSINESS_MONTH,
    business_year: v.STRIPE_PRICE_BUSINESS_YEAR,
    practice_month: v.STRIPE_PRICE_PRACTICE_MONTH,
    practice_year: v.STRIPE_PRICE_PRACTICE_YEAR,
  };
  const missing = Object.entries(prices).filter(([, price]) => !price).map(([name]) => `STRIPE_PRICE_${name.toUpperCase()}`);
  if (missing.length > 0) throw new ConfigError(`Stripe is switched on but these prices are missing: ${missing.join(', ')}`);
  return { secretKey: v.STRIPE_SECRET_KEY, webhookSecret: v.STRIPE_WEBHOOK_SECRET, apiBase: v.STRIPE_API_BASE ?? null, automaticTax: v.STRIPE_TAX ?? false, portal: v.STRIPE_PORTAL_CONFIGURATION ?? null, prices: prices as Record<string, string> };
}
