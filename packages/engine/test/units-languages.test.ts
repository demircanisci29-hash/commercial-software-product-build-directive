import { describe, expect, it } from 'vitest';
import { formatFor, unitCode, unitLabel } from '../src/index.ts';

const CODES = ['C62', 'PR', 'DZN', 'CEN', 'MIL', 'KGM', 'LTR', 'MTK', 'HUR', 'DAY', 'WEE', 'MON', 'ANN', 'SET', 'XBX', 'XCT', 'XCS', 'XCR', 'XPK', 'XPA', 'XBG', 'XSA', 'XBO', 'XCA', 'XTU', 'XRO', 'XPX', 'XKG', 'XDR', 'XBE', 'XTY', 'XJR', 'LS', 'E48'];

it('reads every word as one unit only', () => {
  expect(['ml', 'dozen', 'boîte', 'ton', 'litre', 'pack', 'rolle', 'lfm'].map(unitCode)).toEqual(['MLT', 'DZN', 'XBX', 'TNE', 'LTR', 'XPK', 'XRO', 'MTR']);
});

describe('units in other languages', () => {
  it.each(['en', 'de', 'fr', 'nl', 'tr'])('can be typed in %s the way they are shown', (language) => {
    const wrong = CODES.filter((code) => unitLabel(unitCode(unitLabel(code, language))) !== unitLabel(code));
    expect(wrong.map((code) => `${code}: ${unitLabel(code, language)} was read as ${unitCode(unitLabel(code, language))}`)).toEqual([]);
  });

  it('are found in capital letters too', () => {
    expect(['ADET', 'KOLİ', 'KOLI', 'TAKIM', 'ŞİŞE', 'KUTU', 'STÜCK', 'FLASCHEN'].map(unitCode)).toEqual(['C62', 'XCT', 'XCT', 'SET', 'XBO', 'XBX', 'C62', 'XBO']);
  });

  it('stand next to numbers written the local way', () => {
    const show = (locale: string) => [formatFor(locale).quantity('1234.5', 'C62'), formatFor(locale).quantity('2', 'KGM'), formatFor(locale).percent('12.5')].map((t) => t.replace(/[\u00a0\u202f]/g, ' '));
    expect(show('en-GB')).toEqual(['1,234.5 pc', '2 kg', '12.5%']);
    expect(show('de-DE')).toEqual(['1.234,5 Stk.', '2 kg', '12,5 %']);
    expect(show('fr-FR')).toEqual(['1 234,5 pce', '2 kg', '12,5 %']);
    expect(show('nl-NL')).toEqual(['1.234,5 st', '2 kg', '12,5%']);
    expect(show('tr-TR')).toEqual(['1.234,5 adet', '2 kg', '%12,5']);
  });
});
