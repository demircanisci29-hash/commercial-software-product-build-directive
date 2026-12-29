import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Permission } from '@obelus/shared';
import type { Context } from '../context.ts';
import type { Services } from '../services.ts';
import { checkOrigin, currentSession, workspaceAccess, type Access } from '../auth/guard.ts';
import type { Session } from '../auth/service.ts';
import { AppError, invalid } from '../lib/errors.ts';
import { say } from '@obelus/i18n';

export const signedOut = () => new AppError(401, 'signed_out', say`Please sign in again.`);

/** The signed-in user. Also refuses requests that other websites make in their name. */
export function requireSession(ctx: Context, services: Services, request: FastifyRequest, reply: FastifyReply): Session {
  checkOrigin(ctx, request);
  const session = currentSession(ctx, services.auth, request, reply);
  if (!session || session.stage !== 'full') throw signedOut();
  return session;
}

export type WorkspaceHandler = (args: { access: Access; session: Session; request: FastifyRequest; reply: FastifyReply; id: string }) => unknown;

/** Wraps a handler for an address that starts with a company id, so no route can forget to check access. */
export function inWorkspace(ctx: Context, services: Services, permission: Permission | null, handler: WorkspaceHandler) {
  return async (request: FastifyRequest, reply: FastifyReply): Promise<unknown> => {
    const session = requireSession(ctx, services, request, reply);
    const params = request.params as { workspaceId: string; id?: string };
    const access = workspaceAccess(ctx, session.user.id, params.workspaceId, permission ?? undefined);
    const result = await handler({ access, session, request, reply, id: params.id ?? '' });
    // Downloads send their own answer.
    return reply.sent ? reply : (result ?? { ok: true });
  };
}

/** More than one request may arrive at once, and all of them are kept in memory while they are read. */
const MAX_REQUEST_BYTES = 60 * 1024 * 1024;

export interface Upload {
  filename: string;
  bytes: Uint8Array;
  tooLarge: boolean;
}

/** Reads uploaded files and form fields into memory. Size limits are set where the plugin is registered. */
export async function readUploads(request: FastifyRequest): Promise<{ files: Upload[]; fields: Record<string, string> }> {
  if (!request.isMultipart()) throw new AppError(415, 'not_a_form', say`Send the files as a form upload.`);
  const files: Upload[] = [];
  const fields: Record<string, string> = {};
  let total = 0;
  for await (const part of request.parts()) {
    if (part.type === 'file') {
      const bytes = await part.toBuffer();
      total += bytes.length;
      if (total > MAX_REQUEST_BYTES) throw new AppError(413, 'too_large', say`These files are too large to send at once. Send at most 60 MB together.`);
      files.push({ filename: part.filename || 'invoice', bytes: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), tooLarge: part.file.truncated });
    } else if (typeof part.value === 'string') fields[part.fieldname] = part.value;
  }
  return { files, fields };
}

export async function readSingleUpload(request: FastifyRequest): Promise<{ file: Upload; options: unknown }> {
  const { files, fields } = await readUploads(request);
  const file = files[0];
  if (!file) throw invalid(say`Choose a file first.`);
  if (file.tooLarge) throw new AppError(413, 'too_large', say`This file is larger than 25 MB.`);
  try {
    return { file, options: fields['options'] ? (JSON.parse(fields['options']) as unknown) : {} };
  } catch {
    throw invalid(say`The options are not valid.`);
  }
}

/** Sends bytes as a download. Never shown inline, because uploaded files must not run as pages of this site. */
export function download(reply: FastifyReply, file: { filename: string; mediaType: string; bytes: Uint8Array }): FastifyReply {
  const plain = file.filename.replace(/[^\w.\- ]/g, '_').slice(0, 150);
  return reply
    .header('Content-Type', file.mediaType)
    .header('Content-Disposition', `attachment; filename="${plain}"; filename*=UTF-8''${encodeURIComponent(file.filename.slice(0, 150))}`)
    .header('Cache-Control', 'private, no-store')
    .send(Buffer.from(file.bytes.buffer, file.bytes.byteOffset, file.bytes.byteLength));
}
