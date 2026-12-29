import { readdir, stat } from 'node:fs/promises';
import { extname, join } from 'node:path';

const KINDS = new Set(['.xml', '.pdf', '.zip', '.p7m']);

export interface FoundFile {
  path: string;
  size: number;
  /** When the file was last changed, in milliseconds. */
  changed: number;
}

/** Every file that could be an invoice, in the folder and all folders inside it, oldest first. */
export async function listFiles(folder: string): Promise<FoundFile[]> {
  const files: FoundFile[] = [];
  for (const entry of await readdir(folder, { recursive: true, withFileTypes: true })) {
    // Programs leave hidden and half-written files behind, which start with a dot or "~$".
    if (!entry.isFile() || /^(\.|~\$)/.test(entry.name) || !KINDS.has(extname(entry.name).toLowerCase())) continue;
    const path = join(entry.parentPath, entry.name);
    try {
      const { size, mtimeMs } = await stat(path);
      if (size > 0) files.push({ path, size, changed: mtimeMs });
    } catch (error) {
      // Someone moved the file between the two calls.
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  return files.sort((a, b) => a.changed - b.changed);
}
