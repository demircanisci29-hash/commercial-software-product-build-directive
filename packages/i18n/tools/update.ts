/**
 * Brings the dictionaries in line with the program: `npm run texts`. New texts are added without a translation, unused
 * ones are removed, and the order follows the source. The tests fail until every new text is translated.
 *
 * Translations can also be handed in as a JSON file: `npm run texts -- tr new.json` with {"English text": "translation"}.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { collect, ROOT } from './collect.ts';

const quote = (text: string): string => (text.includes("'") ? (text.includes('"') ? `\`${text.replace(/[\\`]/g, '\\$&')}\`` : `"${text}"`) : `'${text}'`);
const [handedIn, file] = process.argv.slice(2);

const { texts } = collect();
for (const language of ['de', 'fr', 'nl', 'tr']) {
  const path = join(ROOT, 'packages/i18n/src/dictionaries', `${language}.ts`);
  const before = ((await import(pathToFileURL(path).href)) as Record<string, Record<string, string>>)[language] ?? {};
  const added = language === handedIn && file ? (JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>) : {};
  const known = { ...before, ...added };
  let source = '';
  let section = '';
  const missing: string[] = [];
  for (const { key, places, english } of texts.values()) {
    const place = (places[0] ?? '').split(':')[0]?.replace(/^(apps|packages)\//, '') ?? '';
    if (place !== section) source += `  // ${(section = place)}\n`;
    const translation = known[key] ?? '';
    if (!translation) missing.push(english ? `${key} (${english})` : key);
    source += `  ${quote(key)}: ${quote(translation)},\n`;
  }
  writeFileSync(path, `export const ${language}: Record<string, string> = {\n${source}};\n`);
  const unused = Object.keys(known).filter((key) => !texts.has(key));
  console.log(`${language}: ${texts.size} texts, ${missing.length} without translation, ${unused.length} removed`);
  for (const key of missing) console.log(`   ${JSON.stringify(key)}`);
}
