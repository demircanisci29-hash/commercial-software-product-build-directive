import type { FastifyBaseLogger } from 'fastify';
import type { Config } from './config.ts';
import type { Db } from './db/connection.ts';
import type { Clock } from './lib/time.ts';
import type { Mailer } from './mail/mailer.ts';
import type { FileStore } from './invoices/files.ts';
import type { AuditQueue } from './invoices/audit-queue.ts';
import type { StripeBilling } from './billing/stripe.ts';

/** Everything a request handler needs. Passed explicitly, so tests can swap any part. */
export interface Context {
  config: Config;
  db: Db;
  clock: Clock;
  mailer: Mailer;
  files: FileStore;
  audits: AuditQueue;
  stripe: StripeBilling | null;
  log: FastifyBaseLogger;
}
