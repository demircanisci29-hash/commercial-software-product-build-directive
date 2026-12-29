import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { FoundFile } from './folder.ts';

/** Where programs keep their settings on this system. */
export function defaultHome(env: NodeJS.ProcessEnv = process.env, platform: string = process.platform, home = homedir()): string {
  if (env['OBELUS_COURIER_HOME']) return env['OBELUS_COURIER_HOME'];
  if (platform === 'win32') return join(env['APPDATA'] ?? join(home, 'AppData', 'Roaming'), 'Obelus Courier');
  if (platform === 'darwin') return join(home, 'Library', 'Application Support', 'Obelus Courier');
  return join(env['XDG_CONFIG_HOME'] ?? join(home, '.config'), 'obelus-courier');
}

type Sent = Record<string, Record<string, string>>;

/** Remembers the key and which files were sent, in the settings folder of the person who runs the program. */
export class Store {
  readonly #home: string;
  readonly #keys: Record<string, string>;
  readonly #sent: Sent;

  constructor(home = defaultHome()) {
    this.#home = home;
    mkdirSync(home, { recursive: true });
    this.#keys = this.#read<Record<string, string>>('keys.json');
    this.#sent = this.#read<Sent>('sent.json');
  }

  key(server: string): string | null {
    return this.#keys[server] ?? null;
  }

  saveKey(server: string, key: string): void {
    this.#keys[server] = key;
    this.#write('keys.json', this.#keys);
  }

  forgetKey(server: string): boolean {
    if (!(server in this.#keys)) return false;
    delete this.#keys[server];
    this.#write('keys.json', this.#keys);
    return true;
  }

  /** A file that changed after it was sent counts as new. */
  wasSent(scope: string, file: FoundFile): boolean {
    return this.#sent[scope]?.[file.path] === stamp(file);
  }

  markSent(scope: string, files: FoundFile[]): void {
    const sent = (this.#sent[scope] ??= {});
    for (const file of files) sent[file.path] = stamp(file);
    this.#write('sent.json', this.#sent);
  }

  #read<T extends object>(name: string): T {
    try {
      return JSON.parse(readFileSync(join(this.#home, name), 'utf8')) as T;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {} as T;
      throw new Error(`${join(this.#home, name)} is damaged. Delete it to start over: Obelus recognises files it already has.`, { cause: error });
    }
  }

  /** Writes next to the old file and swaps the two, so a power cut cannot leave half a file. */
  #write(name: string, content: object): void {
    const path = join(this.#home, name);
    writeFileSync(`${path}.new`, JSON.stringify(content, null, 1), { mode: 0o600 });
    renameSync(`${path}.new`, path);
  }
}

const stamp = (file: FoundFile): string => `${file.size}:${Math.round(file.changed)}`;
