import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import {
  INVOICE_FIELDS,
  PRICE_LIST_FIELDS,
  auditSupplier,
  comparePriceLists,
  guessColumns,
  priceIndex,
  readCsv,
  readInvoiceTable,
  readPriceList,
  readWorkbook,
  type Sheet,
} from '../src/index.ts';
import { numberStyle, parseDate, parseNumber } from '../src/tables/values.ts';
import { bytes, invoice, line } from './helpers.ts';

const rowsOf = (csv: string) => (readWorkbook(bytes(csv))[0] as Sheet).rows;
const list = (csv: string) => {
  const rows = rowsOf(csv);
  const guess = guessColumns(rows, PRICE_LIST_FIELDS);
  return { guess, ...readPriceList(rows, guess.header, guess.columns) };
};

describe('CSV', () => {
  it('handles quotes, line breaks in cells and every usual separator', () => {
    expect(readCsv('a;b\n"x; ""y""\nz";2\n')).toEqual([['a', 'b'], ['x; "y"\nz', '2']]);
    expect(readCsv('a\tb\r\n1\t2')).toEqual([['a', 'b'], ['1', '2']]);
    expect(readCsv('sep=,\na,b\n1,2')).toEqual([['a', 'b'], ['1', '2']]);
    expect(readCsv('code;price\nA;1,50\nB;2,75')[1]).toEqual(['A', '1,50']);
  });

  it('reads files saved in the old Windows code page', () => {
    const latin = Uint8Array.from('Bezeichnung;Preis\nK\u00e4se;4,50', (c) => c.charCodeAt(0));
    expect(readWorkbook(latin)[0]?.rows[1]).toEqual(['Käse', '4,50']);
  });
});

describe('numbers and dates', () => {
  it.each([
    [['1.234,50', '12,00'], 'comma'],
    [['1,234.50', '12.00'], 'point'],
    [['1.234', '5,5'], 'comma'],
    [['0.125', '1.250'], 'point'],
    [['1.234.567'], 'comma'],
    [['12', '15'], 'point'],
  ])('sees how %j is written', (cells, style) => {
    expect(numberStyle(cells)).toBe(style);
  });

  it.each([
    ['€ 1.234,50', 'comma', '1234.50'],
    ['1 234,5', 'comma', '1234.5'],
    ["1'234.50 CHF", 'point', '1234.50'],
    ['-3,2', 'comma', '-3.2'],
    ['(3.20)', 'point', '-3.20'],
    ['.5', 'point', '0.5'],
    ['on request', 'point', null],
  ])('reads %s', (cell, style, expected) => {
    expect(parseNumber(cell, style as 'point' | 'comma')).toBe(expected);
  });

  it.each([
    ['2026-03-01', '2026-03-01'],
    ['01.03.2026', '2026-03-01'],
    ['1/3/26', '2026-03-01'],
    ['31.02.2026', null],
    ['soon', null],
  ])('reads the date %s', (cell, expected) => expect(parseDate(cell)).toBe(expected));
});

describe('price lists', () => {
  it.each([
    ['English', 'Item code,Description,Net price,Unit\nA1,Bolt,0.12,pcs'],
    ['German', 'Artikelnummer;Bezeichnung;Listenpreis;Nettopreis;Einheit\nA1;Schraube;0,20;0,12;Stk'],
    ['French', 'Référence;Désignation;Prix unitaire HT;Unité\nA1;Vis;0,12;pièce'],
    ['Dutch', 'Artikelcode;Omschrijving;Nettoprijs;Eenheid\nA1;Bout;0,12;stuks'],
    ['Italian', 'Codice articolo;Descrizione;Prezzo netto;Unità di misura\nA1;Vite;0,12;pz'],
    ['Spanish', 'Referencia;Descripción;Precio neto;Unidad\nA1;Tornillo;0,12;ud'],
    ['Polish', 'Indeks;Nazwa;Cena netto;JM\nA1;Śruba;0,12;szt'],
    ['Turkish', 'Stok Kodu;Ürün Adı;Net Fiyat;Birim\nA1;Vida;0,12;adet'],
  ])('understands %s headings', (_, csv) => {
    const { entries, problems } = list(csv);
    expect(problems).toEqual([]);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ code: 'A1', price: '0.12', unit: 'C62', per: '1' });
  });

  it('finds the headings below a title block and skips section rows', () => {
    const { guess, entries, skipped } = list('Example Ltd;;;\nPrice list 2026;;;\n;;;\nCode;Name;Price;Min qty\nFASTENERS;;;\nA1;Bolt;0,12;\nA1;Bolt;0,10;1000\n');
    expect(guess.header).toBe(2);
    expect(entries.map((e) => [e.price, e.minQuantity])).toEqual([['0.12', '0'], ['0.10', '1000']]);
    expect(skipped).toBe(1);
  });

  it('names products without a usable price, but not titles and repeated headings', () => {
    const { entries, problems, skipped } = list('Code;Name;Price\nA1;Bolt;0,12\nSCREWS;;\nA2;Nut;\nA3;Washer;on request\nCode;Name;Price\nA4;Ring;0,30\n');
    expect(entries.map((e) => e.code)).toEqual(['A1', 'A4']);
    expect(problems).toEqual([
      { row: 4, message: 'Nut has no price.' },
      { row: 5, message: '“on request” is not a price (Washer).' },
    ]);
    expect(skipped).toBe(2);
  });

  it('reports what it cannot use, with the row number', () => {
    const { entries, problems } = list('Code;Name;Price\nA1;Bolt;0,12\nA1;Bolt;0,15\nA2;Nut;0\n;;5,00\n');
    expect(entries).toHaveLength(1);
    expect(problems.map((p) => p.row)).toEqual([3, 4, 5]);
  });

  it('compares two versions', () => {
    const before = list('Code;Name;Price;Unit\nA;Oil;10,00;l\nB;Salt;1,00;kg\nC;Rice;2,00;kg\nD;Tape;3,00;pcs').entries;
    const after = list('Code;Name;Price;Unit\nA;Oil;10,50;l\nB;Salt;900,00;t\nC;Rice;2,00;kg\nE;Glue;4,00;pcs').entries;
    expect(comparePriceLists(before, after).map((c) => [c.kind, (c.after ?? c.before)?.name, c.percent])).toEqual([
      ['raised', 'Oil', '5'],
      ['lowered', 'Salt', '-10'],
      ['same', 'Rice', '0'],
      ['added', 'Glue', null],
      ['removed', 'Tape', null],
    ]);
  });
});

describe('Excel', () => {
  const workbook = (sheet: string, strings: string[] = []) =>
    zipSync({
      '[Content_Types].xml': strToU8('<Types/>'),
      'xl/workbook.xml': strToU8('<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Prices" sheetId="1" r:id="rId1"/></sheets></workbook>'),
      'xl/_rels/workbook.xml.rels': strToU8('<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'),
      'xl/styles.xml': strToU8('<styleSheet><numFmts><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/><xf numFmtId="4"/></cellXfs></styleSheet>'),
      'xl/sharedStrings.xml': strToU8(`<sst>${strings.map((s) => `<si><t>${s}</t></si>`).join('')}</sst>`),
      'xl/worksheets/sheet1.xml': strToU8(`<worksheet><sheetData>${sheet}</sheetData></worksheet>`),
    });

  it('reads text, numbers and dates, and keeps columns in place', () => {
    const data = workbook(
      '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="inlineStr"><is><t>Price</t></is></c></row><row r="2"><c r="A2" s="1"><v>46082</v></c><c r="B2" s="2"><v>46082</v></c><c r="C2" s="3"><v>12.340000000000002</v></c></row>',
      ['Date &amp; time'],
    );
    expect(readWorkbook(data)[0]).toEqual({ name: 'Prices', rows: [['Date & time', '', 'Price'], ['2026-03-01', '2026-03-01', '12.34']] });
  });

  it('says how to convert files in other formats', () => {
    const old = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
    const wide = [...'EncryptedPackage'].flatMap((c) => [c.charCodeAt(0), 0]);
    expect(() => readWorkbook(new Uint8Array(old))).toThrow('old Excel file (.xls)');
    expect(() => readWorkbook(new Uint8Array([...old, 0, 0, ...wide]))).toThrow('protected with a password');
    expect(() => readWorkbook(new TextEncoder().encode('%PDF-1.7'))).toThrow('This is a PDF');
    expect(() => readWorkbook(new Uint8Array([65, 59, 66, 0, 1, 2]))).toThrow('not an Excel or CSV file');
    expect(() => readWorkbook(zipSync({ mimetype: strToU8('application/vnd.oasis.opendocument.spreadsheet'), 'content.xml': strToU8('<x/>') }))).toThrow('OpenDocument');
  });

  it('refuses something that only looks like a workbook', () => {
    expect(() => readWorkbook(zipSync({ 'a.txt': strToU8('x') }))).toThrow(/not an Excel workbook/);
  });
});

describe('invoice lines from a spreadsheet', () => {
  const csv = 'Supplier;Invoice no;Date;Item;Qty;Unit;Price;Total;VAT %\nAlba;17;02.03.2026;Oil;10;l;4,00;40,00;21\nAlba;17;02.03.2026;Salt;5;kg;1,00;5,00;21\nBerg;9;03.03.2026;Tape;2;pcs;3,00;7,00;21\n;;;;;;;;\nBerg;10;someday;Tape;2;pcs;3,00;6,00;21\n';
  const rows = rowsOf(csv);
  const guess = guessColumns(rows, INVOICE_FIELDS);
  const { invoices, problems } = readInvoiceTable(rows, guess.header, guess.columns, { supplierName: null, currency: 'EUR' });

  it('groups lines into invoices', () => {
    expect(invoices.map((i) => [i.seller.name, i.number, i.issueDate, i.lines.length, i.totals.net, i.totals.gross])).toEqual([
      ['Alba', '17', '2026-03-02', 2, '45', '54.45'],
      ['Berg', '9', '2026-03-03', 1, '7', '8.47'],
    ]);
    expect(problems).toEqual([{ row: 5, message: 'The date "someday" could not be read.' }]);
  });

  it('still checks each line', () => {
    const marks = auditSupplier({ invoices: [{ id: 'b', invoice: invoices[1]! }] }).marks;
    expect(marks[0]).toMatchObject({ rule: 'line_math', impact: '1.00' });
  });
});

describe('price index', () => {
  it('weighs each increase by what is spent on it', () => {
    const buy = (issueDate: string, oil: string, salt: string) =>
      invoice({ issueDate, lines: [line({ price: oil, quantity: '9' }), line({ sellerCode: 'S', name: 'Salt', price: salt, quantity: '10' })] });
    const { items } = auditSupplier({ invoices: [buy('2026-01-01', '10.00', '1.00'), buy('2026-02-01', '11.00', '1.00')].map((i) => ({ id: i.number, invoice: i })) });
    const index = priceIndex(items, 'EUR');
    expect(index[0]).toEqual({ date: '2026-01-01', value: '100.00' });
    // Oil is 189 of 209 euros spent and rose 10%.
    expect(Number(index[1]?.value)).toBeCloseTo(100 + (10 * 189) / 209, 1);
  });

  it('notices that a smaller pack at the same price is an increase', () => {
    const buy = (issueDate: string, name: string) => invoice({ issueDate, lines: [line({ name, price: '20.00' })] });
    const { items } = auditSupplier({ invoices: [buy('2026-01-01', 'Cream 5 l'), buy('2026-02-01', 'Cream 4 l')].map((i) => ({ id: i.number, invoice: i })) });
    expect(items[0]).toMatchObject({ pack: { first: '5 l', now: '4 l' }, points: [{ price: '20', comparable: '20' }, { price: '20', comparable: '25' }] });
    expect(priceIndex(items, 'EUR')[1]?.value).toBe('125.00');
  });
});
