/**
 * The program is written in English, and every text that people see goes through say`...`. The English text is the key of
 * its translation, with numbers for the parts that change: say`From ${a} to ${b}` looks for "From {0} to {1}".
 *
 * A translation may
 * - leave out or reorder the changing parts: "{1}: {0}"
 * - have two versions, for one and for several: "{0} importée||{0} importées". The first number in the text decides.
 * - ask for another form of a counted thing: "{0:from}" gives the form "from" of its noun, see `Counted`.
 *
 * Where one English text needs two translations, a remark tells them apart: say`Name##of a product` shows "Name".
 */

import { en } from './dictionaries/en.ts';

export const LANGUAGES = {
  en: { name: 'English', locale: 'en-GB' },
  de: { name: 'Deutsch', locale: 'de-DE' },
  fr: { name: 'Français', locale: 'fr-FR' },
  nl: { name: 'Nederlands', locale: 'nl-NL' },
  tr: { name: 'Türkçe', locale: 'tr-TR' },
} as const;
export type Language = keyof typeof LANGUAGES;
export const LANGUAGE_CODES = Object.keys(LANGUAGES) as Language[];
export const isLanguage = (code: unknown): code is Language => typeof code === 'string' && Object.hasOwn(LANGUAGES, code);

export type Dictionary = Readonly<Record<string, string>>;
export interface Speech {
  language: Language;
  dictionary: Dictionary;
}

export const ENGLISH: Speech = { language: 'en', dictionary: en };

let current: () => Speech = () => ENGLISH;
/** Says where the current language comes from: the choice of the visitor in the browser, the request on the server. */
export function speakWith(find: () => Speech): void {
  current = find;
}
export const language = (): Language => current().language;
export const locale = (): string => LANGUAGES[current().language].locale;

/** The first language of a list such as ["tr-TR", "en"] that the program speaks. */
export function pickLanguage(wanted: readonly string[]): Language {
  for (const tag of wanted) {
    const code = tag.trim().slice(0, 2).toLowerCase();
    if (isLanguage(code)) return code;
  }
  return 'en';
}

/** Reads the header that browsers send: "tr-TR,tr;q=0.9,en;q=0.8". */
export const languageOfHeader = (header: string | undefined): Language =>
  pickLanguage(
    (header ?? '')
      .split(',')
      .map((part) => {
        const [tag = '', weight] = part.split(/;\s*q=/);
        return { tag, weight: weight === undefined ? 1 : Number(weight) || 0 };
      })
      .filter((part) => part.weight > 0)
      .sort((a, b) => b.weight - a.weight)
      .map((part) => part.tag),
  );

/**
 * The language of the website for someone who arrives from elsewhere, from the headers of the request. Whoever chooses English
 * on the website itself stays with English.
 */
export function languageOfArrival(headers: Record<string, string | string[] | undefined>): Language {
  const from = headers['sec-fetch-site'];
  const arriving = headers['sec-fetch-mode'] === 'navigate' && (from === 'none' || from === 'cross-site');
  return arriving ? languageOfHeader(String(headers['accept-language'] ?? '')) : 'en';
}

const numbers = new Map<string, Intl.NumberFormat>();
/** 1234 as "1,234" or "1.234". */
export function count(n: number): string {
  const where = locale();
  let format = numbers.get(where);
  if (!format) numbers.set(where, (format = new Intl.NumberFormat(where)));
  return format.format(n);
}

const rules = new Map<string, Intl.PluralRules>();
function isOne(n: number): boolean {
  const where = locale();
  let rule = rules.get(where);
  if (!rule) rules.set(where, (rule = new Intl.PluralRules(where)));
  return rule.select(n) === 'one';
}

/**
 * A number of things, such as "3 invoices". In a dictionary, the noun stands under "#invoice" with its versions for one
 * and for several. Other forms follow after a semicolon: "Preis|Preise;to:Preis|Preisen". A sentence asks for one of
 * them with "{0:to}".
 */
export class Counted {
  readonly n: number;
  readonly #one: string;
  readonly #many: string;
  constructor(n: number, one: string, many = `${one}s`) {
    this.n = n;
    this.#one = one;
    this.#many = many;
  }
  as(form?: string): string {
    const entry = current().dictionary[`#${this.#one}`] ?? `${this.#one}|${this.#many}`;
    const [usual = '', ...others] = entry.split(';');
    const asked = form ? others.find((o) => o.startsWith(`${form}:`))?.slice(form.length + 1) : undefined;
    const [single = '', several = single] = (asked ?? usual).split('|');
    return `${count(this.n)} ${isOne(this.n) ? single : several}`;
  }
  toString(): string {
    return this.as();
  }
}
export const counted = (n: number, one: string, many?: string): Counted => new Counted(n, one, many);
/** "1 invoice", "7 invoices", for a place of its own. Inside a sentence, `counted` lets the sentence agree with it. */
export const plural = (n: number, one: string, many?: string): string => String(new Counted(n, one, many));

export type Value = string | number | Counted;
export const textOf = (value: Value, form?: string): string => (value instanceof Counted ? value.as(form) : typeof value === 'number' ? count(value) : value);

const keys = new WeakMap<TemplateStringsArray, string>();
/** "From {0} to {1}" for say`From ${a} to ${b}`. */
export function keyOf(parts: TemplateStringsArray): string {
  let key = keys.get(parts);
  if (key === undefined) {
    key = parts.reduce((text, part, i) => `${text}{${i - 1}}${part}`);
    keys.set(parts, key);
  }
  return key;
}

export type Piece = string | { index: number; form: string | undefined };
/** The text in the current language, taken apart at its changing parts. */
export function piecesOf(key: string, values: readonly unknown[]): Piece[] {
  let text = current().dictionary[key] ?? key.replace(/##.*$/, '');
  if (text.includes('||')) {
    const first = values.find((v) => typeof v === 'number' || v instanceof Counted) as number | Counted | undefined;
    const [single = '', several = single] = text.split('||');
    text = isOne(first instanceof Counted ? first.n : (first ?? 2)) ? single : several;
  }
  const found = text.split(/\{(\d+)(?::(\w+))?\}/);
  const pieces: Piece[] = [];
  for (let i = 0; i < found.length; i += 3) {
    if (found[i]) pieces.push(found[i] as string);
    if (i + 1 < found.length) pieces.push({ index: Number(found[i + 1]), form: found[i + 2] });
  }
  return pieces;
}

export function say(parts: TemplateStringsArray, ...values: (Value | undefined)[]): string {
  return piecesOf(keyOf(parts), values).reduce((said: string, piece) => said + (typeof piece === 'string' ? afterText(said, piece) : textOf(values[piece.index] ?? '', piece.form)), '');
}

/** What follows a value. "Miller Ltd." brings the full stop of the sentence along, so a second one is left out. */
export const afterText = (before: string, piece: string): string => (before.endsWith('.') && piece.startsWith('.') ? piece.slice(1) : piece);

/**
 * Marks a text for translation without translating it. For lists that are written before the language is known, and for
 * texts that are stored: they are kept in English and shown in the language of whoever reads them.
 */
export const later = (parts: TemplateStringsArray): string => parts[0] ?? '';
/** Translates a text that was marked with `later`. Any other text, such as a note someone wrote, stays as it is. */
export const sayLater = (text: string): string => current().dictionary[text] ?? text;

export { editable, readNumber } from './numbers.ts';
