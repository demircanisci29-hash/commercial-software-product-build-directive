import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { MIGRATIONS_DIR } from '../paths.ts';
import type { Db } from './connection.ts';

export interface Applied {
  name: string;
}

/**
 * Applies every migration that has not run yet, in order, each in its own transaction. A migration that already ran
 * must never be edited, so its checksum is compared.
 */
export function migrate(db: Db, folder = MIGRATIONS_DIR): Applied[] {
  db.exec('CREATE TABLE IF NOT EXISTS migrations (name TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at TEXT NOT NULL) STRICT');
  const done = new Map(
    (db.prepare('SELECT name, checksum FROM migrations').all() as { name: string; checksum: string }[]).map((m) => [m.name, m.checksum]),
  );
  const files = readdirSync(folder).filter((f) => /^\d{4}_[\w-]+\.sql$/.test(f)).sort();
  const applied: Applied[] = [];
  for (const name of files) {
    const sql = readFileSync(join(folder, name), 'utf8').replace(/\r\n/g, '\n');
    const checksum = createHash('sha256').update(sql).digest('hex');
    const known = done.get(name);
    if (known !== undefined) {
      if (known !== checksum) throw new Error(`Migration ${name} was changed after it ran. Restore it and add a new migration instead.`);
      continue;
    }
    db.transaction(() => {
      db.exec(sql);
      db.prepare('INSERT INTO migrations (name, checksum, applied_at) VALUES (?, ?, ?)').run(name, checksum, new Date().toISOString());
    }).immediate();
    applied.push({ name });
  }
  const missing = [...done.keys()].filter((name) => !files.includes(name));
  if (missing.length > 0) throw new Error(`The database is newer than this version of Obelus. Unknown migrations: ${missing.join(', ')}`);
  return applied;
}
