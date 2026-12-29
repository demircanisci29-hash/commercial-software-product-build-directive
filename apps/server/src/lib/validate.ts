import { z } from 'zod';
import { later, say, sayLater } from '@obelus/i18n';
import { invalid } from './errors.ts';

// The library explains problems in technical English. Whatever has no message of its own gets this one.
z.config({ localeError: () => say`Please check this.` });

/** A message for a check. It is put into words when it is needed, in the language of whoever sent the request. */
export const because = (text: () => string): { error: () => string } => ({ error: text });

/** Checks a request body or query. The first problem of each field is reported next to that field. */
export function parse<T extends z.ZodType>(schema: T, value: unknown): z.output<T> {
  const result = schema.safeParse(value ?? {});
  if (result.success) return result.data;
  const fields: Record<string, string> = {};
  for (const issue of result.error.issues) fields[issue.path.join('.') || 'form'] ??= issue.message;
  throw invalid(Object.values(fields)[0] ?? say`Please check your input.`, fields);
}

/** `label` names the field in messages and has to be marked with `later`. */
export const text = (max: number, label = later`This`) =>
  z
    .string(because(() => say`${sayLater(label)} is required.`))
    .trim()
    .min(1, because(() => say`${sayLater(label)} is required.`))
    .max(max, because(() => say`Use at most ${max} characters.`));

export const email = z
  .string(because(() => say`Enter your email address.`))
  .trim()
  .min(1, because(() => say`Enter your email address.`))
  .max(254, because(() => say`This email address is too long.`))
  .regex(/^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]{2,}$/, because(() => say`This does not look like an email address.`));

export const isoDay = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, because(() => say`Enter a date.`))
  .refine((d) => !Number.isNaN(Date.parse(d)), because(() => say`This date does not exist.`));

export const decimal = ({ min = 0, max = 1e9, label = later`This` }: { min?: number; max?: number; label?: string } = {}) =>
  z
    .string()
    .trim()
    .transform((v) => v.replace(',', '.'))
    .pipe(z.string().regex(/^\d{1,9}(\.\d{1,6})?$/, because(() => say`${sayLater(label)} must be a number such as 2.5.`)))
    .refine((v) => Number(v) >= min, because(() => say`Must be at least ${String(min)}.`))
    .refine((v) => Number(v) <= max, because(() => say`Must be at most ${max}.`));

export const currency = z.string().regex(/^[A-Z]{3}$/, because(() => say`Choose a currency.`));
export const country = z.string().regex(/^[A-Z]{2}$/, because(() => say`Choose a country.`));
