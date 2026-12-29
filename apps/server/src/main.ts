import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { setUpStripe } from './billing/setup.ts';
import { ConfigError, loadConfig, loadEnvFile } from './config.ts';
import { backUp, restore } from './db/backup.ts';
import { openDatabase } from './db/connection.ts';
import { migrate } from './db/migrate.ts';
import { serve } from './serve.ts';

const HELP = `Obelus server

  serve                          Start the server. This is what happens without a command.
  migrate                        Bring the database up to date without starting the server
  backup <folder> [--keep 14]    Copy the database and all files into a new folder in <folder>
  restore <backup folder>        Go back to a backup. The current data is moved aside, not deleted
  secret                         Print a new SECRET_KEY
  stripe-setup [--live]          Create products, prices and pages in the Stripe account of STRIPE_SECRET_KEY`;

async function main(): Promise<void> {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: { keep: { type: 'string', default: '14' }, live: { type: 'boolean', default: false }, help: { type: 'boolean', short: 'h' } } });
  const [command = 'serve', folder] = positionals;
  if (values.help) return void console.log(HELP);
  loadEnvFile();
  switch (command) {
    case 'serve':
      return serve();

    case 'migrate': {
      const db = openDatabase(loadConfig().dataDir);
      const applied = migrate(db);
      db.close();
      return void console.log(applied.length === 0 ? 'The database is up to date.' : `Applied: ${applied.map((m) => m.name).join(', ')}`);
    }

    case 'backup': {
      const keep = Number(values.keep);
      if (!folder) throw new ConfigError('Say where the backup should go, for example: backup /srv/backups');
      if (!Number.isInteger(keep) || keep < 1) throw new ConfigError('--keep must be a whole number of at least 1.');
      const { dataDir } = loadConfig();
      if (!existsSync(join(dataDir, 'obelus.db'))) throw new ConfigError(`There is no database in ${dataDir}. Check DATA_DIR.`);
      const db = openDatabase(dataDir);
      try {
        const done = await backUp(db, dataDir, resolve(folder), keep);
        console.log(`Saved the database and ${done.files} files in ${done.folder}.${done.removed.length > 0 ? ` Removed ${done.removed.length} older backup${done.removed.length > 1 ? 's' : ''}.` : ''}`);
      } finally {
        db.close();
      }
      return;
    }

    case 'restore': {
      if (!folder) throw new ConfigError('Say which backup to use, for example: restore /srv/backups/2026-12-28_031500');
      const aside = restore(resolve(folder), loadConfig().dataDir);
      return void console.log(`Restored ${resolve(folder)}.${aside ? ` The data from before is in ${aside}. Delete it when you are sure that you do not need it.` : ''}`);
    }

    case 'secret':
      return void console.log(`SECRET_KEY=${randomBytes(32).toString('base64')}`);

    case 'stripe-setup': {
      const secretKey = process.env['STRIPE_SECRET_KEY'];
      if (!secretKey) throw new ConfigError('Put your STRIPE_SECRET_KEY into .env first. You find it at https://dashboard.stripe.com/test/apikeys');
      // The other Stripe settings are what this command is about to find out, so they cannot be required yet.
      const { publicUrl } = loadConfig({ ...process.env, STRIPE_SECRET_KEY: '' });
      const settings = await setUpStripe({ secretKey, apiBase: process.env['STRIPE_API_BASE'] || null, publicUrl, live: values.live, say: (line) => console.log(line) });
      return void console.log(`\nPut these lines into .env and start the server again:\n\n${Object.entries(settings).map(([name, value]) => `${name}=${value}`).join('\n')}`);
    }

    default:
      throw new ConfigError(`There is no command "${command}".\n\n${HELP}`);
  }
}

main().catch((error: unknown) => {
  // A wrong setting or option deserves a clear sentence, not a stack trace.
  const plain = error instanceof ConfigError || (error as NodeJS.ErrnoException).code?.startsWith('ERR_PARSE_ARGS');
  console.error(plain ? (error as Error).message : error);
  process.exit(1);
});
