import { fileURLToPath } from 'node:url';

export const NOTES = fileURLToPath(new URL(`../../node_modules/.cache/obelus-e2e/${process.env['E2E_PORT'] ?? 4850}`, import.meta.url));
