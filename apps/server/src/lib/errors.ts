import { say } from '@obelus/i18n';
/** An error whose message is written for the person using the app. */
export class AppError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fields: Record<string, string> | undefined;

  constructor(status: number, code: string, message: string, fields?: Record<string, string>) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

export const notFound = (what: string) => new AppError(404, 'not_found', say`${what} was not found. It may have been deleted.`);
export const forbidden = (message = say`Your role does not allow this. Ask an admin of this company.`) => new AppError(403, 'forbidden', message);
export const invalid = (message: string, fields?: Record<string, string>) => new AppError(422, 'invalid', message, fields);
export const conflict = (code: string, message: string) => new AppError(409, code, message);
