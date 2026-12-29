import { normaliseName, type Party } from '@obelus/engine';
import type { Context } from '../context.ts';
import { newId } from '../lib/ids.ts';
import { isoNow } from '../lib/time.ts';
import { say } from '@obelus/i18n';

type IdentityKind = 'vat' | 'legal' | 'tax' | 'endpoint' | 'name';

/** Company forms say nothing about who a supplier is, and are often left out. */
const COMPANY_FORMS =
  /\b(gmbh|mbh|co|kg|ag|ug|ohg|ek|e k|sarl|sas|sa|eurl|bv|b v|nv|n v|bvba|srl|s r l|spa|s p a|sl|s l|ltd|limited|plc|llc|inc|sp z o o|sp|z o o|as|a s|ltd sti|san|tic|ve|und|and|et|en)\b/g;

const nameKey = (name: string): string => {
  const plain = normaliseName(name);
  const short = plain.replace(COMPANY_FORMS, ' ').replace(/\s+/g, ' ').trim();
  return short || plain;
};

function identities(party: Party): [IdentityKind, string][] {
  const list: [IdentityKind, string | null][] = [
    ['vat', party.vatId],
    ['legal', party.legalId],
    ['tax', party.taxId],
    ['endpoint', party.endpoint?.toUpperCase() ?? null],
    ['name', nameKey(party.name) || null],
  ];
  return list.filter((entry): entry is [IdentityKind, string] => entry[1] !== null);
}

/**
 * Finds the supplier an invoice came from, or creates one. Numbers issued by an authority decide. A name only counts
 * when the numbers do not contradict it, because two companies can share a name.
 */
export function matchSupplier(ctx: Pick<Context, 'db' | 'clock'>, workspaceId: string, party: Party): { id: string; created: boolean } {
  const { db, clock } = ctx;
  const known = identities(party);
  const find = db.prepare('SELECT i.supplier_id AS id, s.vat_id FROM supplier_identities i JOIN suppliers s ON s.id = i.supplier_id WHERE i.workspace_id = ? AND i.kind = ? AND i.value = ?');
  let supplierId: string | null = null;
  for (const [kind, value] of known) {
    const hit = find.get(workspaceId, kind, value) as { id: string; vat_id: string | null } | undefined;
    if (!hit) continue;
    if (kind === 'name' && party.vatId && hit.vat_id && hit.vat_id !== party.vatId) continue;
    supplierId = hit.id;
    break;
  }

  const created = supplierId === null;
  if (supplierId === null) {
    supplierId = newId('sup');
    db.prepare('INSERT INTO suppliers (id, workspace_id, name, vat_id, country, email, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
      supplierId,
      workspaceId,
      party.name || party.vatId || say`Unnamed supplier`,
      party.vatId,
      party.country,
      party.email,
      isoNow(clock),
    );
  } else {
    db.prepare('UPDATE suppliers SET vat_id = COALESCE(vat_id, ?), country = COALESCE(country, ?), email = COALESCE(email, ?) WHERE id = ?').run(
      party.vatId,
      party.country,
      party.email,
      supplierId,
    );
  }
  const remember = db.prepare('INSERT OR IGNORE INTO supplier_identities (workspace_id, kind, value, supplier_id) VALUES (?, ?, ?, ?)');
  for (const [kind, value] of known) remember.run(workspaceId, kind, value, supplierId);
  return { id: supplierId, created };
}
