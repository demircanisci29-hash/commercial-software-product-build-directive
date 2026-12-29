import type { FastifyReply, FastifyRequest } from 'fastify';
import { can, type Permission, type Role } from '@obelus/shared';
import type { Context } from '../context.ts';
import { AppError, forbidden, notFound } from '../lib/errors.ts';
import type { AuthService, Session } from './service.ts';
import { say } from '@obelus/i18n';
import { continueIn } from '../lib/language.ts';

/** Browsers only accept the __Host- prefix with HTTPS, no domain and the root path, which rules out cookie planting. */
export const cookieName = (ctx: Context): string => (ctx.config.publicUrl.startsWith('https://') ? '__Host-obelus' : 'obelus');

export function setSessionCookie(ctx: Context, reply: FastifyReply, token: string, expires: Date): void {
  reply.setCookie(cookieName(ctx), token, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: ctx.config.publicUrl.startsWith('https://'),
    expires,
  });
}

export function clearSessionCookie(ctx: Context, reply: FastifyReply): void {
  reply.clearCookie(cookieName(ctx), { path: '/', httpOnly: true, sameSite: 'lax', secure: ctx.config.publicUrl.startsWith('https://') });
}

/**
 * Refuses requests that another website makes in the user's name. SameSite cookies already stop most of them. Checking
 * where the request came from stops the rest.
 */
export function checkOrigin(ctx: Context, request: FastifyRequest): void {
  if (request.method === 'GET' || request.method === 'HEAD' || request.method === 'OPTIONS') return;
  const site = request.headers['sec-fetch-site'];
  if (site !== undefined && site !== 'same-origin') throw new AppError(403, 'cross_site', say`This request came from another website and was refused.`);
  const origin = request.headers.origin;
  if (origin !== undefined && origin !== new URL(ctx.config.publicUrl).origin) {
    throw new AppError(403, 'cross_site', say`This request came from ${origin.slice(0, 100)}, but Obelus is set up for ${ctx.config.publicUrl}.`);
  }
  if (site === undefined && origin === undefined) throw new AppError(403, 'cross_site', say`This request does not say where it came from and was refused.`);
}

export function currentSession(ctx: Context, auth: AuthService, request: FastifyRequest, reply: FastifyReply): Session | null {
  const token = request.cookies[cookieName(ctx)];
  if (!token) return null;
  const found = auth.session(token);
  if (!found) return null;
  if (found.renewed) setSessionCookie(ctx, reply, token, found.renewed);
  // Downloads are opened by the browser itself, which knows nothing about the language chosen in the app.
  continueIn(found.session.user.language);
  return found.session;
}

export interface WorkspaceRow {
  id: string;
  billing_account_id: string;
  name: string;
  country: string;
  currency: string;
  vat_id: string | null;
  is_sample: number;
  settings: string;
  next_claim_number: number;
  last_digest_at: string | null;
  created_at: string;
}

export interface Access {
  workspace: WorkspaceRow;
  role: Role;
  userId: string;
}

/**
 * The only way to a company's data. A company that exists but belongs to someone else gives the same answer as one that
 * does not exist.
 */
export function workspaceAccess(ctx: Context, userId: string, workspaceId: string, permission?: Permission): Access {
  const row = ctx.db
    .prepare('SELECT w.*, m.role AS member_role FROM workspaces w JOIN memberships m ON m.workspace_id = w.id WHERE w.id = ? AND m.user_id = ?')
    .get(workspaceId, userId) as (WorkspaceRow & { member_role: Role }) | undefined;
  if (!row) throw notFound(say`This company`);
  if (permission && !can(row.member_role, permission)) throw forbidden();
  return { workspace: row, role: row.member_role, userId };
}
