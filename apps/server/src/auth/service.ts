import type { SessionInfo, User } from '@obelus/shared';
import type { Context } from '../context.ts';
import { tx } from '../db/connection.ts';
import { AppError, conflict, invalid } from '../lib/errors.ts';
import {
  checkTotp,
  decrypt,
  encrypt,
  PASSWORD_COST,
  hashPassword,
  newRecoveryCodes,
  newTotpSecret,
  normaliseRecoveryCode,
  pretendToVerify,
  verifyPassword,
} from '../lib/crypto.ts';
import { hashToken, newId, newToken } from '../lib/ids.ts';
import { days, hours, isoAfter, isoNow, minutes } from '../lib/time.ts';
import { accountDeleted, confirmNewEmail, emailChanged, passwordChanged, resetPassword, verifyEmail } from '../mail/templates.ts';
import { checkNewPassword } from './passwords.ts';
import { Throttle } from './throttle.ts';
import { say, type Language } from '@obelus/i18n';

export interface UserRow {
  id: string;
  email: string;
  name: string;
  password_hash: string;
  email_verified_at: string | null;
  totp_secret: Buffer | null;
  totp_enabled_at: string | null;
  totp_last_step: number | null;
  language: Language;
}

export interface Session {
  tokenHash: string;
  publicId: string;
  stage: 'full' | 'second_step';
  user: UserRow;
}

export interface Device {
  userAgent: string | null;
  ip: string | null;
}

const SESSION_DAYS = 30;
const SECOND_STEP_MINUTES = 10;

export const toUser = (row: UserRow): User => ({
  id: row.id,
  email: row.email,
  name: row.name,
  emailVerified: row.email_verified_at !== null,
  twoFactor: row.totp_enabled_at !== null,
  language: row.language,
});

export class AuthService {
  readonly #ctx: Context;
  readonly #throttle: Throttle;
  /** Tests create many accounts, so they use a cheaper hash. */
  readonly #cost: number;

  constructor(ctx: Context) {
    this.#ctx = ctx;
    this.#cost = ctx.config.env === 'test' ? 8 : PASSWORD_COST;
    this.#throttle = new Throttle(ctx);
  }

  // --- Signing up and in ---------------------------------------------------------------------------------------------

  async signUp(input: { name: string; email: string; password: string; language?: Language; verified?: boolean }): Promise<UserRow> {
    checkNewPassword(input.password, input.email);
    const { db, clock } = this.#ctx;
    if (this.#byEmail(input.email)) {
      throw new AppError(409, 'email_taken', say`There is already an account with this email address. Sign in instead.`, { email: say`Already in use.` });
    }
    const id = newId('usr');
    const hash = await hashPassword(input.password, this.#cost);
    try {
      db.prepare('INSERT INTO users (id, email, name, language, password_hash, email_verified_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
        id,
        input.email,
        input.name,
        input.language ?? 'en',
        hash,
        input.verified ? isoNow(clock) : null,
        isoNow(clock),
      );
    } catch (error) {
      // Two sign-ups with the same address can only meet here.
      if ((error as { code?: string }).code === 'SQLITE_CONSTRAINT_UNIQUE') throw conflict('email_taken', say`There is already an account with this email address.`);
      throw error;
    }
    const user = this.user(id);
    if (!input.verified) await this.sendVerification(user);
    return user;
  }

  async signIn(email: string, password: string): Promise<UserRow> {
    const key = `signin:${email.toLowerCase()}`;
    this.#throttle.check(key, 8);
    const user = this.#byEmail(email);
    const correct = user ? await verifyPassword(password, user.password_hash) : (await pretendToVerify(password, this.#cost), false);
    if (!user || !correct) {
      this.#throttle.hit(key, minutes(15));
      throw new AppError(401, 'wrong_credentials', say`The email address or password is not correct.`);
    }
    this.#throttle.clear(key);
    return user;
  }

  /** Creates a session and returns the token for the cookie. */
  startSession(user: UserRow, device: Device, stage?: 'full'): { token: string; stage: Session['stage']; expires: Date } {
    const { db, clock } = this.#ctx;
    const token = newToken();
    const actual = stage ?? (user.totp_enabled_at ? 'second_step' : 'full');
    const life = actual === 'full' ? days(SESSION_DAYS) : minutes(SECOND_STEP_MINUTES);
    const now = isoNow(clock);
    const expires = isoAfter(clock, life);
    db.prepare(
      'INSERT INTO sessions (token_hash, user_id, stage, public_id, user_agent, ip, created_at, last_seen_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(hashToken(token), user.id, actual, newId('ses'), device.userAgent?.slice(0, 300) ?? null, device.ip, now, now, expires);
    return { token, stage: actual, expires: new Date(expires) };
  }

  /** Finds the session for a cookie. Active sessions are extended. */
  session(token: string): { session: Session; renewed: Date | null } | null {
    const { db, clock } = this.#ctx;
    const tokenHash = hashToken(token);
    const row = db.prepare('SELECT user_id, stage, public_id, last_seen_at FROM sessions WHERE token_hash = ? AND expires_at > ?').get(tokenHash, isoNow(clock)) as
      | { user_id: string; stage: Session['stage']; public_id: string; last_seen_at: string }
      | undefined;
    if (!row) return null;
    let renewed: Date | null = null;
    if (row.stage === 'full' && clock.now().getTime() - Date.parse(row.last_seen_at) > hours(1)) {
      const expires = isoAfter(clock, days(SESSION_DAYS));
      db.prepare('UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE token_hash = ?').run(isoNow(clock), expires, tokenHash);
      renewed = new Date(expires);
    }
    return { session: { tokenHash, publicId: row.public_id, stage: row.stage, user: this.user(row.user_id) }, renewed };
  }

  endSession(tokenHash: string): void {
    this.#ctx.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
  }

  /** Second step of signing in: a code from the app or a recovery code. */
  finishSecondStep(session: Session, code: string): void {
    const { db, clock } = this.#ctx;
    const key = `second:${session.user.id}`;
    this.#throttle.check(key, 6);
    const { user } = session;
    if (!user.totp_secret) throw new AppError(400, 'no_second_step', say`Two-factor sign-in is not set up for this account.`);
    const step = checkTotp(decrypt(user.totp_secret, this.#ctx.config.secretKey), code, clock.now(), user.totp_last_step);
    if (step !== null) {
      db.prepare('UPDATE users SET totp_last_step = ? WHERE id = ?').run(step, user.id);
    } else {
      const used = db
        .prepare('UPDATE recovery_codes SET used_at = ? WHERE user_id = ? AND code_hash = ? AND used_at IS NULL')
        .run(isoNow(clock), user.id, hashToken(normaliseRecoveryCode(code)));
      if (used.changes === 0) {
        this.#throttle.hit(key, minutes(15));
        throw new AppError(401, 'wrong_code', say`This code is not correct. Codes change every 30 seconds.`, { code: say`Not correct.` });
      }
    }
    this.#throttle.clear(key);
  }

  // --- Email links ---------------------------------------------------------------------------------------------------

  async sendVerification(user: UserRow): Promise<void> {
    const key = `verify:${user.id}`;
    this.#throttle.check(key, 5);
    this.#throttle.hit(key, hours(1));
    const token = this.#emailToken(user, 'verify', user.email, days(7));
    await this.#ctx.mailer.send(verifyEmail(user.email, user.name, `${this.#ctx.config.publicUrl}/app/verify?token=${token}`));
  }

  /** Confirms an address. When it is a new one, the account moves to it now and not earlier. */
  async verifyEmail(token: string): Promise<UserRow> {
    const { db, clock, mailer } = this.#ctx;
    const before = tx(db, () => {
      const row = this.#useToken(token, 'verify');
      const user = this.user(row.user_id);
      const other = this.#byEmail(row.email);
      if (other && other.id !== user.id) throw EMAIL_TAKEN();
      db.prepare('UPDATE users SET email = ?, email_verified_at = ? WHERE id = ?').run(row.email, user.email === row.email ? (user.email_verified_at ?? isoNow(clock)) : isoNow(clock), user.id);
      // A link to choose a new password may still wait in the old mailbox.
      if (user.email !== row.email) db.prepare('DELETE FROM email_tokens WHERE user_id = ?').run(user.id);
      return user;
    });
    const user = this.user(before.id);
    if (before.email !== user.email) await mailer.send(emailChanged(before.email, user.name, user.email));
    return user;
  }

  /** Mails a link to the new address. Nothing changes until it is opened. */
  async changeEmail(user: UserRow, password: string, email: string): Promise<void> {
    await this.confirmPassword(user, password);
    if (email.toLowerCase() === user.email.toLowerCase()) throw invalid(say`This is already your address.`, { email: say`Already your address.` });
    if (this.#byEmail(email)) throw EMAIL_TAKEN();
    const key = `verify:${user.id}`;
    this.#throttle.check(key, 5);
    this.#throttle.hit(key, hours(1));
    const token = this.#emailToken(user, 'verify', email, days(1));
    await this.#ctx.mailer.send(confirmNewEmail(email, user.name, `${this.#ctx.config.publicUrl}/app/verify?token=${token}`));
  }

  /** Removes the person. What they decided stays with the companies they worked for, without their name. */
  async deleteAccount(user: UserRow, removeOwned: () => void): Promise<void> {
    const { db, mailer } = this.#ctx;
    tx(db, () => {
      removeOwned();
      db.prepare('DELETE FROM users WHERE id = ?').run(user.id);
    });
    await mailer.send(accountDeleted(user.email, user.name));
  }

  /** Always succeeds from the outside, so nobody can find out which addresses have an account. */
  async forgotPassword(email: string): Promise<void> {
    const key = `forgot:${email.toLowerCase()}`;
    this.#throttle.check(key, 5);
    this.#throttle.hit(key, hours(1));
    const user = this.#byEmail(email);
    if (!user) return;
    const token = this.#emailToken(user, 'reset', user.email, hours(1));
    await this.#ctx.mailer.send(resetPassword(user.email, user.name, `${this.#ctx.config.publicUrl}/app/reset?token=${token}`));
  }

  async resetPassword(token: string, password: string): Promise<UserRow> {
    const { db, clock } = this.#ctx;
    const pending = db.prepare("SELECT email FROM email_tokens WHERE token_hash = ? AND purpose = 'reset' AND expires_at > ?").get(hashToken(token), isoNow(clock)) as
      | { email: string }
      | undefined;
    if (!pending) throw LINK_EXPIRED();
    // Check the password first, so that a refused one does not use up the link.
    checkNewPassword(password, pending.email);
    const hash = await hashPassword(password, this.#cost);
    const userId = tx(db, () => {
      const row = this.#useToken(token, 'reset');
      db.prepare('UPDATE users SET password_hash = ?, email_verified_at = COALESCE(email_verified_at, ?) WHERE id = ?').run(hash, isoNow(clock), row.user_id);
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(row.user_id);
      return row.user_id;
    });
    const user = this.user(userId);
    this.#throttle.clear(`signin:${user.email.toLowerCase()}`);
    await this.#ctx.mailer.send(passwordChanged(user.email, user.name));
    return user;
  }

  #emailToken(user: UserRow, purpose: 'verify' | 'reset', email: string, life: number): string {
    const { db, clock } = this.#ctx;
    const token = newToken();
    tx(db, () => {
      db.prepare('DELETE FROM email_tokens WHERE user_id = ? AND purpose = ?').run(user.id, purpose);
      db.prepare('INSERT INTO email_tokens (token_hash, user_id, purpose, email, expires_at) VALUES (?, ?, ?, ?, ?)').run(
        hashToken(token),
        user.id,
        purpose,
        email,
        isoAfter(clock, life),
      );
    });
    return token;
  }

  #useToken(token: string, purpose: 'verify' | 'reset'): { user_id: string; email: string } {
    const row = this.#ctx.db
      .prepare('DELETE FROM email_tokens WHERE token_hash = ? AND purpose = ? AND expires_at > ? RETURNING user_id, email')
      .get(hashToken(token), purpose, isoNow(this.#ctx.clock)) as { user_id: string; email: string } | undefined;
    if (!row) throw LINK_EXPIRED();
    return row;
  }

  // --- Profile and security ------------------------------------------------------------------------------------------

  user(id: string): UserRow {
    const row = this.#ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(id) as UserRow | undefined;
    if (!row) throw new AppError(401, 'signed_out', say`Please sign in again.`);
    return row;
  }

  #byEmail(email: string): UserRow | undefined {
    return this.#ctx.db.prepare('SELECT * FROM users WHERE email = ?').get(email) as UserRow | undefined;
  }

  updateProfile(user: UserRow, change: { name?: string | undefined; language?: Language | undefined }): UserRow {
    this.#ctx.db.prepare('UPDATE users SET name = ?, language = ? WHERE id = ?').run(change.name ?? user.name, change.language ?? user.language, user.id);
    return this.user(user.id);
  }

  async confirmPassword(user: UserRow, password: string): Promise<void> {
    const key = `confirm:${user.id}`;
    this.#throttle.check(key, 8);
    if (!(await verifyPassword(password, user.password_hash))) {
      this.#throttle.hit(key, minutes(15));
      throw invalid(say`The password is not correct.`, { password: say`Not correct.` });
    }
    this.#throttle.clear(key);
  }

  async changePassword(session: Session, current: string, next: string): Promise<void> {
    await this.confirmPassword(session.user, current).catch((error: unknown) => {
      if (error instanceof AppError && error.fields) throw invalid(say`Your current password is not correct.`, { current: say`Not correct.` });
      throw error;
    });
    checkNewPassword(next, session.user.email);
    const hash = await hashPassword(next, this.#cost);
    const { db } = this.#ctx;
    tx(db, () => {
      db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hash, session.user.id);
      db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?').run(session.user.id, session.tokenHash);
    });
    await this.#ctx.mailer.send(passwordChanged(session.user.email, session.user.name));
  }

  sessions(session: Session): SessionInfo[] {
    const rows = this.#ctx.db
      .prepare("SELECT public_id, token_hash, user_agent, ip, created_at, last_seen_at FROM sessions WHERE user_id = ? AND stage = 'full' AND expires_at > ? ORDER BY last_seen_at DESC")
      .all(session.user.id, isoNow(this.#ctx.clock)) as { public_id: string; token_hash: string; user_agent: string | null; ip: string | null; created_at: string; last_seen_at: string }[];
    return rows.map((r) => ({
      id: r.public_id,
      current: r.token_hash === session.tokenHash,
      device: describeDevice(r.user_agent),
      ip: r.ip,
      createdAt: r.created_at,
      lastSeenAt: r.last_seen_at,
    }));
  }

  endOtherSession(session: Session, publicId: string): void {
    this.#ctx.db.prepare('DELETE FROM sessions WHERE user_id = ? AND public_id = ?').run(session.user.id, publicId);
  }

  /** Step one of switching on two-factor sign-in. The secret only counts once a code was entered. */
  beginTwoFactor(user: UserRow): { secret: string; uri: string } {
    if (user.totp_enabled_at) throw conflict('already_on', say`Two-factor sign-in is already on.`);
    const secret = newTotpSecret();
    this.#ctx.db.prepare('UPDATE users SET totp_secret = ?, totp_last_step = NULL WHERE id = ?').run(encrypt(secret, this.#ctx.config.secretKey), user.id);
    const label = encodeURIComponent(`Obelus:${user.email}`);
    return { secret, uri: `otpauth://totp/${label}?secret=${secret}&issuer=Obelus` };
  }

  finishTwoFactor(user: UserRow, code: string): string[] {
    const { db, clock, config } = this.#ctx;
    if (user.totp_enabled_at) throw conflict('already_on', say`Two-factor sign-in is already on.`);
    if (!user.totp_secret) throw new AppError(400, 'not_started', say`Start again: the setup has expired.`);
    const key = `second:${user.id}`;
    this.#throttle.check(key, 6);
    const step = checkTotp(decrypt(user.totp_secret, config.secretKey), code, clock.now(), null);
    if (step === null) {
      this.#throttle.hit(key, minutes(15));
      throw invalid(say`This code is not correct. Check that the clock of your phone is right.`, { code: say`Not correct.` });
    }
    const codes = newRecoveryCodes();
    tx(db, () => {
      db.prepare('UPDATE users SET totp_enabled_at = ?, totp_last_step = ? WHERE id = ?').run(isoNow(clock), step, user.id);
      db.prepare('DELETE FROM recovery_codes WHERE user_id = ?').run(user.id);
      const insert = db.prepare('INSERT INTO recovery_codes (user_id, code_hash) VALUES (?, ?)');
      for (const recovery of codes) insert.run(user.id, hashToken(normaliseRecoveryCode(recovery)));
    });
    return codes;
  }

  disableTwoFactor(user: UserRow): void {
    const { db } = this.#ctx;
    tx(db, () => {
      db.prepare('UPDATE users SET totp_secret = NULL, totp_enabled_at = NULL, totp_last_step = NULL WHERE id = ?').run(user.id);
      db.prepare('DELETE FROM recovery_codes WHERE user_id = ?').run(user.id);
    });
  }

  /** Removes what is no longer needed. Runs once an hour. */
  cleanUp(): void {
    const now = isoNow(this.#ctx.clock);
    for (const [table, column] of [['sessions', 'expires_at'], ['email_tokens', 'expires_at'], ['invites', 'expires_at'], ['throttle', 'reset_at']]) {
      this.#ctx.db.prepare(`DELETE FROM ${table} WHERE ${column} <= ?`).run(now);
    }
  }
}

const EMAIL_TAKEN = () => new AppError(409, 'email_taken', say`There is already an account with this email address.`, { email: say`Already in use.` });
const LINK_EXPIRED = () => new AppError(410, 'link_expired', say`This link has expired or was already used. Ask for a new one.`);

function describeDevice(agent: string | null): string {
  if (!agent) return say`Unknown device`;
  const browser = /Edg\//.test(agent) ? 'Edge' : /OPR\//.test(agent) ? 'Opera' : /Firefox\//.test(agent) ? 'Firefox' : /Chrome\//.test(agent) ? 'Chrome' : /Safari\//.test(agent) ? 'Safari' : say`Browser`;
  const system = /Windows/.test(agent) ? 'Windows' : /iPhone|iPad/.test(agent) ? 'iOS' : /Android/.test(agent) ? 'Android' : /Mac OS X/.test(agent) ? 'macOS' : /Linux/.test(agent) ? 'Linux' : say`unknown system`;
  return say`${browser} on ${system}`;
}
