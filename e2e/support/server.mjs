/** Starts the built server with an empty database, exactly as in production, and a stand-in for Stripe. */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { APP, DATA_DIR, PRICES, STRIPE, WEBHOOK_SECRET } from './settings.mjs';
import { startStripe } from './stripe.mjs';

const main = fileURLToPath(new URL('../../apps/server/dist/main.js', import.meta.url));
if (!existsSync(main)) {
  console.error('There is no build yet. Run: npm run build');
  process.exit(1);
}
rmSync(DATA_DIR, { recursive: true, force: true });
startStripe();
const server = spawn(process.execPath, [main], {
  stdio: 'inherit',
  env: {
    ...process.env,
    NODE_ENV: 'production',
    PORT: new URL(APP).port,
    PUBLIC_URL: APP,
    DATA_DIR,
    LOG_LEVEL: 'error',
    SECRET_KEY: randomBytes(32).toString('base64'),
    // Every test pretends to come from another address, so the limits per address do not add up.
    TRUST_PROXY: 'true',
    SUPPORT_EMAIL: 'help@obelus.example',
    OPERATOR_NAME: 'Example Operator Ltd',
    OPERATOR_ADDRESS: '1 Example Street | 1000 Example City',
    STRIPE_SECRET_KEY: 'sk_test_only_for_tests',
    STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
    STRIPE_API_BASE: STRIPE,
    ...PRICES,
  },
});
server.on('exit', (code) => process.exit(code ?? 0));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.kill(signal));
