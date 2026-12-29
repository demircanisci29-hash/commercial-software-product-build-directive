import type { Context } from '../context.ts';
import { isoNow } from './time.ts';

/** Records who did what. Details are short texts that the web app puts into a sentence. */
export function logActivity(
  ctx: Pick<Context, 'db' | 'clock'>,
  entry: { workspaceId: string; userId: string | null; action: string; subjectId?: string; details?: Record<string, string> },
): void {
  ctx.db
    .prepare('INSERT INTO activity (workspace_id, user_id, action, subject_id, details, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(entry.workspaceId, entry.userId, entry.action, entry.subjectId ?? null, JSON.stringify(entry.details ?? {}), isoNow(ctx.clock));
}
