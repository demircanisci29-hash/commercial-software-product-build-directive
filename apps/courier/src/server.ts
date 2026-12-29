import type { ApiError, ImportResult, Usage } from '@obelus/shared';

export interface Company {
  id: string;
  name: string;
  usage: Usage;
}

/** The key was deleted or mistyped. Trying again cannot help. */
export class KeyRefused extends Error {}
/** The server is busy or cannot be reached. Trying again later can help. */
export class TryLater extends Error {
  readonly seconds: number | null;
  constructor(message: string, seconds: number | null = null, cause?: unknown) {
    super(message, { cause });
    this.seconds = seconds;
  }
}

/** Checks the address someone typed. The key must never travel unencrypted. */
export function serverAddress(typed: string): string {
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(typed) ? typed : `https://${typed}`);
  } catch {
    throw new Error(`"${typed}" is not an address. It should look like https://obelus.example.com`);
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !local) throw new Error('The address must start with https://, because the key would be readable on the way.');
  return url.origin;
}

export interface Outgoing {
  name: string;
  bytes: Uint8Array;
}

/** The part of the Obelus API that this program uses. */
export class Server {
  readonly address: string;
  readonly #key: string;
  constructor(address: string, key: string) {
    this.address = address;
    this.#key = key;
  }

  company(): Promise<Company> {
    return this.#call<Company>('GET', '/company');
  }

  send(files: Outgoing[]): Promise<ImportResult> {
    const form = new FormData();
    for (const file of files) form.append('files', new Blob([file.bytes as Uint8Array<ArrayBuffer>]), file.name);
    return this.#call<ImportResult>('POST', '/invoices', form);
  }

  async #call<T>(method: string, path: string, body?: FormData): Promise<T> {
    let response: Response;
    try {
      response = await fetch(`${this.address}/api/v1${path}`, {
        method,
        headers: { authorization: `Bearer ${this.#key}`, 'user-agent': 'obelus-courier' },
        redirect: 'manual',
        signal: AbortSignal.timeout(120_000),
        ...(body ? { body } : {}),
      });
    } catch (error) {
      throw new TryLater(`${this.address} cannot be reached.`, null, error);
    }
    if (response.status >= 300 && response.status < 400) {
      throw new Error(`${this.address} sends visitors to ${response.headers.get('location') ?? 'another address'}. Use that address instead.`);
    }
    if (response.status === 401) throw new KeyRefused('Obelus does not accept this key. Create a new one under Settings, Automatic import.');
    if (response.status === 429) throw new TryLater('Obelus asks for a short break.', Number(response.headers.get('retry-after')) || 60);
    if (!response.headers.get('content-type')?.includes('json')) throw new TryLater(`${this.address} gave an answer that is not from Obelus (${response.status}).`);
    const answer = (await response.json()) as T | ApiError;
    if (!response.ok) throw new TryLater((answer as ApiError).error?.message ?? `Obelus answered with an error (${response.status}).`);
    return answer as T;
  }
}
