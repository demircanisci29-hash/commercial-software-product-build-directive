import { zipSync, strToU8 } from 'fflate';
import { RULES, explain, formatFor, fromE4, type Facts, type RuleId, type Weight } from '@obelus/engine';
import { locale, say, sayLater } from '@obelus/i18n';
import type { Context } from '../context.ts';
import type { WorkspaceRow } from '../auth/guard.ts';
import { toCsv } from '../lib/csv.ts';

type Row = Record<string, string | number | null>;
const money = (e4: unknown) => fromE4(Number(e4 ?? 0)).toFixed(2);

/** Everything we hold about a company: tables for a spreadsheet, plus the original invoice files. */
export function exportWorkspace(ctx: Context, workspace: WorkspaceRow): Uint8Array {
  const { db, files } = ctx;
  const all = (sql: string) => db.prepare(sql).all({ id: workspace.id }) as Row[];
  const archive: Record<string, Uint8Array> = {};
  const f = formatFor(locale());

  const invoices = all('SELECT i.*, s.name AS supplier FROM invoices i JOIN suppliers s ON s.id = i.supplier_id WHERE i.workspace_id = @id ORDER BY i.issue_date, i.number');
  archive['invoices.csv'] = strToU8(
    toCsv(
      [say`Supplier`, say`Type`, say`Number`, say`Issued`, say`Due`, say`Currency`, say`Net`, say`VAT`, say`To pay`, say`Lines`],
      invoices.map((r) => [r['supplier'], r['kind'] === 'invoice' ? say`Invoice` : say`Credit note`, r['number'], r['issue_date'], r['due_date'], r['currency'], money(r['net_e4']), money(r['tax_e4']), money(r['payable_e4']), r['line_count']] as (string | number | null)[]),
    ),
  );
  archive['invoices.json'] = strToU8(JSON.stringify(invoices.map((r) => JSON.parse(String(r['content'])) as unknown), null, 1));

  archive['marks.csv'] = strToU8(marksCsv(ctx, workspace.id));
  archive['claims.csv'] = strToU8(
    toCsv(
      [say`Reference`, say`Supplier`, say`Status`, say`Currency`, say`Claimed`, say`Credited`, say`Sent`, say`Deadline`],
      all(
        `SELECT c.*, s.name AS supplier, (SELECT SUM(impact_e4) FROM marks m WHERE m.claim_id = c.id) AS total, (SELECT SUM(amount_e4) FROM claim_credits k WHERE k.claim_id = c.id) AS credited
         FROM claims c JOIN suppliers s ON s.id = c.supplier_id WHERE c.workspace_id = @id ORDER BY c.reference`,
      ).map((r) => [r['reference'], r['supplier'], r['status'], r['currency'], money(r['total']), money(r['credited']), r['sent_on'], r['deadline']] as (string | null)[]),
    ),
  );
  archive['agreed-prices.csv'] = strToU8(
    toCsv(
      [say`Supplier`, say`List`, say`Code`, say`GTIN`, say`Name`, say`Price`, say`Per`, say`Unit`, say`From quantity`, say`Currency`, say`Valid from`, say`Valid to`],
      all(
        `SELECT p.*, s.name AS supplier, l.name AS list FROM agreed_prices p JOIN suppliers s ON s.id = p.supplier_id JOIN price_lists l ON l.id = p.price_list_id
         WHERE s.workspace_id = @id ORDER BY s.name, p.name, p.valid_from`,
      ).map((r) => [r['supplier'], r['list'], r['code'], r['gtin'], r['name'], r['price'], r['per'], r['unit'], r['min_quantity'], r['currency'], r['valid_from'], r['valid_to']] as (string | null)[]),
    ),
  );
  archive['suppliers.csv'] = strToU8(
    toCsv(
      [say`Name`, say`VAT number`, say`Country`, say`Email`, say`Payment days`, say`Discount %`, say`Notes`],
      all('SELECT * FROM suppliers WHERE workspace_id = @id ORDER BY name').map((r) => [r['name'], r['vat_id'], r['country'], r['email'], r['payment_days'], r['discount_percent'], r['notes']] as (string | number | null)[]),
    ),
  );
  archive['activity.csv'] = strToU8(
    toCsv(
      [say`When`, say`Who`, say`What`, say`Details`],
      all('SELECT a.*, u.name FROM activity a LEFT JOIN users u ON u.id = a.user_id WHERE a.workspace_id = @id ORDER BY a.id').map((r) => [r['created_at'], r['name'], r['action'], r['details']] as (string | null)[]),
    ),
  );
  const names = new Set<string>();
  for (const r of all('SELECT sha256, filename FROM documents WHERE workspace_id = @id')) {
    let name = String(r['filename']).replace(/[^\p{L}\p{N}._ -]/gu, '_');
    if (names.has(name)) name = `${String(r['sha256']).slice(0, 8)}_${name}`;
    names.add(name);
    archive[`files/${name}`] = files.get(workspace.id, String(r['sha256']));
  }
  // The invoice files are mostly small XML, so light compression is a good trade.
  return zipSync(archive, { level: 3 });

  function marksCsv(context: Context, id: string): string {
    const rows = context.db
      .prepare(
        `SELECT m.*, s.name AS supplier, i.number, i.issue_date, c.reference FROM marks m JOIN suppliers s ON s.id = m.supplier_id JOIN invoices i ON i.id = m.invoice_id
         LEFT JOIN claims c ON c.id = m.claim_id WHERE m.workspace_id = ? ORDER BY i.issue_date, i.number, m.line`,
      )
      .all(id) as Row[];
    return toCsv(
      [say`Supplier`, say`Invoice`, say`Date`, say`Item`, say`Kind`, say`What`, say`Explanation`, say`Amount`, say`Currency`, say`Status`, say`Claim`, say`Note`],
      rows.map((r) => {
        const text = explain(
          { rule: r['rule'] as RuleId, weight: r['weight'] as Weight, facts: JSON.parse(String(r['facts'])) as Facts, impact: money(r['impact_e4']), currency: String(r['currency']) },
          f,
        );
        return [r['supplier'], r['number'], r['issue_date'], r['item_name'], sayLater(RULES[r['rule'] as RuleId].label), text.title, text.detail, money(r['impact_e4']), r['currency'], r['status'], r['reference'], r['note'] ? sayLater(String(r['note'])) : null] as (string | null)[];
      }),
    );
  }
}
