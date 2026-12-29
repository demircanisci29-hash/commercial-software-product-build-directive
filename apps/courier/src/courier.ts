import { watch } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import type { ImportOutcome } from '@obelus/shared';
import { listFiles, type FoundFile } from './folder.ts';
import { KeyRefused, TryLater, type Outgoing, type Server } from './server.ts';
import type { Store } from './store.ts';

const MB = 1024 * 1024;
const LARGEST_FILE = 25 * MB;
const PER_REQUEST = { files: 10, bytes: 30 * MB };
const MINUTE = 60_000;

const SIGNS: Record<ImportOutcome, string> = { imported: '+', duplicate: '=', failed: '!', limit: '!' };

export interface CourierOptions {
  server: Server;
  companyId: string;
  folders: string[];
  store: Store;
  say: (line: string) => void;
  /** A file must stay unchanged for this long, because it may still be copying. */
  settle?: number;
}

/** What to do after a look: wait this long, unless something changes in the folder. */
export interface Rest {
  ms: number;
  /** False while Obelus is unreachable or the plan is used up. New files do not help then. */
  wakeable: boolean;
}

/** Looks for new files and sends them. Never changes, moves or deletes a file. */
export class Courier {
  readonly #options: Required<CourierOptions>;
  readonly #scope: string;
  readonly #seen = new Map<string, FoundFile & { since: number }>();
  readonly #lost = new Set<string>();
  #failures = 0;

  constructor(options: CourierOptions) {
    this.#options = { settle: 2_000, ...options };
    this.#scope = `${options.server.address}#${options.companyId}`;
  }

  /** One round through all folders. */
  async look(): Promise<Rest> {
    const { folders, settle } = this.#options;
    const ready: FoundFile[] = [];
    let settling = false;
    for (const folder of folders) {
      for (const file of await this.#list(folder)) {
        const state = this.#stateOf(file);
        if (state === 'ready') ready.push(file);
        else if (state === 'settling') settling = true;
      }
    }
    try {
      for (const batch of inBatches(ready)) {
        const full = await this.#send(batch);
        if (full) return { ms: 60 * MINUTE, wakeable: false };
      }
    } catch (error) {
      if (!(error instanceof TryLater)) throw error;
      // Wait 5 seconds, then 10, 20 and so on, up to 5 minutes.
      const ms = error.seconds === null ? Math.min(5_000 * 2 ** this.#failures, 5 * MINUTE) : error.seconds * 1_000;
      if (this.#failures === 0) this.#options.say(`${error.message} Trying again until it works.`);
      this.#failures++;
      return { ms, wakeable: false };
    }
    return settling ? { ms: settle, wakeable: false } : { ms: 30_000, wakeable: true };
  }

  /** Keeps looking until it is told to stop. */
  async run(signal: AbortSignal): Promise<void> {
    let wake = () => {};
    for (const folder of this.#options.folders) {
      try {
        const watcher = watch(folder, { recursive: true, signal }, () => wake());
        // Network drives often cannot be watched. The regular look every half minute covers them.
        watcher.on('error', () => watcher.close());
      } catch {
        // Same as above: the regular look is enough.
      }
    }
    while (!signal.aborted) {
      const rest = await this.look();
      const nap = new AbortController();
      wake = rest.wakeable ? () => nap.abort() : () => {};
      await pause(rest.ms, undefined, { signal: AbortSignal.any([signal, nap.signal]) }).catch(() => {});
    }
  }

  async #list(folder: string): Promise<FoundFile[]> {
    try {
      const files = await listFiles(folder);
      if (this.#lost.delete(folder)) this.#options.say(`${folder} is back.`);
      return files;
    } catch {
      if (!this.#lost.has(folder)) this.#options.say(`${folder} cannot be opened. Trying again until it is back.`);
      this.#lost.add(folder);
      return [];
    }
  }

  #stateOf(file: FoundFile): 'sent' | 'settling' | 'ready' {
    if (this.#options.store.wasSent(this.#scope, file)) return 'sent';
    const before = this.#seen.get(file.path);
    if (before && before.size === file.size && before.changed === file.changed) return Date.now() - before.since >= this.#options.settle ? 'ready' : 'settling';
    this.#seen.set(file.path, { ...file, since: Date.now() });
    return 'settling';
  }

  /** Sends some files. The answer is true when the plan has no room left. */
  async #send(batch: FoundFile[]): Promise<boolean> {
    const { server, store, say } = this.#options;
    const outgoing: Outgoing[] = [];
    const read: FoundFile[] = [];
    for (const file of batch) {
      if (file.size > LARGEST_FILE) {
        say(`! ${basename(file.path)}: larger than 25 MB, so it was left out.`);
        store.markSent(this.#scope, [file]);
        continue;
      }
      try {
        outgoing.push({ name: basename(file.path), bytes: await readFile(file.path) });
        read.push(file);
      } catch {
        // Still open in another program, or already moved. The next look decides.
        this.#seen.delete(file.path);
      }
    }
    if (outgoing.length === 0) return false;
    const result = await server.send(outgoing);
    if (this.#failures > 0) say('Obelus answers again.');
    this.#failures = 0;
    for (const file of result.files) {
      const what = file.label ? `${file.filename}: ${file.label}` : file.filename;
      say(`${SIGNS[file.outcome]} ${what}${file.message ? `. ${file.message}` : ''}`);
    }
    if (result.files.some((file) => file.outcome === 'limit')) {
      // Nothing is marked as sent. Obelus recognises the files it already took.
      say('Your plan’s invoices for this month are used up. The rest is sent as soon as there is room again.');
      return true;
    }
    store.markSent(this.#scope, read);
    return false;
  }
}

function* inBatches(files: FoundFile[]): Generator<FoundFile[]> {
  let batch: FoundFile[] = [];
  let bytes = 0;
  for (const file of files) {
    if (batch.length > 0 && (batch.length === PER_REQUEST.files || bytes + file.size > PER_REQUEST.bytes)) {
      yield batch;
      batch = [];
      bytes = 0;
    }
    batch.push(file);
    bytes += file.size;
  }
  if (batch.length > 0) yield batch;
}

export { KeyRefused };
