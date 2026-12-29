import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { NOTES } from './notes.ts';

/** Compares the controls that appeared with those that were used. */
export default function after(): void {
  if (!existsSync(NOTES)) return;
  const seen = new Set<string>();
  const used = new Set<string>();
  for (const file of readdirSync(NOTES).filter((f) => f.endsWith('.log'))) {
    for (const line of readFileSync(join(NOTES, file), 'utf8').split('\n').filter(Boolean)) (line.startsWith('used') ? used : seen).add(line.slice(5));
  }
  const all = new Set([...seen, ...used]);
  const untouched = [...all].filter((name) => !used.has(name)).sort();
  writeFileSync(join(NOTES, 'controls.txt'), [`${used.size} of ${all.size} controls were used.`, '', 'Not used:', ...untouched, '', 'Used:', ...[...used].sort()].join('\n'));
  console.log(`\nControls used: ${used.size} of ${all.size}.${untouched.length > 0 ? ` Not used:\n${untouched.map((n) => `  ${n}`).join('\n')}` : ''}`);
}
