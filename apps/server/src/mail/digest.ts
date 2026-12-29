import { explain, formatFor, fromE4, type Facts, type RuleId, type Weight } from '@obelus/engine';
import type { Context } from '../context.ts';
import { isoNow } from '../lib/time.ts';
import { counted, locale, say, type Language } from '@obelus/i18n';
import { inLanguage } from '../lib/language.ts';
import { weeklyDigest } from './templates.ts';

/** Sends the weekly summary on Monday morning, to people who want it, when something new was found. */
export async function sendDigests(ctx: Context): Promise<number> {
  const now = ctx.clock.now();
  if (now.getUTCDay() !== 1 || now.getUTCHours() < 6) return 0;
  const startOfDay = `${isoNow(ctx.clock).slice(0, 10)}T00:00:00.000Z`;
  const due = ctx.db
    .prepare('SELECT id, name, last_digest_at FROM workspaces WHERE is_sample = 0 AND (last_digest_at IS NULL OR last_digest_at < ?)')
    .all(startOfDay) as { id: string; name: string; last_digest_at: string | null }[];
  let sent = 0;
  for (const workspace of due) {
    // Mark it first: a crash halfway must not lead to the same mail twice.
    ctx.db.prepare('UPDATE workspaces SET last_digest_at = ? WHERE id = ?').run(isoNow(ctx.clock), workspace.id);
    const fresh = ctx.db.prepare("SELECT COUNT(*) AS n FROM marks WHERE workspace_id = ? AND status = 'open' AND created_at > ?").get(workspace.id, workspace.last_digest_at ?? '') as { n: number };
    if (fresh.n === 0) continue;
    const top = ctx.db
      .prepare(
        `SELECT m.rule, m.weight, m.facts, m.impact_e4, m.currency, s.name FROM marks m JOIN suppliers s ON s.id = m.supplier_id
         WHERE m.workspace_id = ? AND m.status = 'open' ORDER BY (m.weight = 'alert') DESC, m.impact_e4 DESC LIMIT 6`,
      )
      .all(workspace.id) as { rule: RuleId; weight: Weight; facts: string; impact_e4: number; currency: string; name: string }[];
    const message = (to: string) => {
      const f = formatFor(locale());
      const rows = top.map((m): [string, string] => {
        const impact = fromE4(m.impact_e4).toFixed(2);
        const { title } = explain({ rule: m.rule, weight: m.weight, facts: JSON.parse(m.facts) as Facts, impact, currency: m.currency }, f);
        return [`${m.name}: ${title}`, m.weight === 'alert' ? say`Check first` : f.money(impact, m.currency)];
      });
      return weeklyDigest(to, workspace.name, { heading: say`${counted(fresh.n, 'new mark')} on your supplier invoices`, rows }, `${ctx.config.publicUrl}/app/w/${workspace.id}/marks`);
    };
    const people = ctx.db
      .prepare('SELECT u.email, u.language FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.workspace_id = ? AND m.digest = 1 AND u.email_verified_at IS NOT NULL')
      .all(workspace.id) as { email: string; language: Language }[];
    for (const { email, language } of people) {
      try {
        await ctx.mailer.send(inLanguage(language, () => message(email)));
        sent += 1;
      } catch (error) {
        ctx.log.error({ err: error, workspaceId: workspace.id }, 'Could not send a weekly summary.');
      }
    }
  }
  return sent;
}
