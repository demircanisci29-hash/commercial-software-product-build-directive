import { existsSync, readFileSync } from 'node:fs';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { explain, formatFor, fromE4 } from '@obelus/engine';
import type { PublicInfo } from '@obelus/shared';
import type { Context } from '../context.ts';
import type { Services } from '../services.ts';
import type { WorkspaceRow } from '../auth/guard.ts';
import { AppError, invalid } from '../lib/errors.ts';
import { parse } from '../lib/validate.ts';
import { download, readUploads } from './helpers.ts';
import { importUploads } from './work.ts';
import { locale, say } from '@obelus/i18n';
import { continueIn } from '../lib/language.ts';

/** The small API for other programs, such as the folder watcher. Uses an access key instead of a cookie. */
export function publicRoutes(app: FastifyInstance, ctx: Context, services: Services): void {
  const authenticate = (request: FastifyRequest): WorkspaceRow => {
    const key = /^Bearer (obk_[\w-]{20,100})$/.exec(request.headers.authorization ?? '')?.[1];
    const found = key ? services.team.workspaceForToken(key) : null;
    if (!found) throw new AppError(401, 'bad_key', say`The access key is missing or not valid.`);
    // Programs rarely ask for a language. Then the one of the person who made the key is the best guess.
    if (!/[a-z]/i.test(request.headers['accept-language'] ?? '')) continueIn(found.language);
    return ctx.db.prepare('SELECT * FROM workspaces WHERE id = ?').get(found.workspaceId) as WorkspaceRow;
  };
  const amount = (e4: number) => fromE4(e4).toFixed(2);

  app.get('/company', (request) => {
    const workspace = authenticate(request);
    return { id: workspace.id, name: workspace.name, usage: services.workspaces.usage(workspace.billing_account_id) };
  });

  app.post('/invoices', { config: { rateLimit: { max: 240, timeWindow: '1 minute' } } }, async (request) => {
    const workspace = authenticate(request);
    const { files } = await readUploads(request);
    if (files.length === 0) throw invalid(say`Send at least one file.`);
    const importId = services.imports.begin(workspace, null, 'api');
    return importUploads(services, workspace, importId, files);
  });

  app.get('/marks', (request) => {
    const workspace = authenticate(request);
    const query = parse(z.object({ status: z.enum(['open', 'stands', 'claimed']).default('open'), after: z.string().max(20).optional(), limit: z.coerce.number().int().min(1).max(200).default(100) }), request.query);
    const f = formatFor(locale());
    const page = services.marks.list(workspace.id, query);
    return {
      total: page.total,
      next: page.next,
      marks: page.rows.map((m) => {
        const text = explain({ rule: m.rule, weight: m.weight, facts: m.facts, impact: amount(m.impactE4), currency: m.currency }, f);
        return { id: m.id, rule: m.rule, kind: m.weight, status: m.status, title: text.title, detail: text.detail, amount: amount(m.impactE4), currency: m.currency, supplier: m.supplier.name, invoice: m.invoice.number, invoiceDate: m.invoice.date, item: m.itemName, claim: m.claim?.reference ?? null };
      }),
    };
  });

  app.get('/claims', (request) => {
    const workspace = authenticate(request);
    return services.claims.list(workspace.id).map((c) => ({
      reference: c.reference,
      supplier: c.supplier.name,
      status: c.status,
      overdue: c.overdue,
      amount: amount(c.totalE4),
      credited: amount(c.creditedE4),
      currency: c.currency,
      sentOn: c.sentOn,
      deadline: c.deadline,
    }));
  });
}

/** Facts the web app needs before anyone signs in, and messages from Stripe. */
export function openRoutes(app: FastifyInstance, ctx: Context): void {
  app.get('/info', (): PublicInfo => ({ signupsOpen: ctx.config.signupsOpen, billing: ctx.stripe !== null, supportEmail: ctx.config.supportEmail }));

  app.get('/courier', (_request, reply) => {
    if (!existsSync(ctx.config.courierFile)) throw new AppError(404, 'not_built', say`The folder watcher has not been built on this server. Run: npm run build -w @obelus/courier`);
    return download(reply, { filename: 'obelus-courier.mjs', mediaType: 'text/javascript; charset=utf-8', bytes: readFileSync(ctx.config.courierFile) });
  });

  app.register(async (scope) => {
    // The signature covers the exact bytes, so this route needs the body as it arrived.
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser('*', { parseAs: 'buffer', bodyLimit: 1024 * 1024 }, (_request, body, done) => done(null, body));
    scope.post('/webhooks/stripe', async (request) => {
      if (!ctx.stripe) throw new AppError(503, 'billing_off', say`Payments are not set up on this server.`);
      const event = ctx.stripe.verify(request.body as Buffer, String(request.headers['stripe-signature'] ?? ''));
      await ctx.stripe.handle(event);
      return { received: true };
    });
  });
}
