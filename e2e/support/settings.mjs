import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Shared by the server that is tested and by the tests. */
const port = Number(process.env.E2E_PORT ?? 4850);
export const APP = `http://localhost:${port}`;
export const STRIPE = `http://localhost:${port + 1}`;
export const DATA_DIR = join(tmpdir(), `obelus-e2e-${port}`);
export const WEBHOOK_SECRET = 'whsec_only_for_tests';
export const PRICES = Object.fromEntries(['SHOP', 'BUSINESS', 'PRACTICE'].flatMap((plan) => ['MONTH', 'YEAR'].map((interval) => [`STRIPE_PRICE_${plan}_${interval}`, `price_${plan}_${interval}`.toLowerCase()])));
