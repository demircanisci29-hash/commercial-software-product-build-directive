import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyError, type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { InvoiceReadError, MAX_FILE_BYTES } from '@obelus/engine';
import type { ApiError } from '@obelus/shared';
import type { Config } from './config.ts';
import type { Context } from './context.ts';
import type { Db } from './db/connection.ts';
import { StripeBilling } from './billing/stripe.ts';
import { AuditQueue } from './invoices/audit-queue.ts';
import { createFileStore } from './invoices/files.ts';
import { AppError } from './lib/errors.ts';
import { systemClock, type Clock } from './lib/time.ts';
import { createMailer, type Mailer } from './mail/mailer.ts';
import { authRoutes } from './routes/auth.ts';
import { openRoutes, publicRoutes } from './routes/public.ts';
import { workRoutes } from './routes/work.ts';
import { workspaceRoutes } from './routes/workspaces.ts';
import { createServices, type Services } from './services.ts';
import { serveWeb } from './web.ts';
import { say } from '@obelus/i18n';
import { inLanguageOf } from './lib/language.ts';

export interface AppOptions {
  config: Config;
  db: Db;
  clock?: Clock;
  mailer?: Mailer;
}

export interface App {
  server: FastifyInstance;
  ctx: Context;
  services: Services;
}

export async function buildApp({ config, db, clock = systemClock, mailer }: AppOptions): Promise<App> {
  const secure = config.publicUrl.startsWith('https://');
  const server = Fastify({
    trustProxy: config.trustProxy,
    bodyLimit: 1024 * 1024,
    routerOptions: { maxParamLength: 200 },
    logger: {
      level: config.logLevel,
      redact: ['req.headers.authorization', 'req.headers.cookie', 'req.headers["stripe-signature"]'],
      serializers: {
        // Links in emails carry a token in the address, which must not end up in the log.
        req: (request) => ({ method: request.method, url: request.url.replace(/([?&]token=)[^&]+/g, '$1[hidden]'), ip: request.ip }),
      },
    },
  });

  // The audit queue and the services need the context, and the context holds the queue.
  const ctx = { config, db, clock, log: server.log, files: createFileStore(config.dataDir), mailer: mailer ?? createMailer(config, server.log) } as Context;
  ctx.audits = new AuditQueue(ctx);
  ctx.stripe = config.stripe ? new StripeBilling(config.stripe, db, server.log) : null;
  const services = createServices(ctx);

  const answer = (error: FastifyError | AppError | InvoiceReadError, request: FastifyRequest, reply: FastifyReply) => {
    const send = (status: number, body: ApiError['error']) => reply.status(status).send({ error: body } satisfies ApiError);
    if (error instanceof AppError) {
      return send(error.status, { code: error.code, message: error.message, ...(error.fields ? { fields: error.fields } : {}) });
    }
    // The engine writes these messages for the person who chose the file.
    if (error instanceof InvoiceReadError) return send(422, { code: 'unreadable', message: error.message });
    if (error.statusCode === 429) return send(429, { code: 'slow_down', message: say`Too many requests. Wait a moment and try again.` });
    if (error.code === 'FST_REQ_FILE_TOO_LARGE' || error.statusCode === 413) return send(413, { code: 'too_large', message: say`This upload is too large. Files can be up to 25 MB.` });
    if (error.statusCode !== undefined && error.statusCode < 500) return send(error.statusCode, { code: 'bad_request', message: say`The request could not be understood.` });
    request.log.error({ err: error }, 'A request failed unexpectedly.');
    return send(500, { code: 'unexpected', message: say`Something went wrong on our side. It was logged. Please try again.`, requestId: request.id });
  };
  server.setErrorHandler((error: FastifyError | AppError | InvoiceReadError, request, reply) => inLanguageOf(request, () => answer(error, request, reply)));

  // Texts for people are written in the language of the request. Once it is known who is asking, their own choice counts.
  server.addHook('onRequest', (request, _reply, done) => inLanguageOf(request, done));
  server.addHook('preValidation', (request, _reply, done) => inLanguageOf(request, done));

  await server.register(helmet, {
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        imgSrc: ["'self'", 'data:'],
        fontSrc: ["'self'"],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'none'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        ...(secure ? { upgradeInsecureRequests: [] } : {}),
      },
    },
    strictTransportSecurity: secure ? { maxAge: 63_072_000, includeSubDomains: true } : false,
    referrerPolicy: { policy: 'same-origin' },
    crossOriginOpenerPolicy: { policy: 'same-origin' },
  });
  await server.register(cookie);
  await server.register(rateLimit, { global: true, max: 900, timeWindow: '1 minute' });
  await server.register(multipart, { throwFileSizeLimit: false, limits: { fileSize: MAX_FILE_BYTES, files: 100, fields: 10, fieldSize: 64 * 1024 } });

  server.get('/healthz', { config: { rateLimit: false }, logLevel: 'silent' }, () => {
    db.prepare('SELECT 1').get();
    return { ok: true };
  });

  await server.register(
    async (api) => {
      // Answers depend on who is asking, so nothing in between may keep a copy.
      api.addHook('onSend', async (_request, reply) => {
        if (!reply.hasHeader('Cache-Control')) reply.header('Cache-Control', 'no-store');
      });
      openRoutes(api, ctx);
      await api.register(async (scope) => authRoutes(scope, ctx, services), { prefix: '/auth' });
      await api.register(async (scope) => {
        workspaceRoutes(scope, ctx, services);
        workRoutes(scope, ctx, services);
      });
      await api.register(async (scope) => publicRoutes(scope, ctx, services), { prefix: '/v1' });
      api.setNotFoundHandler((_request, reply) => reply.status(404).send({ error: { code: 'not_found', message: say`There is nothing at this address.` } } satisfies ApiError));
    },
    { prefix: '/api' },
  );

  await serveWeb(server, config);
  return { server, ctx, services };
}
