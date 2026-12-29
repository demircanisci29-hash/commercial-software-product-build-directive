import type { ActivityRow, ApiTokenRow, InviteInfo, Role, Team } from '@obelus/shared';
import type { Context } from '../context.ts';
import type { Access } from '../auth/guard.ts';
import type { UserRow } from '../auth/service.ts';
import { tx } from '../db/connection.ts';
import { AppError, conflict, forbidden, notFound } from '../lib/errors.ts';
import { hashToken, newId, newToken } from '../lib/ids.ts';
import { days, isoAfter, isoNow } from '../lib/time.ts';
import { logActivity } from '../lib/activity.ts';
import { inviteToCompany } from '../mail/templates.ts';
import { say, type Language } from '@obelus/i18n';

type InviteRole = Exclude<Role, 'owner'>;
const MAX_PENDING_INVITES = 50;

export class TeamService {
  readonly #ctx: Context;
  constructor(ctx: Context) {
    this.#ctx = ctx;
  }

  get(access: Access): Team {
    const { db, clock } = this.#ctx;
    const members = db
      .prepare(
        `SELECT u.id, u.name, u.email, m.role, m.created_at FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.workspace_id = ?
         ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 WHEN 'reviewer' THEN 2 ELSE 3 END, u.name COLLATE NOCASE`,
      )
      .all(access.workspace.id) as { id: string; name: string; email: string; role: Role; created_at: string }[];
    const invites = db
      .prepare('SELECT i.id, i.email, i.role, i.expires_at, u.name FROM invites i JOIN users u ON u.id = i.invited_by WHERE i.workspace_id = ? AND i.expires_at > ? ORDER BY i.created_at')
      .all(access.workspace.id, isoNow(clock)) as { id: string; email: string; role: InviteRole; expires_at: string; name: string }[];
    return {
      members: members.map((m) => ({ userId: m.id, name: m.name, email: m.email, role: m.role, joinedAt: m.created_at, you: m.id === access.userId })),
      invites: invites.map((i) => ({ id: i.id, email: i.email, role: i.role, expiresAt: i.expires_at, invitedBy: i.name })),
    };
  }

  async invite(access: Access, inviter: UserRow, email: string, role: InviteRole): Promise<void> {
    const { db, clock, mailer, config } = this.#ctx;
    const workspaceId = access.workspace.id;
    if (!inviter.email_verified_at) throw forbidden(say`Confirm your own email address first. We sent you a link when you signed up.`);
    if (db.prepare('SELECT 1 FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.workspace_id = ? AND u.email = ?').get(workspaceId, email)) {
      throw new AppError(409, 'already_member', say`This person already has access.`, { email: say`Already has access.` });
    }
    const { n } = db.prepare('SELECT COUNT(*) AS n FROM invites WHERE workspace_id = ? AND expires_at > ?').get(workspaceId, isoNow(clock)) as { n: number };
    if (n >= MAX_PENDING_INVITES) throw conflict('too_many_invites', say`There are too many open invitations. Withdraw some first.`);
    const token = newToken();
    db.prepare(
      `INSERT INTO invites (id, workspace_id, email, role, token_hash, invited_by, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (workspace_id, email) DO UPDATE SET role = excluded.role, token_hash = excluded.token_hash, invited_by = excluded.invited_by, expires_at = excluded.expires_at`,
    ).run(newId('ivt'), workspaceId, email, role, hashToken(token), access.userId, isoAfter(clock, days(14)), isoNow(clock));
    logActivity(this.#ctx, { workspaceId, userId: access.userId, action: 'member_invited', details: { email, role } });
    await mailer.send(inviteToCompany(email, inviter.name, access.workspace.name, `${config.publicUrl}/app/invite?token=${token}`));
  }

  withdraw(access: Access, inviteId: string): void {
    if (this.#ctx.db.prepare('DELETE FROM invites WHERE id = ? AND workspace_id = ?').run(inviteId, access.workspace.id).changes === 0) throw notFound(say`This invitation`);
  }

  #invite(token: string) {
    const row = this.#ctx.db
      .prepare(
        `SELECT i.id, i.workspace_id, i.email, i.role, w.name AS company, u.name AS inviter FROM invites i
         JOIN workspaces w ON w.id = i.workspace_id JOIN users u ON u.id = i.invited_by WHERE i.token_hash = ? AND i.expires_at > ?`,
      )
      .get(hashToken(token), isoNow(this.#ctx.clock)) as { id: string; workspace_id: string; email: string; role: InviteRole; company: string; inviter: string } | undefined;
    if (!row) throw new AppError(410, 'link_expired', say`This invitation has expired or was withdrawn. Ask for a new one.`);
    return row;
  }

  describeInvite(token: string): InviteInfo {
    const row = this.#invite(token);
    const hasAccount = this.#ctx.db.prepare('SELECT 1 FROM users WHERE email = ?').get(row.email) !== undefined;
    return { company: row.company, invitedBy: row.inviter, email: row.email, role: row.role, hasAccount };
  }

  accept(user: UserRow, token: string): string {
    const { db, clock } = this.#ctx;
    const row = this.#invite(token);
    if (row.email.toLowerCase() !== user.email.toLowerCase()) {
      throw forbidden(say`This invitation is for ${row.email}. You are signed in as ${user.email}.`);
    }
    tx(db, () => {
      db.prepare('INSERT OR IGNORE INTO memberships (workspace_id, user_id, role, created_at) VALUES (?, ?, ?, ?)').run(row.workspace_id, user.id, row.role, isoNow(clock));
      db.prepare('DELETE FROM invites WHERE id = ?').run(row.id);
      // Opening the link proves that the address belongs to them.
      db.prepare('UPDATE users SET email_verified_at = COALESCE(email_verified_at, ?) WHERE id = ?').run(isoNow(clock), user.id);
      logActivity(this.#ctx, { workspaceId: row.workspace_id, userId: user.id, action: 'member_joined', details: { name: user.name } });
    });
    return row.workspace_id;
  }

  changeRole(access: Access, userId: string, role: InviteRole): void {
    const { db } = this.#ctx;
    const member = this.#member(access, userId);
    if (member.role === 'owner') throw forbidden(say`The owner always keeps full access.`);
    db.prepare('UPDATE memberships SET role = ? WHERE workspace_id = ? AND user_id = ?').run(role, access.workspace.id, userId);
    logActivity(this.#ctx, { workspaceId: access.workspace.id, userId: access.userId, action: 'member_role_changed', details: { name: member.name, role } });
  }

  remove(access: Access, userId: string): void {
    const member = this.#member(access, userId);
    if (member.role === 'owner') throw forbidden(say`The owner cannot be removed. Delete the company instead.`);
    this.#ctx.db.prepare('DELETE FROM memberships WHERE workspace_id = ? AND user_id = ?').run(access.workspace.id, userId);
    logActivity(this.#ctx, { workspaceId: access.workspace.id, userId: access.userId, action: userId === access.userId ? 'member_left' : 'member_removed', details: { name: member.name } });
  }

  #member(access: Access, userId: string): { role: Role; name: string } {
    const row = this.#ctx.db.prepare('SELECT m.role, u.name FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.workspace_id = ? AND m.user_id = ?').get(access.workspace.id, userId) as
      | { role: Role; name: string }
      | undefined;
    if (!row) throw notFound(say`This person`);
    return row;
  }

  // --- API access ----------------------------------------------------------------------------------------------------

  tokens(workspaceId: string): ApiTokenRow[] {
    return (
      this.#ctx.db
        .prepare('SELECT t.id, t.name, t.hint, t.created_at, t.last_used_at, u.name AS by_name FROM api_tokens t JOIN users u ON u.id = t.created_by WHERE t.workspace_id = ? ORDER BY t.created_at')
        .all(workspaceId) as { id: string; name: string; hint: string; created_at: string; last_used_at: string | null; by_name: string }[]
    ).map((t) => ({ id: t.id, name: t.name, hint: t.hint, createdAt: t.created_at, createdBy: t.by_name, lastUsedAt: t.last_used_at }));
  }

  /** The token is returned once. Only its hash is kept. */
  createToken(access: Access, name: string): string {
    const { db, clock } = this.#ctx;
    const { n } = db.prepare('SELECT COUNT(*) AS n FROM api_tokens WHERE workspace_id = ?').get(access.workspace.id) as { n: number };
    if (n >= 20) throw conflict('too_many_tokens', say`There are already 20 access keys. Delete one you no longer use.`);
    const token = newToken('obk_');
    db.prepare('INSERT INTO api_tokens (id, workspace_id, name, token_hash, hint, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
      newId('key'),
      access.workspace.id,
      name,
      hashToken(token),
      token.slice(-4),
      access.userId,
      isoNow(clock),
    );
    logActivity(this.#ctx, { workspaceId: access.workspace.id, userId: access.userId, action: 'key_created', details: { name } });
    return token;
  }

  deleteToken(access: Access, id: string): void {
    const row = this.#ctx.db.prepare('DELETE FROM api_tokens WHERE id = ? AND workspace_id = ? RETURNING name').get(id, access.workspace.id) as { name: string } | undefined;
    if (!row) throw notFound(say`This access key`);
    logActivity(this.#ctx, { workspaceId: access.workspace.id, userId: access.userId, action: 'key_deleted', details: { name: row.name } });
  }

  /** Finds the company for an access key. */
  /** The company an access key belongs to, and the language of the person who made the key. */
  workspaceForToken(token: string): { workspaceId: string; language: Language } | null {
    const { db, clock } = this.#ctx;
    const row = db.prepare('UPDATE api_tokens SET last_used_at = ? WHERE token_hash = ? RETURNING workspace_id, created_by').get(isoNow(clock), hashToken(token)) as { workspace_id: string; created_by: string } | undefined;
    if (!row) return null;
    const maker = db.prepare('SELECT language FROM users WHERE id = ?').get(row.created_by) as { language: Language } | undefined;
    return { workspaceId: row.workspace_id, language: maker?.language ?? 'en' };
  }

  // --- Activity ------------------------------------------------------------------------------------------------------

  activity(workspaceId: string, before: number | null): ActivityRow[] {
    return (
      this.#ctx.db
        .prepare(
          `SELECT a.id, a.action, a.details, a.created_at, u.name FROM activity a LEFT JOIN users u ON u.id = a.user_id
           WHERE a.workspace_id = ? AND a.id < ? ORDER BY a.id DESC LIMIT 60`,
        )
        .all(workspaceId, before ?? Number.MAX_SAFE_INTEGER) as { id: number; action: string; details: string; created_at: string; name: string | null }[]
    ).map((a) => ({ id: a.id, action: a.action, details: JSON.parse(a.details) as Record<string, string>, by: a.name, at: a.created_at }));
  }
}
