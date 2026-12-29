import { dec, type Dec } from './decimal.ts';

/**
 * Units of measure. Codes come from UN/ECE Recommendation 20, which every e-invoice uses.
 * Units in the same family convert exactly, so a price per tonne can be compared with a price per kilogram.
 */
interface UnitInfo {
  /** Short label for people. */
  label: string;
  family: 'count' | 'mass' | 'volume' | 'length' | 'area' | 'time' | 'energy' | 'power' | 'data' | 'pack' | 'other';
  /** Size in the base unit of the family. */
  factor: string;
}

const UNITS: Record<string, UnitInfo> = {
  // Count
  C62: { label: 'pc', family: 'count', factor: '1' },
  H87: { label: 'pc', family: 'count', factor: '1' },
  EA: { label: 'pc', family: 'count', factor: '1' },
  NAR: { label: 'pc', family: 'count', factor: '1' },
  PCE: { label: 'pc', family: 'count', factor: '1' },
  XPP: { label: 'pc', family: 'count', factor: '1' },
  PR: { label: 'pair', family: 'count', factor: '2' },
  NPR: { label: 'pair', family: 'count', factor: '2' },
  DZN: { label: 'dozen', family: 'count', factor: '12' },
  CEN: { label: 'hundred', family: 'count', factor: '100' },
  MIL: { label: 'thousand', family: 'count', factor: '1000' },
  T3: { label: 'thousand', family: 'count', factor: '1000' },
  // Mass, in grams
  MGM: { label: 'mg', family: 'mass', factor: '0.001' },
  GRM: { label: 'g', family: 'mass', factor: '1' },
  HGM: { label: 'hg', family: 'mass', factor: '100' },
  KGM: { label: 'kg', family: 'mass', factor: '1000' },
  DTN: { label: '100 kg', family: 'mass', factor: '100000' },
  TNE: { label: 't', family: 'mass', factor: '1000000' },
  ONZ: { label: 'oz', family: 'mass', factor: '28.349523125' },
  LBR: { label: 'lb', family: 'mass', factor: '453.59237' },
  // Volume, in millilitres
  MLT: { label: 'ml', family: 'volume', factor: '1' },
  CLT: { label: 'cl', family: 'volume', factor: '10' },
  DLT: { label: 'dl', family: 'volume', factor: '100' },
  LTR: { label: 'l', family: 'volume', factor: '1000' },
  HLT: { label: 'hl', family: 'volume', factor: '100000' },
  MTQ: { label: 'm³', family: 'volume', factor: '1000000' },
  DMQ: { label: 'dm³', family: 'volume', factor: '1000' },
  CMQ: { label: 'cm³', family: 'volume', factor: '1' },
  GLL: { label: 'US gal', family: 'volume', factor: '3785.411784' },
  GLI: { label: 'gal', family: 'volume', factor: '4546.09' },
  // Length, in millimetres
  MMT: { label: 'mm', family: 'length', factor: '1' },
  CMT: { label: 'cm', family: 'length', factor: '10' },
  DMT: { label: 'dm', family: 'length', factor: '100' },
  MTR: { label: 'm', family: 'length', factor: '1000' },
  KMT: { label: 'km', family: 'length', factor: '1000000' },
  INH: { label: 'in', family: 'length', factor: '25.4' },
  FOT: { label: 'ft', family: 'length', factor: '304.8' },
  YRD: { label: 'yd', family: 'length', factor: '914.4' },
  // Area, in square centimetres
  CMK: { label: 'cm²', family: 'area', factor: '1' },
  DMK: { label: 'dm²', family: 'area', factor: '100' },
  MTK: { label: 'm²', family: 'area', factor: '10000' },
  FTK: { label: 'ft²', family: 'area', factor: '929.0304' },
  HAR: { label: 'ha', family: 'area', factor: '100000000' },
  // Time, in seconds
  SEC: { label: 's', family: 'time', factor: '1' },
  MIN: { label: 'min', family: 'time', factor: '60' },
  HUR: { label: 'h', family: 'time', factor: '3600' },
  // Days, months and years are not converted: a working day is not 24 hours.
  DAY: { label: 'day', family: 'other', factor: '1' },
  WEE: { label: 'week', family: 'other', factor: '1' },
  MON: { label: 'month', family: 'other', factor: '1' },
  ANN: { label: 'year', family: 'other', factor: '1' },
  // Energy, in watt hours
  WHR: { label: 'Wh', family: 'energy', factor: '1' },
  KWH: { label: 'kWh', family: 'energy', factor: '1000' },
  MWH: { label: 'MWh', family: 'energy', factor: '1000000' },
  GWH: { label: 'GWh', family: 'energy', factor: '1000000000' },
  KWT: { label: 'kW', family: 'power', factor: '1' },
  // Packs. The content differs per product, so packs never convert into pieces on their own.
  SET: { label: 'set', family: 'pack', factor: '1' },
  XBX: { label: 'box', family: 'pack', factor: '1' },
  BX: { label: 'box', family: 'pack', factor: '1' },
  XCT: { label: 'carton', family: 'pack', factor: '1' },
  CT: { label: 'carton', family: 'pack', factor: '1' },
  XCS: { label: 'case', family: 'pack', factor: '1' },
  CS: { label: 'case', family: 'pack', factor: '1' },
  XCR: { label: 'crate', family: 'pack', factor: '1' },
  XPK: { label: 'pack', family: 'pack', factor: '1' },
  PK: { label: 'pack', family: 'pack', factor: '1' },
  XPA: { label: 'packet', family: 'pack', factor: '1' },
  XBG: { label: 'bag', family: 'pack', factor: '1' },
  XSA: { label: 'sack', family: 'pack', factor: '1' },
  XBO: { label: 'bottle', family: 'pack', factor: '1' },
  XCA: { label: 'can', family: 'pack', factor: '1' },
  XTU: { label: 'tube', family: 'pack', factor: '1' },
  XRO: { label: 'roll', family: 'pack', factor: '1' },
  RO: { label: 'roll', family: 'pack', factor: '1' },
  XPX: { label: 'pallet', family: 'pack', factor: '1' },
  XPF: { label: 'pallet', family: 'pack', factor: '1' },
  XKG: { label: 'keg', family: 'pack', factor: '1' },
  XDR: { label: 'drum', family: 'pack', factor: '1' },
  XBE: { label: 'bundle', family: 'pack', factor: '1' },
  XTY: { label: 'tray', family: 'pack', factor: '1' },
  XJR: { label: 'jar', family: 'pack', factor: '1' },
  // The same packs as older files and Turkish invoices write them. KG is missing on purpose: people mean kilograms.
  PA: { label: 'packet', family: 'pack', factor: '1' },
  BG: { label: 'bag', family: 'pack', factor: '1' },
  SA: { label: 'sack', family: 'pack', factor: '1' },
  BO: { label: 'bottle', family: 'pack', factor: '1' },
  CA: { label: 'can', family: 'pack', factor: '1' },
  CR: { label: 'crate', family: 'pack', factor: '1' },
  TU: { label: 'tube', family: 'pack', factor: '1' },
  PX: { label: 'pallet', family: 'pack', factor: '1' },
  PF: { label: 'pallet', family: 'pack', factor: '1' },
  DR: { label: 'drum', family: 'pack', factor: '1' },
  BE: { label: 'bundle', family: 'pack', factor: '1' },
  JR: { label: 'jar', family: 'pack', factor: '1' },
  // Natural gas is sold in cubic metres at a standard temperature and pressure, which only a gas company can convert.
  SM3: { label: 'Sm³', family: 'other', factor: '1' },
  LS: { label: 'lump sum', family: 'other', factor: '1' },
  P1: { label: '%', family: 'other', factor: '1' },
  E48: { label: 'service', family: 'other', factor: '1' },
};

/** Words found in spreadsheets and in formats that allow free text, mapped to the standard codes. */
const WORDS: Record<string, string[]> = {
  C62: [
    'pc', 'pcs', 'pce', 'piece', 'pieces', 'ea', 'each', 'unit', 'units', 'u', 'un', 'st', 'stk', 'stck', 'stück', 'stuck',
    'stueck', 'pièce', 'pièces', 'piéce', 'pza', 'pz', 'pezzi', 'pezzo', 'nr', 'n', 'num', 'stuk', 'stuks', 'szt', 'sztuka',
    'ud', 'uds', 'unidad', 'unidades', 'adet', 'ad', 'c62', 'h87',
  ],
  DZN: ['dozen', 'dz', 'dzn', 'dutzend', 'douzaine', 'dozijn', 'düzine'],
  PR: ['pair', 'pairs', 'paar', 'paire', 'par', 'paio', 'para', 'çift'],
  KGM: ['kg', 'kgs', 'kilo', 'kilos', 'kilogram', 'kilogramm', 'kilogramme'],
  GRM: ['g', 'gr', 'gram', 'gramm', 'gramme'],
  TNE: ['t', 'to', 'ton', 'tonne', 'tonnes', 'tonnen'],
  LTR: ['l', 'lt', 'ltr', 'liter', 'litre', 'litres', 'litro', 'litri', 'litros', 'litr'],
  MLT: ['ml'],
  CLT: ['cl'],
  HLT: ['hl'],
  MTQ: ['m3', 'm³', 'cbm', 'mc'],
  MTR: ['m', 'mt', 'mtr', 'meter', 'metre', 'mètre', 'metro', 'metri', 'metr', 'lfm', 'lm'],
  CMT: ['cm'],
  MMT: ['mm'],
  KMT: ['km'],
  MTK: ['m2', 'm²', 'qm', 'mq', 'sqm'],
  HUR: ['h', 'hr', 'hrs', 'hour', 'hours', 'std', 'stunde', 'stunden', 'heure', 'heures', 'uur', 'ora', 'ore', 'hora', 'horas', 'godz', 'saat'],
  DAY: ['day', 'days', 'tag', 'tage', 'jour', 'jours', 'dag', 'dagen', 'giorno', 'giorni', 'día', 'dias', 'días', 'dzień', 'gün'],
  MON: ['month', 'months', 'monat', 'monate', 'mois', 'maand', 'mese', 'mes', 'miesiąc', 'ay'],
  KWH: ['kwh'],
  XBX: ['box', 'boxes', 'bx', 'doos', 'scatola', 'caja', 'pudełko', 'kutu', 'boîte', 'boite'],
  XCT: ['ctn', 'carton', 'cartons', 'karton', 'kartons', 'krt', 'ct', 'cartone', 'cartón', 'koli', 'colis', 'collo', 'colli'],
  XCS: ['case', 'cases', 'cs', 'kiste', 'caisse', 'cassa', 'kasa', 'krat'],
  XPK: ['pack', 'packs', 'pk', 'pkg', 'packung', 'pckg', 'pak', 'paquet', 'conf', 'confezione', 'paquete', 'paczka', 'opak', 'paket', 'pkt', 've'],
  XBG: ['bag', 'bags', 'beutel', 'sachet', 'zak', 'sacchetto', 'bolsa', 'worek', 'poşet'],
  XSA: ['sack', 'säcke', 'sac', 'sacco', 'saco', 'çuval'],
  XBO: ['bottle', 'bottles', 'btl', 'fl', 'flasche', 'flaschen', 'bouteille', 'fles', 'bottiglia', 'botella', 'butelka', 'şişe'],
  XCA: ['can', 'cans', 'dose', 'dosen', 'blik', 'lattina', 'lata', 'puszka', 'teneke'],
  XRO: ['roll', 'rolls', 'rolle', 'rollen', 'rol', 'rouleau', 'rotolo', 'rollo', 'rolka', 'rulo'],
  XPX: ['pallet', 'pallets', 'palette', 'paletten', 'bancale', 'palé', 'paleta', 'palet', 'plt'],
  SET: ['set', 'sets', 'satz', 'jeu', 'kit', 'takım'],
};

/** Short names of units that are words. Everything else, such as kg, is the same in all languages. */
const UNIT_WORDS: Record<string, Record<string, string>> = {
  de: {
    pc: 'Stk.', pair: 'Paar', dozen: 'Dutzend', hundred: '100 Stk.', thousand: '1.000 Stk.', day: 'Tag', week: 'Woche', month: 'Monat', year: 'Jahr',
    set: 'Satz', box: 'Box', carton: 'Karton', case: 'Kiste', crate: 'Steige', pack: 'Packung', packet: 'Päckchen', bag: 'Beutel', sack: 'Sack',
    bottle: 'Flasche', can: 'Dose', tube: 'Tube', roll: 'Rolle', pallet: 'Palette', keg: 'Fass', drum: 'Trommel', bundle: 'Bündel', tray: 'Tablett',
    jar: 'Glas', 'lump sum': 'pauschal', service: 'Leistung',
  },
  fr: {
    pc: 'pce', pair: 'paire', dozen: 'douzaine', hundred: 'cent', thousand: 'mille', day: 'jour', week: 'semaine', month: 'mois', year: 'an',
    set: 'jeu', box: 'boîte', carton: 'carton', case: 'caisse', crate: 'cagette', pack: 'paquet', packet: 'petit paquet', bag: 'sachet', sack: 'sac',
    bottle: 'bouteille', can: 'canette', tube: 'tube', roll: 'rouleau', pallet: 'palette', keg: 'fût', drum: 'bidon', bundle: 'botte', tray: 'plateau',
    jar: 'bocal', 'lump sum': 'forfait', service: 'prestation',
  },
  nl: {
    pc: 'st', pair: 'paar', dozen: 'dozijn', hundred: '100 st', thousand: '1.000 st', day: 'dag', week: 'week', month: 'maand', year: 'jaar',
    set: 'set', box: 'doos', carton: 'karton', case: 'krat', crate: 'kist', pack: 'pak', packet: 'pakje', bag: 'zak', sack: 'baal',
    bottle: 'fles', can: 'blik', tube: 'tube', roll: 'rol', pallet: 'pallet', keg: 'fust', drum: 'vat', bundle: 'bundel', tray: 'tray',
    jar: 'pot', 'lump sum': 'vast bedrag', service: 'dienst',
  },
  tr: {
    pc: 'adet', pair: 'çift', dozen: 'düzine', hundred: '100 adet', thousand: '1.000 adet', day: 'gün', week: 'hafta', month: 'ay', year: 'yıl',
    set: 'takım', box: 'kutu', carton: 'koli', case: 'kasa', crate: 'sandık', pack: 'paket', packet: 'küçük paket', bag: 'poşet', sack: 'çuval',
    bottle: 'şişe', can: 'teneke', tube: 'tüp', roll: 'rulo', pallet: 'palet', keg: 'fıçı', drum: 'varil', bundle: 'demet', tray: 'tepsi',
    jar: 'kavanoz', 'lump sum': 'götürü', service: 'hizmet',
  },
};

/** Turkish has two kinds of i, and capital letters mix them up: "KOLİ" and "TAKIM" must find "koli" and "takım". */
const plainWord = (text: string): string => text.trim().toLowerCase().replace(/\u0307/g, '').replace(/ı/g, 'i').replace(/\.$/, '');

const WORD_TO_CODE = new Map<string, string>();
for (const [code, words] of Object.entries(WORDS)) for (const word of words) WORD_TO_CODE.set(plainWord(word), code);
// What the program shows in any language can also be typed.
for (const [code, { label }] of Object.entries(UNITS)) {
  for (const word of [label, ...Object.values(UNIT_WORDS).map((names) => names[label] ?? label)]) {
    if (!WORD_TO_CODE.has(plainWord(word))) WORD_TO_CODE.set(plainWord(word), code);
  }
}

/** Turns free text into a unit code. Unknown text is kept so that equal units still match each other. */
export function unitCode(text: string | null | undefined): string {
  if (!text) return 'C62';
  const raw = text.trim();
  const upper = raw.toUpperCase();
  // Lower case words win over codes: "st" in a spreadsheet means pieces, not the code ST (sheet).
  const word = WORD_TO_CODE.get(plainWord(raw));
  if (word) return word;
  if (UNITS[upper]) return upper;
  return upper.slice(0, 12) || 'C62';
}

export function unitLabel(code: string, language = 'en'): string {
  const label = UNITS[code]?.label ?? code.toLowerCase();
  return UNIT_WORDS[language]?.[label] ?? label;
}

export function isKnownUnit(code: string): boolean {
  return UNITS[code] !== undefined;
}

/** How many `to` units are in one `from` unit. Null when they cannot be compared. */
export function conversionFactor(from: string, to: string): Dec | null {
  if (from === to) return dec(1);
  const a = UNITS[from];
  const b = UNITS[to];
  if (!a || !b || a.family !== b.family) return null;
  if (a.family === 'other') return null;
  // Two pack codes are only the same thing when they carry the same label, such as XBX and BX.
  if (a.family === 'pack' && a.label !== b.label) return null;
  return dec(a.factor).div(b.factor);
}

/** True for units that count things (pieces or packs), as opposed to weight, volume and so on. */
export function countsThings(code: string): boolean {
  const family = UNITS[code]?.family;
  return family === undefined || family === 'count' || family === 'pack';
}

export interface PackContent {
  /** Amount in the base unit of its family. */
  amount: Dec;
  family: UnitInfo['family'];
  /** The matched text, such as "6 x 1.5 l". */
  text: string;
}

const CONTENT_UNIT: Record<string, string> = {
  mg: 'MGM', g: 'GRM', gr: 'GRM', gram: 'GRM', kg: 'KGM', t: 'TNE', ml: 'MLT', cl: 'CLT', dl: 'DLT', l: 'LTR', lt: 'LTR',
  ltr: 'LTR', liter: 'LTR', litre: 'LTR', litres: 'LTR', mm: 'MMT', cm: 'CMT', m: 'MTR', mtr: 'MTR',
  pcs: 'C62', pc: 'C62', pz: 'C62', stk: 'C62', st: 'C62', stück: 'C62', stuks: 'C62', szt: 'C62', adet: 'C62', ud: 'C62', sheets: 'C62',
  blatt: 'C62', feuilles: 'C62', vel: 'C62',
};
const UNIT_PATTERN = Object.keys(CONTENT_UNIT)
  .sort((a, b) => b.length - a.length)
  .join('|');
const CONTENT = new RegExp(
  `(?<![\\p{L}\\d.,])(?:(\\d{1,4})\\s*[x×*]\\s*)?(\\d{1,6}(?:[.,]\\d{1,3})?)\\s*(${UNIT_PATTERN})(?![\\p{L}\\d²³]|\\s*/)`,
  'giu',
);

/** Finds how much is in a pack from its name: "Olive oil 5 l", "Paper 5x500 sheets", "Screws 200 pcs". */
export function packContent(name: string): PackContent | null {
  let best: PackContent | null = null;
  for (const match of name.matchAll(CONTENT)) {
    const [text, multiple, size, unit] = match;
    const code = CONTENT_UNIT[(unit ?? '').toLowerCase()];
    const info = code ? UNITS[code] : undefined;
    if (!info || !size) continue;
    const amount = dec(size.replace(',', '.')).times(multiple ?? 1).times(info.factor);
    if (amount.lte(0)) continue;
    // Lengths often describe a dimension ("screw 40 mm"), so they only count when nothing better is found.
    if (!best || (best.family === 'length' && info.family !== 'length')) best = { amount, family: info.family, text: text.trim() };
  }
  return best;
}

/** Writes a content amount for people: 4500 in the volume family becomes "4.5 l". */
export function contentLabel(content: PackContent): string {
  const pick = (big: string, bigLabel: string, small: string) =>
    content.amount.gte(big) ? `${content.amount.div(big).round(3).toFixed()} ${bigLabel}` : `${content.amount.toFixed()} ${small}`;
  switch (content.family) {
    case 'mass':
      return pick('1000', 'kg', 'g');
    case 'volume':
      return pick('1000', 'l', 'ml');
    case 'length':
      return pick('1000', 'm', 'mm');
    default:
      return `${content.amount.toFixed()} pcs`;
  }
}
