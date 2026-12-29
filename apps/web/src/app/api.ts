import { language, say } from '@obelus/i18n';
import type { ApiError } from '@obelus/shared';

/** A refused request, with a message that can be shown as it is. */
export class Failure extends Error {
  readonly status: number;
  readonly code: string;
  readonly fields: Record<string, string>;
  readonly requestId: string | null;

  constructor(status: number, error: ApiError['error']) {
    super(error.message);
    this.name = 'Failure';
    this.status = status;
    this.code = error.code;
    this.fields = error.fields ?? {};
    this.requestId = error.requestId ?? null;
  }
}

let onSignedOut: (() => void) | null = null;
/** Called when a session has ended while the app was open. */
export function whenSignedOut(handler: () => void): void {
  onSignedOut = handler;
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      credentials: 'same-origin',
      // The server answers in the language that is on the screen.
      headers: { 'accept-language': language(), ...(body === undefined || body instanceof FormData ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: body instanceof FormData ? body : JSON.stringify(body) }),
    });
  } catch {
    throw new Failure(0, { code: 'offline', message: say`Obelus cannot be reached. Check your connection and try again.` });
  }
  const data: unknown = await response.json().catch(() => null);
  if (response.ok) return data as T;
  const error = (data as ApiError | null)?.error ?? { code: 'unexpected', message: say`The server gave an unexpected answer (${String(response.status)}). Please try again.` };
  if (error.code === 'signed_out') onSignedOut?.();
  throw new Failure(response.status, error);
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T = { ok: true }>(path: string, body: unknown = {}) => request<T>('POST', path, body),
  patch: <T = { ok: true }>(path: string, body: unknown) => request<T>('PATCH', path, body),
  put: <T = { ok: true }>(path: string, body: unknown) => request<T>('PUT', path, body),
  delete: <T = { ok: true }>(path: string, body?: unknown) => request<T>('DELETE', path, body),
  /** Sends files with optional settings as a form. */
  upload<T>(path: string, files: File[], options?: object): Promise<T> {
    const form = new FormData();
    // The settings come first so that the server has them before it reads the files.
    if (options) form.append('options', JSON.stringify(options));
    for (const file of files) form.append('files', file, file.name);
    return request<T>('POST', path, form);
  },
};
