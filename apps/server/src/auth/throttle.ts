import type { Context } from '../context.ts';
import { AppError } from '../lib/errors.ts';
import { isoAfter, isoNow } from '../lib/time.ts';
import { counted, say } from '@obelus/i18n';

/** Counts attempts per key, such as one email address, and refuses once there are too many. Survives a restart. */
export class Throttle {
  readonly #ctx: Context;
  constructor(ctx: Context) {
    this.#ctx = ctx;
  }

  /** Throws when the limit was reached. Call `hit` for each attempt that should count. */
  check(key: string, limit: number): void {
    const row = this.#ctx.db.prepare('SELECT hits, reset_at FROM throttle WHERE key = ? AND reset_at > ?').get(key, isoNow(this.#ctx.clock)) as
      | { hits: number; reset_at: string }
      | undefined;
    if (row && row.hits >= limit) {
      const minutes = Math.max(1, Math.ceil((Date.parse(row.reset_at) - this.#ctx.clock.now().getTime()) / 60_000));
      throw new AppError(429, 'too_many_attempts', say`Too many attempts. Try again in ${counted(minutes, 'minute')}.`);
    }
  }

  hit(key: string, windowMs: number): void {
    const now = isoNow(this.#ctx.clock);
    this.#ctx.db
      .prepare(
        `INSERT INTO throttle (key, hits, reset_at) VALUES (@key, 1, @reset)
         ON CONFLICT (key) DO UPDATE SET hits = CASE WHEN reset_at > @now THEN hits + 1 ELSE 1 END,
                                         reset_at = CASE WHEN reset_at > @now THEN reset_at ELSE @reset END`,
      )
      .run({ key, now, reset: isoAfter(this.#ctx.clock, windowMs) });
  }

  clear(key: string): void {
    this.#ctx.db.prepare('DELETE FROM throttle WHERE key = ?').run(key);
  }
}
