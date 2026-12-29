import Database from 'better-sqlite3';
import { join } from 'node:path';
import type { Invoice } from '@obelus/engine';
import { wordsOf } from '../invoices/words.ts';

export type Db = Database.Database;

export function openDatabase(dataDir: string): Db {
  return configure(new Database(join(dataDir, 'obelus.db')));
}

export function openMemoryDatabase(): Db {
  return configure(new Database(':memory:'));
}

function configure(db: Db): Db {
  // Write-ahead logging lets people read while an import is writing.
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.pragma('cache_size = -16000'); // 16 MB
  // Used by a migration and by every import, so that old and new invoices are found in the same way.
  db.function('words_of', { deterministic: true }, (content) => wordsOf(JSON.parse(String(content)) as Invoice));
  return db;
}

/** Runs the action in a transaction. Everything is undone when it throws. */
export function tx<T>(db: Db, action: () => T): T {
  return db.inTransaction ? action() : db.transaction(action).immediate();
}
