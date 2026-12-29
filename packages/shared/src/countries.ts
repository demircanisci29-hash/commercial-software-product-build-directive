import { language, locale, say } from '@obelus/i18n';

const OTHER = 'XX';

/** Countries offered at sign-up, with their usual invoice currency. Other countries work too, under "Other". */
export const COUNTRIES: { code: string; name: string; currency: string }[] = [
  { code: 'AT', name: 'Austria', currency: 'EUR' },
  { code: 'BE', name: 'Belgium', currency: 'EUR' },
  { code: 'BG', name: 'Bulgaria', currency: 'EUR' },
  { code: 'CH', name: 'Switzerland', currency: 'CHF' },
  { code: 'CY', name: 'Cyprus', currency: 'EUR' },
  { code: 'CZ', name: 'Czechia', currency: 'CZK' },
  { code: 'DE', name: 'Germany', currency: 'EUR' },
  { code: 'DK', name: 'Denmark', currency: 'DKK' },
  { code: 'EE', name: 'Estonia', currency: 'EUR' },
  { code: 'ES', name: 'Spain', currency: 'EUR' },
  { code: 'FI', name: 'Finland', currency: 'EUR' },
  { code: 'FR', name: 'France', currency: 'EUR' },
  { code: 'GB', name: 'United Kingdom', currency: 'GBP' },
  { code: 'GR', name: 'Greece', currency: 'EUR' },
  { code: 'HR', name: 'Croatia', currency: 'EUR' },
  { code: 'HU', name: 'Hungary', currency: 'HUF' },
  { code: 'IE', name: 'Ireland', currency: 'EUR' },
  { code: 'IS', name: 'Iceland', currency: 'ISK' },
  { code: 'IT', name: 'Italy', currency: 'EUR' },
  { code: 'LI', name: 'Liechtenstein', currency: 'CHF' },
  { code: 'LT', name: 'Lithuania', currency: 'EUR' },
  { code: 'LU', name: 'Luxembourg', currency: 'EUR' },
  { code: 'LV', name: 'Latvia', currency: 'EUR' },
  { code: 'MT', name: 'Malta', currency: 'EUR' },
  { code: 'NL', name: 'Netherlands', currency: 'EUR' },
  { code: 'NO', name: 'Norway', currency: 'NOK' },
  { code: 'PL', name: 'Poland', currency: 'PLN' },
  { code: 'PT', name: 'Portugal', currency: 'EUR' },
  { code: 'RO', name: 'Romania', currency: 'RON' },
  { code: 'SE', name: 'Sweden', currency: 'SEK' },
  { code: 'SI', name: 'Slovenia', currency: 'EUR' },
  { code: 'SK', name: 'Slovakia', currency: 'EUR' },
  { code: 'TR', name: 'Türkiye', currency: 'TRY' },
  { code: 'US', name: 'United States', currency: 'USD' },
  { code: OTHER, name: 'Other', currency: 'EUR' },
];

export const CURRENCIES = [...new Set(COUNTRIES.map((c) => c.currency))].sort();

/** The list with names in the current language, in its alphabetical order. "Other" always comes last. */
export function countries(): { code: string; name: string }[] {
  const { compare } = new Intl.Collator(locale());
  const named = COUNTRIES.filter((c) => c.code !== OTHER).map(({ code }) => ({ code, name: countryName(code) }));
  return [...named.sort((a, b) => compare(a.name, b.name)), { code: OTHER, name: say`Other` }];
}

export function countryName(code: string | null): string {
  if (!code || code === OTHER) return '';
  // The names in the list are the ones used in English. Other languages come from the browser or Node.
  const known = COUNTRIES.find((c) => c.code === code)?.name;
  if (known && language() === 'en') return known;
  return /^[A-Z]{2}$/.test(code) ? (new Intl.DisplayNames([locale()], { type: 'region' }).of(code) ?? code) : code;
}
