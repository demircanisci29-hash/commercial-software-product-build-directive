import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Me, SignInResult } from '@obelus/shared';
import type { Context } from '../context.ts';
import type { Services } from '../services.ts';
import { checkOrigin, clearSessionCookie, currentSession, setSessionCookie } from '../auth/guard.ts';
import { toUser, type Device, type UserRow } from '../auth/service.ts';
import { AppError } from '../lib/errors.ts';
import { because, email, parse, text } from '../lib/validate.ts';
import { requireSession, signedOut } from './helpers.ts';
import { LANGUAGE_CODES, language, later, say } from '@obelus/i18n';

const password = z.string(because(() => say`Enter your password.`)).min(1, because(() => say`Enter your password.`)).max(400);
const token = z.string(because(() => say`The link is incomplete.`)).min(20, because(() => say`The link is incomplete.`)).max(200);
const code = z.string(because(() => say`Enter the code.`)).trim().min(6, because(() => say`Enter the code.`)).max(20);

const deviceOf = (request: FastifyRequest): Device => ({ userAgent: request.headers['user-agent'] ?? null, ip: request.ip });

export function authRoutes(app: FastifyInstance, ctx: Context, services: Services): void {
  const { auth, workspaces, team } = services;
  const strict = { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } };
  const describe = (user: UserRow): Me => ({ user: toUser(user), workspaces: workspaces.list(user.id) });

  app.get('/me', (request, reply) => describe(requireSession(ctx, services, request, reply).user));

  app.post('/signup', strict, async (request, reply): Promise<Me> => {
    checkOrigin(ctx, request);
    const input = parse(z.object({ name: text(80, later`Your name`), email, password, invite: z.string().max(200).optional() }), request.body);
    // People who were invited may join even when sign-ups are closed.
    const invite = input.invite ? team.describeInvite(input.invite) : null;
    if (!ctx.config.signupsOpen && !invite) throw new AppError(403, 'signups_closed', say`New accounts are created by invitation only.`);
    const invited = invite !== null && invite.email.toLowerCase() === input.email.toLowerCase();
    const user = await auth.signUp({ name: input.name, email: input.email, password: input.password, language: language(), verified: invited });
    const session = auth.startSession(user, deviceOf(request));
    setSessionCookie(ctx, reply, session.token, session.expires);
    if (invited && input.invite) team.accept(user, input.invite);
    return describe(auth.user(user.id));
  });

  app.post('/signin', strict, async (request, reply): Promise<SignInResult> => {
    checkOrigin(ctx, request);
    const input = parse(z.object({ email, password }), request.body);
    const user = await auth.signIn(input.email, input.password);
    const session = auth.startSession(user, deviceOf(request));
    setSessionCookie(ctx, reply, session.token, session.expires);
    return { stage: session.stage };
  });

  app.post('/signin/second-step', strict, (request, reply): SignInResult => {
    checkOrigin(ctx, request);
    const input = parse(z.object({ code }), request.body);
    const session = currentSession(ctx, auth, request, reply);
    if (!session || session.stage !== 'second_step') throw signedOut();
    auth.finishSecondStep(session, input.code);
    // A new token after signing in, so that an older one cannot be reused.
    auth.endSession(session.tokenHash);
    const full = auth.startSession(session.user, deviceOf(request), 'full');
    setSessionCookie(ctx, reply, full.token, full.expires);
    return { stage: 'full' };
  });

  app.post('/signout', (request, reply) => {
    checkOrigin(ctx, request);
    const session = currentSession(ctx, auth, request, reply);
    if (session) auth.endSession(session.tokenHash);
    clearSessionCookie(ctx, reply);
    return { ok: true };
  });

  app.post('/forgot', strict, async (request) => {
    checkOrigin(ctx, request);
    await auth.forgotPassword(parse(z.object({ email }), request.body).email);
    return { ok: true };
  });

  app.post('/reset', strict, async (request, reply): Promise<SignInResult> => {
    checkOrigin(ctx, request);
    const input = parse(z.object({ token, password }), request.body);
    const user = await auth.resetPassword(input.token, input.password);
    // Two-factor sign-in still applies after a reset.
    const session = auth.startSession(user, deviceOf(request));
    setSessionCookie(ctx, reply, session.token, session.expires);
    return { stage: session.stage };
  });

  app.post('/verify', strict, async (request) => {
    checkOrigin(ctx, request);
    const user = await auth.verifyEmail(parse(z.object({ token }), request.body).token);
    return { email: user.email };
  });

  app.post('/verify/send', strict, async (request, reply) => {
    const { user } = requireSession(ctx, services, request, reply);
    if (user.email_verified_at) return { ok: true };
    await auth.sendVerification(user);
    return { ok: true };
  });

  app.get('/invite', strict, (request) => team.describeInvite(parse(z.object({ token }), request.query).token));

  app.post('/invite/accept', strict, (request, reply) => {
    const { user } = requireSession(ctx, services, request, reply);
    return { workspaceId: team.accept(user, parse(z.object({ token }), request.body).token) };
  });

  // --- Profile and security ------------------------------------------------------------------------------------------

  app.patch('/profile', (request, reply) => {
    const { user } = requireSession(ctx, services, request, reply);
    const input = parse(z.object({ name: text(80, later`Your name`).optional(), language: z.enum(LANGUAGE_CODES).optional() }), request.body);
    return describe(auth.updateProfile(user, input));
  });

  app.post('/email', strict, async (request, reply) => {
    const { user } = requireSession(ctx, services, request, reply);
    const input = parse(z.object({ email, password }), request.body);
    await auth.changeEmail(user, input.password, input.email);
    return { ok: true };
  });

  app.delete('/account', strict, async (request, reply) => {
    const { user } = requireSession(ctx, services, request, reply);
    await auth.confirmPassword(user, parse(z.object({ password }), request.body).password);
    await auth.deleteAccount(user, () => workspaces.removeOwned(user));
    clearSessionCookie(ctx, reply);
    return { ok: true };
  });

  app.post('/password', strict, async (request, reply) => {
    const session = requireSession(ctx, services, request, reply);
    const input = parse(z.object({ current: password, password }), request.body);
    await auth.changePassword(session, input.current, input.password);
    return { ok: true };
  });

  app.get('/sessions', (request, reply) => auth.sessions(requireSession(ctx, services, request, reply)));

  app.delete('/sessions/:id', (request, reply) => {
    auth.endOtherSession(requireSession(ctx, services, request, reply), (request.params as { id: string }).id);
    return { ok: true };
  });

  app.post('/two-factor/start', strict, async (request, reply) => {
    const { user } = requireSession(ctx, services, request, reply);
    await auth.confirmPassword(user, parse(z.object({ password }), request.body).password);
    return auth.beginTwoFactor(user);
  });

  app.post('/two-factor/finish', strict, (request, reply) => {
    const { user } = requireSession(ctx, services, request, reply);
    return { recoveryCodes: auth.finishTwoFactor(user, parse(z.object({ code }), request.body).code) };
  });

  app.post('/two-factor/off', strict, async (request, reply) => {
    const { user } = requireSession(ctx, services, request, reply);
    await auth.confirmPassword(user, parse(z.object({ password }), request.body).password);
    auth.disableTwoFactor(user);
    return { ok: true };
  });
}
