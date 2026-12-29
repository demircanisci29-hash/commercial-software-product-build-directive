/** Writes the invoices and price lists of the sample company as files, to try an import or the folder watcher. */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sampleSet } from '@obelus/samples';

const target = process.argv[2] ?? fileURLToPath(new URL('../samples', import.meta.url));
const set = sampleSet(new Date().toISOString().slice(0, 10));
mkdirSync(join(target, 'invoices'), { recursive: true });
for (const file of set.files) writeFileSync(join(target, 'invoices', file.name), file.xml);
for (const list of [set.priceList, set.coffeePriceList]) writeFileSync(join(target, `${list.name}.csv`), list.csv);
console.log(`Wrote ${set.files.length} invoices and the price lists to ${target}`);
