import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { RULE_IDS } from '@obelus/engine';
import type { Billing } from '@obelus/shared';
import type { Context } from '../context.ts';
import type { Services } from '../services.ts';
import { AppError, forbidden, invalid } from '../lib/errors.ts';
import { today } from '../lib/time.ts';
import { because, country, currency, decimal, email, parse, text } from '../lib/validate.ts';
import { buildOverview } from '../workspaces/overview.ts';
import { exportWorkspace } from '../workspaces/export.ts';
import { createSample } from '../workspaces/sample.ts';
import { download, inWorkspace, requireSession } from './helpers.ts';
import { later, say } from '@obelus/i18n';

const vatId = z
  .string()
  .trim()
  .max(30)
  .transform((v) => v.replace(/[\s.\-/]/g, '').toUpperCase())
  .refine((v) => v === '' || /^[A-Z]{0,2}[A-Z0-9]{5,14}$/.test(v), because(() => say`This does not look like a VAT number.`))
  .transform((v) => v || null)
  .nullable()
  .default(null);
const company = z.object({ name: text(100, later`The company name`), country, currency, vatId });
const inviteRole = z.enum(['admin', 'reviewer', 'viewer'], because(() => say`Choose a role.`));

export function workspaceRoutes(app: FastifyInstance, ctx: Context, services: Services): void {
  const { workspaces, team, marks, claims } = services;
  const base = '/w/:workspaceId';

  app.post('/workspaces', (request, reply) => {
    const { user } = requireSession(ctx, services, request, reply);
    return { id: workspaces.create(user, parse(company, request.body)) };
  });

  app.post('/workspaces/sample', { config: { rateLimit: { max: 6, timeWindow: '1 minute' } } }, async (request, reply): Promise<{ id: string }> => {
    const { user } = requireSession(ctx, services, request, reply);
    const existing = workspaces.list(user.id).find((w) => w.isSample && w.role === 'owner');
    return { id: existing?.id ?? (await createSample(ctx, services, user)) };
  });

  app.get(base, inWorkspace(ctx, services, null, ({ access }) => workspaces.describe(access)));
  app.get(`${base}/overview`, inWorkspace(ctx, services, null, ({ access }) => buildOverview(ctx, access.workspace, marks, claims)));
  app.patch(base, inWorkspace(ctx, services, 'manage', ({ access, request }) => workspaces.update(access, parse(company, request.body))));

  app.patch(
    `${base}/settings`,
    inWorkspace(ctx, services, 'manage', ({ access, request }) =>
      workspaces.updateSettings(
        access,
        parse(
          z.object({
            pricePercent: decimal({ max: 50, label: later`The tolerance` }),
            increasePercent: decimal({ min: 0.1, max: 100, label: later`The increase` }),
            minImpact: decimal({ max: 100_000, label: later`The amount` }),
            disabledRules: z.array(z.enum(RULE_IDS)).max(RULE_IDS.length),
          }),
          request.body,
        ),
      ),
    ),
  );

  app.put(
    `${base}/digest`,
    inWorkspace(ctx, services, null, ({ access, request }) => workspaces.setDigest(access, parse(z.object({ on: z.boolean() }), request.body).on)),
  );

  app.delete(
    base,
    inWorkspace(ctx, services, 'own', ({ access, request }) => {
      const { confirm } = parse(z.object({ confirm: z.string() }), request.body);
      if (confirm.trim() !== access.workspace.name) throw invalid(say`Type the name of the company to confirm.`, { confirm: say`Does not match.` });
      workspaces.remove(access);
    }),
  );

  app.get(
    `${base}/export`,
    { config: { rateLimit: { max: 10, timeWindow: '10 minutes' } } },
    inWorkspace(ctx, services, 'manage', ({ access, reply }) =>
      download(reply, { filename: `obelus-export-${today(ctx.clock)}.zip`, mediaType: 'application/zip', bytes: exportWorkspace(ctx, access.workspace) }),
    ),
  );

  app.get(
    `${base}/activity`,
    inWorkspace(ctx, services, null, ({ access, request }) => {
      const { before } = parse(z.object({ before: z.coerce.number().int().positive().optional() }), request.query);
      return team.activity(access.workspace.id, before ?? null);
    }),
  );

  // --- Team ----------------------------------------------------------------------------------------------------------

  app.get(`${base}/team`, inWorkspace(ctx, services, null, ({ access }) => team.get(access)));
  app.post(
    `${base}/team/invites`,
    { config: { rateLimit: { max: 20, timeWindow: '10 minutes' } } },
    inWorkspace(ctx, services, 'manage', async ({ access, session, request }) => {
      const input = parse(z.object({ email, role: inviteRole }), request.body);
      await team.invite(access, session.user, input.email, input.role);
    }),
  );
  app.delete(`${base}/team/invites/:id`, inWorkspace(ctx, services, 'manage', ({ access, id }) => team.withdraw(access, id)));
  app.patch(`${base}/team/members/:id`, inWorkspace(ctx, services, 'manage', ({ access, id, request }) => team.changeRole(access, id, parse(z.object({ role: inviteRole }), request.body).role)));
  // Everyone may leave. Removing somebody else takes an admin.
  app.delete(
    `${base}/team/members/:id`,
    inWorkspace(ctx, services, null, ({ access, id }) => {
      if (id !== access.userId && access.role !== 'owner' && access.role !== 'admin') throw forbidden();
      team.remove(access, id);
    }),
  );

  // --- Access keys ---------------------------------------------------------------------------------------------------

  app.get(`${base}/keys`, inWorkspace(ctx, services, 'manage', ({ access }) => team.tokens(access.workspace.id)));
  app.post(`${base}/keys`, inWorkspace(ctx, services, 'manage', ({ access, request }) => ({ key: team.createToken(access, parse(z.object({ name: text(60, 'A name') }), request.body).name) })));
  app.delete(`${base}/keys/:id`, inWorkspace(ctx, services, 'manage', ({ access, id }) => team.deleteToken(access, id)));

  // --- Billing -------------------------------------------------------------------------------------------------------

  const billingOf = (billingAccountId: string, userId: string) => {
    const account = workspaces.billingAccount(billingAccountId);
    return { account, canManage: account.owner_id === userId };
  };

  app.get(
    `${base}/billing`,
    inWorkspace(ctx, services, null, ({ access }): Billing => {
      const { account, canManage } = billingOf(access.workspace.billing_account_id, access.userId);
      return {
        enabled: ctx.stripe !== null,
        usage: workspaces.usage(account.id),
        interval: account.billing_interval,
        status: account.status,
        periodEnd: account.period_end,
        cancelAtPeriodEnd: account.cancel_at_period_end === 1,
        canManage,
        companies: workspaces.companyCount(account.id),
      };
    }),
  );

  const requireBilling = (billingAccountId: string, userId: string) => {
    if (!ctx.stripe) throw new AppError(503, 'billing_off', say`Payments are not set up on this server yet.`);
    const { account, canManage } = billingOf(billingAccountId, userId);
    if (!canManage) throw forbidden(say`Only the owner of the account can change the plan.`);
    return { stripe: ctx.stripe, account };
  };
  const returnUrl = (workspaceId: string) => `${ctx.config.publicUrl}/app/w/${workspaceId}/settings/plan`;

  app.post(
    `${base}/billing/checkout`,
    inWorkspace(ctx, services, null, async ({ access, session, request }) => {
      const { stripe, account } = requireBilling(access.workspace.billing_account_id, access.userId);
      const input = parse(z.object({ plan: z.enum(['shop', 'business', 'practice']), interval: z.enum(['month', 'year']) }), request.body);
      return { url: await stripe.checkout(account, session.user.email, input.plan, input.interval, returnUrl(access.workspace.id)) };
    }),
  );
  app.post(
    `${base}/billing/portal`,
    inWorkspace(ctx, services, null, async ({ access }) => {
      const { stripe, account } = requireBilling(access.workspace.billing_account_id, access.userId);
      return { url: await stripe.portal(account, returnUrl(access.workspace.id)) };
    }),
  );
}
