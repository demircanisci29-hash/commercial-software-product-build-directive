/**
 * Translates the landing page. It is written once, in English, and the build makes a copy in every other language, so
 * that people and search engines find finished pages and nothing has to be put together in the browser.
 *
 * Every piece of text between two tags is one text. Emphasis stays inside its sentence. Elements with translate="no" are
 * left alone.
 */

/** Splits into tags and text. `<em>` counts as text because it belongs to its sentence. */
const TOKENS = /(<!--[\s\S]*?-->|<(?!\/?em>)[^>]+>)/;
const SILENT = new Set(['script', 'style', 'svg', 'time']);
/** Attributes that people read or hear, but only where they hold a text. */
const READABLE = /( aria-label="|<meta (?:name="description"|property="og:(?:title|description)") content=")([^"]+)"/g;
const PRICE = /^€([\d,]+)$/;

const needsWords = (text: string): boolean => /\p{L}/u.test(text) && text !== 'Obelus';
const oneLine = (text: string): string => text.trim().replace(/\s+/g, ' ');

/** Calls `change` for every text and puts its answer in the place of the text. */
export function changeTexts(html: string, change: (text: string) => string): string {
  let quiet = 0;
  let quietTag = '';
  return html
    .split(TOKENS)
    .map((token) => {
      if (token.startsWith('<')) {
        const [, slash, name = ''] = /^<(\/?)([a-z0-9]+)/i.exec(token) ?? [];
        if (quiet > 0) {
          if (name === quietTag && !token.endsWith('/>')) quiet += slash ? -1 : 1;
          return token;
        }
        if (!slash && !token.endsWith('/>') && (SILENT.has(name) || token.includes(' translate="no"'))) {
          quiet = 1;
          quietTag = name;
        }
        return token.replace(READABLE, (whole, start: string, text: string) => (needsWords(text) ? `${start}${change(text)}"` : whole));
      }
      const text = oneLine(token);
      if (quiet > 0 || text === '' || (!needsWords(text) && !PRICE.test(text))) return token;
      const [before = ''] = /^\s*/.exec(token) ?? [];
      const [after = ''] = /\s*$/.exec(token) ?? [];
      return `${before}${change(text)}${after}`;
    })
    .join('');
}

export function textsOfPage(html: string): string[] {
  const texts = new Set<string>();
  changeTexts(html, (text) => {
    if (!PRICE.test(text)) texts.add(text);
    return text;
  });
  return [...texts];
}

export interface PageLanguage {
  code: string;
  locale: string;
  dictionary: Readonly<Record<string, string>>;
}

export function translatePage(html: string, { code, locale, dictionary }: PageLanguage): string {
  const euros = new Intl.NumberFormat(locale, { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
  const day = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  return changeTexts(html, (text) => {
    const price = PRICE.exec(text)?.[1];
    if (price) return euros.format(Number(price.replace(/,/g, '')));
    const translation = dictionary[text];
    if (translation === undefined) throw new Error(`The landing page has no ${code} translation for "${text}".`);
    return translation;
  })
    .replace(/<time datetime="([^"]+)">[^<]*</g, (_, iso: string) => `<time datetime="${iso}">${day.format(new Date(`${iso}T00:00:00Z`))}<`)
    .replace('<html lang="en">', `<html lang="${code}">`)
    .replace('<link rel="canonical" href="%PUBLIC_URL%/" />', `<link rel="canonical" href="%PUBLIC_URL%/${code}/" />`)
    .replaceAll('href="/#', `href="/${code}/#`)
    .replaceAll('class="logo" href="/"', `class="logo" href="/${code}/"`)
    .replaceAll('?lang=en"', `?lang=${code}"`)
    .replace(' aria-current="true"', '')
    .replace(` hreflang="${code}" lang="${code}"`, ` hreflang="${code}" lang="${code}" aria-current="true"`)
    .replace('>EN</b>', `>${code.toUpperCase()}</b>`);
}
