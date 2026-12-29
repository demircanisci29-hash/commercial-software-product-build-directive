import { buildApp } from './app.ts';
import { loadConfig } from './config.ts';
import { openDatabase } from './db/connection.ts';
import { migrate } from './db/migrate.ts';
import { sendDigests } from './mail/digest.ts';

const HOUR = 3_600_000;

/** Starts the server and keeps it running until the system asks it to stop. */
export async function serve(): Promise<void> {
  const config = loadConfig();
  const db = openDatabase(config.dataDir);
  const applied = migrate(db);
  const { server, ctx, services } = await buildApp({ config, db });
  for (const { name } of applied) server.log.info(`Applied database migration ${name}.`);
  if (config.env === 'production') {
    if (!config.operator) server.log.warn('OPERATOR_NAME and OPERATOR_ADDRESS are not set, so the legal pages name no company. Set them before you open to the public.');
    if (!config.smtpUrl) server.log.warn('SMTP_URL is not set, so emails are written to the outbox folder instead of being sent.');
  }

  await server.listen({ host: config.host, port: config.port });
  ctx.audits.start();

  const housekeeping = () => {
    services.auth.cleanUp();
    db.pragma('optimize');
    sendDigests(ctx).catch((error: unknown) => server.log.error({ err: error }, 'The weekly summaries failed.'));
  };
  housekeeping();
  const timer = setInterval(housekeeping, HOUR);

  let stopping = false;
  const stop = (signal: string) => {
    if (stopping) return;
    stopping = true;
    server.log.info(`Received ${signal}, shutting down.`);
    clearInterval(timer);
    ctx.audits.stop();
    server
      .close()
      .then(() => {
        db.close();
        process.exit(0);
      })
      .catch(() => process.exit(1));
  };
  process.on('SIGINT', () => stop('SIGINT'));
  process.on('SIGTERM', () => stop('SIGTERM'));
}
