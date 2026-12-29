import type { InvoiceLine } from './model.ts';
import { normaliseName } from './identity.ts';
import { HUNDRED, dec, sum } from './decimal.ts';

/**
 * Words that mean "this is a fee, not goods", in the languages of the invoices we read. They are matched against the
 * normalised name, so without accents and in lower case.
 */
const FEE_WORDS = [
  // English
  'surcharge', 'fuel', 'energy cost', 'freight', 'shipping', 'delivery charge', 'delivery fee', 'delivery cost', 'handling',
  'packaging fee', 'minimum order', 'small order', 'admin fee', 'administration fee', 'toll', 'service fee', 'carriage',
  // German
  'zuschlag', 'energiekosten', 'treibstoff', 'maut', 'fracht', 'versand', 'porto', 'verpackungskosten', 'mindermenge',
  'bearbeitungsgebuhr', 'lieferkosten', 'logistikkosten', 'pauschale',
  // French
  'frais', 'livraison', 'carburant', 'eco participation', 'supplement energie', 'port et emballage', 'participation transport',
  // Dutch
  'toeslag', 'verzendkosten', 'leveringskosten', 'administratiekosten', 'brandstof', 'transportkosten', 'vrachtkosten',
  // Italian
  'supplemento', 'spese', 'trasporto', 'spedizione', 'carburante', 'contributo energia', 'imballo',
  // Spanish
  'recargo', 'portes', 'gastos', 'combustible', 'transporte', 'embalaje',
  // Polish
  'doplata', 'oplata', 'przesylka', 'koszt transportu', 'koszty wysylki', 'pakowanie', 'paliwowa',
  // Turkish
  'nakliye', 'kargo', 'yakit farki', 'enerji farki', 'ambalaj bedeli', 'hizmet bedeli', 'tasima bedeli',
];
const FEE_PATTERN = new RegExp(`(?:${FEE_WORDS.join('|')})`);

export function soundsLikeFee(name: string): boolean {
  return FEE_PATTERN.test(normaliseName(name));
}

/**
 * Suppliers often bill a surcharge as an ordinary line. A haulier's transport lines are its real goods though, so a
 * line only counts as a surcharge when it is a small part of the invoice.
 */
export function surchargeLines(lines: InvoiceLine[]): Set<number> {
  const candidates = lines.flatMap((line, index) => (soundsLikeFee(line.name) && dec(line.net).gt(0) ? [index] : []));
  if (candidates.length === 0 || candidates.length === lines.length) return new Set();
  const total = sum(lines.map((line) => line.net));
  if (total.lte(0)) return new Set();
  return new Set(candidates.filter((index) => dec((lines[index] as InvoiceLine).net).times(HUNDRED).lte(total.times(25))));
}

/** "Energiezuschlag 3,5 % (März)" and "Energiezuschlag 4%" are the same kind of fee. */
export function chargeKey(reason: string | null, code: string | null): string {
  const name = normaliseName(reason ?? '')
    .split(' ')
    .filter((word) => !/\d/.test(word) && !MONTHS.has(word))
    .join(' ')
    .trim();
  return name || (code ? `code ${code.toLowerCase()}` : 'charge');
}

const MONTHS = new Set(
  (
    'january february march april may june july august september october november december ' +
    'januar februar marz mai juni juli oktober dezember janvier fevrier mars avril juin juillet aout septembre octobre novembre decembre ' +
    'januari februari maart mei augustus gennaio febbraio marzo aprile maggio giugno luglio agosto settembre ottobre dicembre ' +
    'enero febrero abril mayo junio julio septiembre octubre noviembre diciembre ' +
    'ocak subat mart nisan mayis haziran temmuz agustos eylul ekim kasim aralik ' +
    'styczen luty marzec kwiecien maj czerwiec lipiec sierpien wrzesien pazdziernik listopad grudzien'
  ).split(' '),
);

export function chargeMatches(agreedKey: string, key: string): boolean {
  return key === agreedKey || (agreedKey.length >= 4 && key.includes(agreedKey)) || (key.length >= 4 && agreedKey.includes(key));
}
