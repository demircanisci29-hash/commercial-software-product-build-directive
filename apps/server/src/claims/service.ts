import { addDays, buildLetter, dec, fromE4, invoiceNumberKey, languageForCountry, letterText, type Invoice, type Letter, type LetterLanguage } from '@obelus/engine';
import type { ActivityRow, ClaimDetail, ClaimRow, ClaimStatus, MarkRow } from '@obelus/shared';
import type { Context } from '../context.ts';
import type { Access } from '../auth/guard.ts';
import { tx } from '../db/connection.ts';
import { AppError, conflict, notFound } from '../lib/errors.ts';
import { newId } from '../lib/ids.ts';
import { isoNow, today } from '../lib/time.ts';
import { logActivity } from '../lib/activity.ts';
import type { MarkService } from '../marks/service.ts';
import { say } from '@obelus/i18n';

interface RawClaim {
  id: string;
  workspace_id: string;
  supplier_id: string;
  supplier_name: string;
  supplier_email: string | null;
  reference: string;
  status: ClaimStatus;
  currency: string;
  language: LetterLanguage;
  message: string;
  deadline: string;
  sent_on: string | null;
  reminded_on: string | null;
  created_at: string;
  total_e4: number;
  mark_count: number;
  credited_e4: number;
}

const SELECT = `
  SELECT c.*, s.name AS supplier_name, s.email AS supplier_email,
         (SELECT COALESCE(SUM(m.impact_e4), 0) FROM marks m WHERE m.claim_id = c.id) AS total_e4,
         (SELECT COUNT(*) FROM marks m WHERE m.claim_id = c.id) AS mark_count,
         (SELECT COALESCE(SUM(k.amount_e4), 0) FROM claim_credits k WHERE k.claim_id = c.id) AS credited_e4
  FROM claims c JOIN suppliers s ON s.id = c.supplier_id`;

const RESPONSE_DAYS = 14;
const REMINDER_DAYS = 7;

export interface CreditSuggestion {
  claimId: string;
  invoiceId: string;
  number: string;
  date: string;
  amountE4: number;
  currency: string;
  reason: string;
}

export class ClaimService {
  readonly #ctx: Context;
  readonly #marks: MarkService;

  constructor(ctx: Context, marks: MarkService) {
    this.#ctx = ctx;
    this.#marks = marks;
  }

  #toRow(r: RawClaim): ClaimRow {
    return {
      id: r.id,
      reference: r.reference,
      status: r.status,
      supplier: { id: r.supplier_id, name: r.supplier_name },
      currency: r.currency,
      totalE4: r.total_e4,
      creditedE4: r.credited_e4,
      markCount: r.mark_count,
      deadline: r.deadline,
      sentOn: r.sent_on,
      remindedOn: r.reminded_on,
      overdue: r.status === 'sent' && r.deadline < today(this.#ctx.clock),
      createdAt: r.created_at,
    };
  }

  list(workspaceId: string, supplierId?: string): ClaimRow[] {
    const rows = this.#ctx.db
      .prepare(
        `${SELECT} WHERE c.workspace_id = ? ${supplierId ? 'AND c.supplier_id = ?' : ''}
         ORDER BY CASE c.status WHEN 'draft' THEN 0 WHEN 'sent' THEN 1 ELSE 2 END, COALESCE(c.sent_on, c.created_at) DESC, c.reference DESC LIMIT 500`,
      )
      .all(...(supplierId ? [workspaceId, supplierId] : [workspaceId])) as RawClaim[];
    return rows.map((r) => this.#toRow(r));
  }

  #raw(workspaceId: string, id: string): RawClaim {
    const row = this.#ctx.db.prepare(`${SELECT} WHERE c.id = ? AND c.workspace_id = ?`).get(id, workspaceId) as RawClaim | undefined;
    if (!row) throw notFound(say`This claim`);
    return row;
  }

  detail(access: Access, id: string): ClaimDetail {
    const { db } = this.#ctx;
    const raw = this.#raw(access.workspace.id, id);
    const marks = this.#marks.ofClaim(id);
    const letter = this.letter(access, raw, marks);
    const credits = db
      .prepare(
        `SELECT k.id, k.amount_e4, k.note, k.credited_on, k.invoice_id, i.number, u.name AS by_name FROM claim_credits k
         LEFT JOIN invoices i ON i.id = k.invoice_id LEFT JOIN users u ON u.id = k.created_by WHERE k.claim_id = ? ORDER BY k.credited_on, k.rowid`,
      )
      .all(id) as { id: string; amount_e4: number; note: string; credited_on: string; invoice_id: string | null; number: string | null; by_name: string | null }[];
    const history = db
      .prepare('SELECT a.id, a.action, a.details, a.created_at, u.name FROM activity a LEFT JOIN users u ON u.id = a.user_id WHERE a.subject_id = ? ORDER BY a.id DESC LIMIT 50')
      .all(id) as { id: number; action: string; details: string; created_at: string; name: string | null }[];
    return {
      ...this.#toRow(raw),
      supplierEmail: raw.supplier_email,
      language: raw.language,
      message: raw.message,
      marks,
      letter,
      letterText: letterText(letter),
      credits: credits.map((c) => ({
        id: c.id,
        amountE4: c.amount_e4,
        note: c.note,
        creditedOn: c.credited_on,
        creditNote: c.invoice_id && c.number ? { id: c.invoice_id, number: c.number } : null,
        by: c.by_name,
      })),
      suggestions: raw.status === 'sent' || raw.status === 'draft' ? this.suggestions(access.workspace.id, id).map(({ claimId: _claim, currency: _currency, ...s }) => s) : [],
      history: history.map((h): ActivityRow => ({ id: h.id, action: h.action, details: JSON.parse(h.details) as Record<string, string>, by: h.name, at: h.created_at })),
    };
  }

  letter(access: Access, raw: RawClaim, marks: MarkRow[]): Letter {
    const sender = this.#ctx.db.prepare('SELECT name FROM users WHERE id = ?').get(access.userId) as { name: string } | undefined;
    // After the first deadline has passed, the letter turns into a reminder.
    const reminder = raw.status === 'sent' && raw.sent_on !== null && (raw.reminded_on !== null || raw.deadline < today(this.#ctx.clock));
    const deadline = reminder && raw.reminded_on === null ? addDays(today(this.#ctx.clock), REMINDER_DAYS) : raw.deadline;
    return buildLetter({
      language: raw.language,
      reference: raw.reference,
      supplierName: raw.supplier_name,
      senderName: sender?.name ?? '',
      senderCompany: access.workspace.name,
      currency: raw.currency,
      deadline,
      message: raw.message || null,
      sentOn: reminder ? raw.sent_on : null,
      lines: marks.map((m) => ({
        rule: m.rule,
        weight: m.weight,
        invoiceNumber: m.invoice.number,
        invoiceDate: m.invoice.date,
        item: m.itemName,
        itemCode: m.itemCode,
        impact: fromE4(m.impactE4).toFixed(2),
        facts: m.facts,
      })),
    });
  }

  letterFor(access: Access, id: string): { letter: Letter; reference: string } {
    const raw = this.#raw(access.workspace.id, id);
    return { letter: this.letter(access, raw, this.#marks.ofClaim(id)), reference: raw.reference };
  }

  /** Puts marks into the open draft of their supplier, or starts a new one. Returns the claims that were touched. */
  addMarks(access: Access, markIds: string[]): string[] {
    const { db, clock } = this.#ctx;
    const workspaceId = access.workspace.id;
    return tx(db, () => {
      const marks = markIds.map((id) => this.#marks.get(workspaceId, id)).filter((m) => m.status === 'open');
      if (marks.length === 0) throw conflict('nothing_to_claim', say`These marks were already decided.`);
      const claimable = marks.filter((m) => m.weight !== 'alert' && m.impactE4 > 0);
      if (claimable.length === 0) throw new AppError(400, 'no_money', say`These marks are not about money, so there is nothing to claim.`);
      const claims = new Map<string, string>();
      for (const mark of claimable) {
        const group = `${mark.supplier.id}|${mark.currency}`;
        let claimId = claims.get(group);
        if (!claimId) {
          const draft = db.prepare("SELECT id FROM claims WHERE supplier_id = ? AND currency = ? AND status = 'draft' LIMIT 1").get(mark.supplier.id, mark.currency) as { id: string } | undefined;
          claimId = draft?.id ?? this.#create(access, mark.supplier.id, mark.currency);
          claims.set(group, claimId);
        }
        db.prepare("UPDATE marks SET status = 'claimed', claim_id = ?, decided_by = ?, decided_at = ? WHERE id = ?").run(claimId, access.userId, isoNow(clock), mark.id);
      }
      return [...claims.values()];
    });
  }

  #create(access: Access, supplierId: string, currency: string): string {
    const { db, clock } = this.#ctx;
    const { next_claim_number: number } = db.prepare('UPDATE workspaces SET next_claim_number = next_claim_number + 1 WHERE id = ? RETURNING next_claim_number').get(access.workspace.id) as {
      next_claim_number: number;
    };
    const reference = `OB-${String(number - 1).padStart(4, '0')}`;
    const supplier = db.prepare('SELECT name, language, country FROM suppliers WHERE id = ?').get(supplierId) as { name: string; language: LetterLanguage | null; country: string | null };
    const id = newId('clm');
    db.prepare(
      "INSERT INTO claims (id, workspace_id, supplier_id, reference, status, currency, language, deadline, created_by, created_at) VALUES (?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?)",
    ).run(id, access.workspace.id, supplierId, reference, currency, supplier.language ?? languageForCountry(supplier.country), addDays(today(clock), RESPONSE_DAYS), access.userId, isoNow(clock));
    this.#log(access, id, 'claim_created', { reference, supplier: supplier.name });
    return id;
  }

  #log(access: Access, claimId: string, action: string, details: Record<string, string> = {}): void {
    logActivity(this.#ctx, { workspaceId: access.workspace.id, userId: access.userId, action, subjectId: claimId, details });
  }

  update(access: Access, id: string, input: { language?: LetterLanguage | undefined; message?: string | undefined; deadline?: string | undefined }): void {
    const claim = this.#raw(access.workspace.id, id);
    this.#requireStatus(claim, ['draft', 'sent']);
    if (input.deadline && input.deadline < today(this.#ctx.clock)) throw new AppError(422, 'invalid', say`The deadline must not be in the past.`, { deadline: say`Must not be in the past.` });
    this.#ctx.db
      .prepare('UPDATE claims SET language = COALESCE(?, language), message = COALESCE(?, message), deadline = COALESCE(?, deadline) WHERE id = ?')
      .run(input.language ?? null, input.message ?? null, input.deadline ?? null, id);
    // Next time, this supplier gets the same language.
    if (input.language) this.#ctx.db.prepare('UPDATE suppliers SET language = ? WHERE id = ?').run(input.language, claim.supplier_id);
  }

  removeMark(access: Access, id: string, markId: string): { deleted: boolean } {
    const { db } = this.#ctx;
    const claim = this.#raw(access.workspace.id, id);
    this.#requireStatus(claim, ['draft']);
    const result = tx(db, () => {
      const changed = db.prepare("UPDATE marks SET status = 'open', claim_id = NULL, decided_by = NULL, decided_at = NULL WHERE id = ? AND claim_id = ?").run(markId, id);
      if (changed.changes === 0) throw notFound(say`This mark`);
      // An empty draft is of no use to anyone.
      const { n } = db.prepare('SELECT COUNT(*) AS n FROM marks WHERE claim_id = ?').get(id) as { n: number };
      if (n === 0) db.prepare('DELETE FROM claims WHERE id = ?').run(id);
      return { deleted: n === 0 };
    });
    // Prices or terms may have changed while the mark was in the claim.
    this.#ctx.audits.audit(claim.supplier_id);
    return result;
  }

  /** Deletes a draft and puts its marks back in the queue. */
  discard(access: Access, id: string): void {
    const { db } = this.#ctx;
    const claim = this.#raw(access.workspace.id, id);
    this.#requireStatus(claim, ['draft']);
    tx(db, () => {
      db.prepare("UPDATE marks SET status = 'open', claim_id = NULL, decided_by = NULL, decided_at = NULL WHERE claim_id = ?").run(id);
      db.prepare('DELETE FROM claims WHERE id = ?').run(id);
    });
    this.#ctx.audits.audit(claim.supplier_id);
  }

  markSent(access: Access, id: string): void {
    const claim = this.#raw(access.workspace.id, id);
    this.#requireStatus(claim, ['draft']);
    this.#ctx.db.prepare("UPDATE claims SET status = 'sent', sent_on = ? WHERE id = ?").run(today(this.#ctx.clock), id);
    this.#log(access, id, 'claim_sent', { reference: claim.reference, supplier: claim.supplier_name });
  }

  markReminded(access: Access, id: string): void {
    const claim = this.#raw(access.workspace.id, id);
    this.#requireStatus(claim, ['sent']);
    const date = today(this.#ctx.clock);
    this.#ctx.db.prepare('UPDATE claims SET reminded_on = ?, deadline = ? WHERE id = ?').run(date, addDays(date, REMINDER_DAYS), id);
    this.#log(access, id, 'claim_reminded', { reference: claim.reference, supplier: claim.supplier_name });
  }

  /** Records money that came back. The claim is settled once everything was credited. */
  addCredit(access: Access, id: string, input: { amountE4: number; invoiceId?: string | undefined; note: string; creditedOn: string }): void {
    const { db, clock } = this.#ctx;
    const claim = this.#raw(access.workspace.id, id);
    this.#requireStatus(claim, ['draft', 'sent']);
    tx(db, () => {
      if (input.invoiceId) {
        const creditNote = db.prepare("SELECT 1 FROM invoices WHERE id = ? AND supplier_id = ? AND kind = 'credit_note'").get(input.invoiceId, claim.supplier_id);
        if (!creditNote) throw notFound(say`This credit note`);
        if (db.prepare('SELECT 1 FROM claim_credits WHERE invoice_id = ?').get(input.invoiceId)) throw conflict('already_counted', say`This credit note was already counted towards a claim.`);
      }
      db.prepare('INSERT INTO claim_credits (id, claim_id, invoice_id, amount_e4, note, credited_on, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
        newId('crd'),
        id,
        input.invoiceId ?? null,
        input.amountE4,
        input.note,
        input.creditedOn,
        access.userId,
        isoNow(clock),
      );
      this.#log(access, id, 'claim_credited', { reference: claim.reference, supplier: claim.supplier_name, amount: fromE4(input.amountE4).toFixed(2), currency: claim.currency });
      if (claim.status === 'draft') db.prepare("UPDATE claims SET status = 'sent', sent_on = COALESCE(sent_on, ?) WHERE id = ?").run(today(clock), id);
      if (claim.credited_e4 + input.amountE4 >= claim.total_e4) this.#close(id, 'settled');
    });
  }

  removeCredit(access: Access, id: string, creditId: string): void {
    const { db } = this.#ctx;
    const claim = this.#raw(access.workspace.id, id);
    tx(db, () => {
      if (db.prepare('DELETE FROM claim_credits WHERE id = ? AND claim_id = ?').run(creditId, id).changes === 0) throw notFound(say`This credit`);
      if (claim.status === 'settled') db.prepare("UPDATE claims SET status = 'sent', closed_at = NULL WHERE id = ?").run(id);
      this.#log(access, id, 'claim_credit_removed', { reference: claim.reference, supplier: claim.supplier_name });
    });
  }

  /** Settling accepts what was credited so far. Withdrawing gives the claim up. */
  close(access: Access, id: string, outcome: 'settled' | 'withdrawn'): void {
    const claim = this.#raw(access.workspace.id, id);
    this.#requireStatus(claim, ['sent']);
    this.#close(id, outcome);
    this.#log(access, id, outcome === 'settled' ? 'claim_settled' : 'claim_withdrawn', { reference: claim.reference, supplier: claim.supplier_name });
  }

  #close(id: string, status: 'settled' | 'withdrawn'): void {
    this.#ctx.db.prepare('UPDATE claims SET status = ?, closed_at = ? WHERE id = ?').run(status, isoNow(this.#ctx.clock), id);
  }

  reopen(access: Access, id: string): void {
    const claim = this.#raw(access.workspace.id, id);
    this.#requireStatus(claim, ['settled', 'withdrawn']);
    this.#ctx.db.prepare("UPDATE claims SET status = 'sent', closed_at = NULL WHERE id = ?").run(id);
    this.#log(access, id, 'claim_reopened', { reference: claim.reference, supplier: claim.supplier_name });
  }

  #requireStatus(claim: RawClaim, allowed: ClaimStatus[]): void {
    if (allowed.includes(claim.status)) return;
    const problems: Record<ClaimStatus, () => string> = {
      draft: () => say`This claim is still a draft, so this is not possible.`,
      sent: () => say`This claim is already sent, so this is not possible.`,
      settled: () => say`This claim is settled, so this is not possible.`,
      withdrawn: () => say`This claim is withdrawn, so this is not possible.`,
    };
    throw conflict('wrong_status', problems[claim.status]());
  }

  /** Credit notes that seem to answer an open claim, with the reason why we think so. */
  suggestions(workspaceId: string, claimId?: string): CreditSuggestion[] {
    const { db } = this.#ctx;
    const claims = db
      .prepare(`${SELECT} WHERE c.workspace_id = ? AND c.status IN ('draft', 'sent') ${claimId ? 'AND c.id = ?' : ''}`)
      .all(...(claimId ? [workspaceId, claimId] : [workspaceId])) as RawClaim[];
    if (claims.length === 0) return [];
    const result: CreditSuggestion[] = [];
    const notes = db.prepare(
      `SELECT i.id, i.number, i.issue_date, i.net_e4, i.content FROM invoices i WHERE i.supplier_id = ? AND i.currency = ? AND i.kind = 'credit_note' AND i.issue_date >= ?
         AND NOT EXISTS (SELECT 1 FROM claim_credits k WHERE k.invoice_id = i.id) ORDER BY i.issue_date DESC LIMIT 20`,
    );
    const invoices = db.prepare('SELECT DISTINCT i.number_key, i.issue_date FROM marks m JOIN invoices i ON i.id = m.invoice_id WHERE m.claim_id = ?');
    for (const claim of claims) {
      const claimed = invoices.all(claim.id) as { number_key: string; issue_date: string }[];
      const earliest = claimed.map((c) => c.issue_date).sort()[0] ?? claim.created_at.slice(0, 10);
      const outstanding = claim.total_e4 - claim.credited_e4;
      for (const note of notes.all(claim.supplier_id, claim.currency, earliest) as { id: string; number: string; issue_date: string; net_e4: number; content: string }[]) {
        const content = JSON.parse(note.content) as Invoice;
        const amount = Math.abs(note.net_e4);
        if (amount === 0) continue;
        const words = [content.orderRef, content.paymentTerms, ...content.notes, ...content.lines.map((l) => `${l.name} ${l.note ?? ''}`)].join(' ').toUpperCase();
        const refersToInvoice = content.corrects.find((c) => claimed.some((k) => k.number_key === invoiceNumberKey(c.number)));
        const reason = words.includes(claim.reference)
          ? say`It mentions ${claim.reference}`
          : Math.abs(amount - outstanding) <= 500 // five cents, for rounding
            ? say`The amount matches what is still open`
            : refersToInvoice
              ? say`It corrects invoice ${refersToInvoice.number} from this claim`
              : null;
        if (reason) result.push({ claimId: claim.id, invoiceId: note.id, number: note.number, date: note.issue_date, amountE4: amount, currency: claim.currency, reason });
      }
    }
    return result;
  }

  /** Open claims whose deadline has passed. */
  overdue(workspaceId: string): ClaimRow[] {
    return this.list(workspaceId).filter((c) => c.overdue);
  }
}

export const amountText = (e4: number): string => dec(fromE4(e4)).toFixed(2);
