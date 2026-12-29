import { copyFileSync, cpSync, existsSync, linkSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import Database from 'better-sqlite3';
import { ConfigError } from '../config.ts';
import type { Db } from './connection.ts';

const NAME = /^\d{4}-\d{2}-\d{2}_\d{6}$/;

export interface Backup {
  folder: string;
  files: number;
  removed: string[];
}

/**
 * Copies the database and the original files into a new folder that can be used as DATA_DIR right away. The server may
 * keep running. Files that were already in the previous backup are linked instead of copied, so a daily backup needs
 * little space.
 */
export async function backUp(db: Db, dataDir: string, target: string, keep: number, now = new Date()): Promise<Backup> {
  mkdirSync(target, { recursive: true });
  const older = readdirSync(target).filter((name) => NAME.test(name)).sort();
  const name = stamp(now);
  const folder = join(target, name);
  if (existsSync(folder)) throw new Error(`There is already a backup in ${folder}`);

  // The final name appears only when everything is in place, so half a backup is never mistaken for a whole one.
  const unfinished = `${folder}.unfinished`;
  rmSync(unfinished, { recursive: true, force: true });
  mkdirSync(join(unfinished, 'files'), { recursive: true });
  // First the database, then the files: every file the copied database knows about exists by then.
  await db.backup(join(unfinished, 'obelus.db'));
  const previous = older.at(-1);
  const source = join(dataDir, 'files');
  let files = 0;
  for (const entry of existsSync(source) ? readdirSync(source, { recursive: true, withFileTypes: true }) : []) {
    if (!entry.isFile()) continue;
    const from = join(entry.parentPath, entry.name);
    const part = from.slice(source.length + 1);
    const to = join(unfinished, 'files', part);
    mkdirSync(dirname(to), { recursive: true });
    const same = previous ? join(target, previous, 'files', part) : null;
    try {
      copyOrLink(same && existsSync(same) ? same : null, from, to);
      files++;
    } catch (error) {
      // A company was deleted while the backup ran.
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  renameSync(unfinished, folder);

  const removed = older.slice(0, Math.max(0, older.length + 1 - keep));
  for (const old of removed) rmSync(join(target, old), { recursive: true });
  return { folder, files, removed };
}

const stamp = (now: Date): string => now.toISOString().slice(0, 19).replace('T', '_').replaceAll(':', '');

/**
 * Puts a backup in the place of the current data. Nothing is deleted: what was there is moved into a folder next to it.
 * Returns that folder, or null when there was no data before.
 */
export function restore(from: string, dataDir: string, now = new Date()): string | null {
  const source = join(from, 'obelus.db');
  if (!existsSync(source)) throw new ConfigError(`There is no backup in ${from}. Choose the folder that contains obelus.db.`);
  if (!isHealthy(source)) throw new ConfigError(`The database in ${from} is damaged. Use an older backup.`);

  const current = join(dataDir, 'obelus.db');
  let aside: string | null = null;
  if (existsSync(current)) {
    const db = new Database(current, { timeout: 1000 });
    try {
      // This needs the database for itself, so it fails while the server has it open. It also leaves a single file.
      db.pragma('journal_mode = DELETE');
    } catch {
      throw new ConfigError('Obelus is still running with this data. Stop it first.');
    } finally {
      db.close();
    }
    aside = join(dataDir, `before-restore_${stamp(now)}`);
    mkdirSync(aside);
    renameSync(current, join(aside, 'obelus.db'));
    if (existsSync(join(dataDir, 'files'))) renameSync(join(dataDir, 'files'), join(aside, 'files'));
  }
  mkdirSync(join(dataDir, 'files'), { recursive: true });
  if (existsSync(join(from, 'files'))) cpSync(join(from, 'files'), join(dataDir, 'files'), { recursive: true });
  copyFileSync(source, current);
  return aside;
}

function isHealthy(path: string): boolean {
  const db = new Database(path, { readonly: true });
  try {
    return db.pragma('quick_check', { simple: true }) === 'ok';
  } catch {
    // Not a database at all.
    return false;
  } finally {
    db.close();
  }
}

function copyOrLink(existing: string | null, from: string, to: string): void {
  if (existing) {
    try {
      linkSync(existing, to);
      return;
    } catch {
      // Not every drive supports links, for example a USB stick.
    }
  }
  copyFileSync(from, to);
}
