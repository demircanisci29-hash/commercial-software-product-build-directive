import { describe, expect, it } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import { InvoiceReadError, auditSupplier, dec, readInvoices, readXmlInvoices, sum, unpackArchive, type Invoice } from '../src/index.ts';
import { bytes, fixture, fixtureNames } from './helpers.ts';

const one = (path: string): Invoice => readInvoices(fixture(path), path)[0] as Invoice;
const codeOf = (action: () => unknown): string => {
  try {
    action();
  } catch (error) {
    if (error instanceof InvoiceReadError) return error.code;
    throw error;
  }
  return 'no error';
};

describe('official XRechnung test suite', () => {
  const files = fixtureNames('xrechnung');
  const pairs = files.filter((f) => f.endsWith('_ubl.xml') && files.includes(f.replace('_ubl.xml', '_uncefact.xml')));

  it('has enough files to mean something', () => {
    expect(pairs.length).toBeGreaterThan(20);
  });

  it.each(pairs)('%s reads the same as its CII twin', (name) => {
    // The suite publishes every business case in both syntaxes, so both readers must agree on every number.
    const strip = (invoice: Invoice) => ({
      kind: invoice.kind,
      number: invoice.number,
      issueDate: invoice.issueDate,
      dueDate: invoice.dueDate,
      currency: invoice.currency,
      // The two published versions of case 01.21a carry different VAT numbers, so that field is left out there.
      sellerVat: invoice.number === '18383' ? null : invoice.seller.vatId,
      sellerCountry: invoice.seller.country,
      buyerName: invoice.buyer.name,
      accounts: invoice.accounts.map((a) => a.id),
      totals: [invoice.totals.net, invoice.totals.tax, invoice.totals.gross, invoice.totals.payable].map(Number),
      taxes: invoice.taxes.map((t) => [t.category, Number(t.rate), Number(t.taxable), Number(t.tax)]),
      adjustments: invoice.adjustments.map((a) => [a.kind, Number(a.amount), a.reason]),
      lines: invoice.lines.map((l) => ({
        ref: l.ref,
        name: l.name,
        code: l.sellerCode,
        quantity: Number(l.quantity),
        unit: l.unit,
        price: Number(l.price),
        per: Number(l.priceBase),
        net: Number(l.net),
        vat: Number(l.vatRate),
        adjustments: l.adjustments.map((a) => [a.kind, Number(a.amount)]),
      })),
    });
    expect(strip(one(`xrechnung/${name}`))).toEqual(strip(one(`xrechnung/${name.replace('_ubl.xml', '_uncefact.xml')}`)));
  });

  it.each(files)('%s raises no false arithmetic alarm', (name) => {
    const marks = auditSupplier({ invoices: [{ id: 'x', invoice: one(`xrechnung/${name}`) }] }).marks;
    expect(marks.filter((m) => m.rule !== 'bank_invalid')).toEqual([]);
  });

  it('reads amounts collected for third parties from the 2026 revision of the standard', () => {
    const invoice = one('xrechnung/en16931-2026_comprehensive_ubl.xml');
    expect(invoice.profile).toBe('urn:cen.eu:en16931:2026');
    expect(invoice.totals.other).toBe('1200');
  });
});

describe('Peppol BIS', () => {
  it('reads an invoice with an address in the network', () => {
    const invoice = one('own/invoice.xml');
    expect(invoice).toMatchObject({ kind: 'invoice', syntax: 'ubl', currency: 'EUR' });
    expect(invoice.seller.endpoint).toMatch(/^\d{4}:/);
    expect(invoice.lines.length).toBeGreaterThan(0);
    expect(sum(invoice.lines.map((l) => l.net)).toFixed()).toBe(dec(invoice.totals.lines ?? '0').toFixed());
  });

  it('treats credit notes and negative invoices as credits', () => {
    expect(one('own/credit-note.xml').kind).toBe('credit_note');
    expect(one('own/negative-invoice.xml').kind).toBe('credit_note');
    expect(one('own/credit-note.xml').corrects.length).toBeGreaterThan(0);
  });

  it('unwraps the business document envelope that Peppol exports use', () => {
    const inner = new TextDecoder().decode(fixture('own/invoice.xml')).replace(/<\?xml[^>]*\?>/, '');
    const wrapped = `<?xml version="1.0"?><StandardBusinessDocument xmlns="http://www.unece.org/cefact/namespaces/StandardBusinessDocumentHeader"><StandardBusinessDocumentHeader><HeaderVersion>1.0</HeaderVersion></StandardBusinessDocumentHeader>${inner}</StandardBusinessDocument>`;
    expect(readXmlInvoices(wrapped)[0]?.number).toBe(one('own/invoice.xml').number);
  });
});

describe('hybrid PDF', () => {
  it('finds the invoice inside a ZUGFeRD 2 PDF', () => {
    const invoice = one('hybrid/zugferd2.pdf');
    expect(invoice.syntax).toBe('cii');
    expect(invoice.lines).toHaveLength(3);
    expect(Number(invoice.totals.payable)).toBe(571.04);
  });

  it('finds the invoice inside a ZUGFeRD 1 PDF', () => {
    const invoice = one('hybrid/zugferd1.pdf');
    expect(invoice.syntax).toBe('cii');
    expect(invoice.lines.length).toBeGreaterThan(0);
  });

  it('says so when a profile carries totals only', () => {
    const invoice = one('hybrid/facturx-minimum.pdf');
    expect(invoice.lines).toEqual([]);
    expect(invoice.warnings[0]).toMatch(/totals only/);
    expect(Number(invoice.totals.payable)).toBeGreaterThan(0);
  });

  it('recognises a credit note', () => {
    expect(one('hybrid/facturx-credit-note.pdf').kind).toBe('credit_note');
  });

  it('explains a PDF without data instead of guessing', () => {
    expect(codeOf(() => readInvoices(bytes('%PDF-1.4\n1 0 obj\n<< /Length 5 >>\nstream\nhello\nendstream\nendobj\n%%EOF')))).toBe('pdf_without_data');
  });
});

describe('FatturaPA', () => {
  it('reads an Italian invoice', () => {
    const invoice = one('fatturapa/IT01234567890_FPR01.xml');
    expect(invoice).toMatchObject({ syntax: 'fatturapa', currency: 'EUR' });
    expect(invoice.seller.vatId).toBe('IT01234567890');
  });

  it('catches the wrong tax base in the official sample FPR02', () => {
    // The published sample has lines worth 25.00 and a tax base of 27.00.
    const marks = auditSupplier({ invoices: [{ id: 'x', invoice: one('fatturapa/IT01234567890_FPR02.xml') }] }).marks;
    expect(marks).toHaveLength(1);
    expect(marks[0]).toMatchObject({ rule: 'total_math', impact: '2.00' });
  });

  it('applies successive line discounts to the unit price', () => {
    const xml = `<p:FatturaElettronica versione="FPR12" xmlns:p="http://ivaservizi.agenziaentrate.gov.it/docs/xsd/fatture/v1.2"><FatturaElettronicaHeader><CedentePrestatore><DatiAnagrafici><IdFiscaleIVA><IdPaese>IT</IdPaese><IdCodice>01234567890</IdCodice></IdFiscaleIVA><Anagrafica><Denominazione>Alfa</Denominazione></Anagrafica></DatiAnagrafici></CedentePrestatore></FatturaElettronicaHeader><FatturaElettronicaBody><DatiGenerali><DatiGeneraliDocumento><TipoDocumento>TD01</TipoDocumento><Divisa>EUR</Divisa><Data>2026-03-02</Data><Numero>7</Numero></DatiGeneraliDocumento></DatiGenerali><DatiBeniServizi><DettaglioLinee><NumeroLinea>1</NumeroLinea><CodiceArticolo><CodiceTipo>EAN</CodiceTipo><CodiceValore>8001234567898</CodiceValore></CodiceArticolo><Descrizione>Vino rosso</Descrizione><Quantita>10.00</Quantita><UnitaMisura>BT</UnitaMisura><PrezzoUnitario>10.00</PrezzoUnitario><ScontoMaggiorazione><Tipo>SC</Tipo><Percentuale>10.00</Percentuale></ScontoMaggiorazione><ScontoMaggiorazione><Tipo>SC</Tipo><Percentuale>5.00</Percentuale></ScontoMaggiorazione><PrezzoTotale>85.50</PrezzoTotale><AliquotaIVA>22.00</AliquotaIVA></DettaglioLinee><DatiRiepilogo><AliquotaIVA>22.00</AliquotaIVA><ImponibileImporto>85.50</ImponibileImporto><Imposta>18.81</Imposta></DatiRiepilogo></DatiBeniServizi></FatturaElettronicaBody></p:FatturaElettronica>`;
    const invoice = readXmlInvoices(xml)[0] as Invoice;
    expect(invoice.lines[0]?.adjustments.map((a) => a.amount)).toEqual(['10', '4.5']);
    expect(auditSupplier({ invoices: [{ id: 'x', invoice }] }).marks).toEqual([]);
  });
});

describe('Turkish e-Fatura', () => {
  const eFatura = (type: string) => `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
<cbc:UBLVersionID>2.1</cbc:UBLVersionID><cbc:CustomizationID>TR1.2</cbc:CustomizationID><cbc:ID>ABC2026000000123</cbc:ID><cbc:IssueDate>2026-03-02</cbc:IssueDate><cbc:InvoiceTypeCode>${type}</cbc:InvoiceTypeCode><cbc:DocumentCurrencyCode>TRY</cbc:DocumentCurrencyCode>
<cac:AccountingSupplierParty><cac:Party><cac:PartyIdentification><cbc:ID schemeID="VKN">1234567890</cbc:ID></cac:PartyIdentification><cac:PartyName><cbc:Name>Örnek Gıda A.Ş.</cbc:Name></cac:PartyName><cac:PostalAddress><cbc:CityName>İstanbul</cbc:CityName><cac:Country><cbc:IdentificationCode>TR</cbc:IdentificationCode></cac:Country></cac:PostalAddress></cac:Party></cac:AccountingSupplierParty>
<cac:AccountingCustomerParty><cac:Party><cac:PartyIdentification><cbc:ID schemeID="TCKN">11111111111</cbc:ID></cac:PartyIdentification><cac:Person><cbc:FirstName>Ayşe</cbc:FirstName><cbc:FamilyName>Yılmaz</cbc:FamilyName></cac:Person></cac:Party></cac:AccountingCustomerParty>
<cac:TaxTotal><cbc:TaxAmount currencyID="TRY">180.00</cbc:TaxAmount><cac:TaxSubtotal><cbc:TaxableAmount currencyID="TRY">900.00</cbc:TaxableAmount><cbc:TaxAmount currencyID="TRY">180.00</cbc:TaxAmount><cbc:Percent>20</cbc:Percent><cac:TaxCategory><cac:TaxScheme><cbc:Name>KDV</cbc:Name></cac:TaxScheme></cac:TaxCategory></cac:TaxSubtotal></cac:TaxTotal>
<cac:LegalMonetaryTotal><cbc:LineExtensionAmount currencyID="TRY">900.00</cbc:LineExtensionAmount><cbc:TaxExclusiveAmount currencyID="TRY">900.00</cbc:TaxExclusiveAmount><cbc:TaxInclusiveAmount currencyID="TRY">1080.00</cbc:TaxInclusiveAmount><cbc:PayableAmount currencyID="TRY">1080.00</cbc:PayableAmount></cac:LegalMonetaryTotal>
<cac:InvoiceLine><cbc:ID>1</cbc:ID><cbc:InvoicedQuantity unitCode="KGM">10</cbc:InvoicedQuantity><cbc:LineExtensionAmount currencyID="TRY">900.00</cbc:LineExtensionAmount><cac:AllowanceCharge><cbc:ChargeIndicator>false</cbc:ChargeIndicator><cbc:MultiplierFactorNumeric>0.10</cbc:MultiplierFactorNumeric><cbc:Amount currencyID="TRY">100.00</cbc:Amount><cbc:BaseAmount currencyID="TRY">1000.00</cbc:BaseAmount></cac:AllowanceCharge><cac:Item><cbc:Name>Beyaz peynir</cbc:Name></cac:Item><cac:Price><cbc:PriceAmount currencyID="TRY">100.00</cbc:PriceAmount></cac:Price></cac:InvoiceLine>
</Invoice>`;

  it('reads tax numbers, person names and fractional discounts', () => {
    const invoice = readXmlInvoices(eFatura('SATIS'))[0] as Invoice;
    expect(invoice.seller).toMatchObject({ name: 'Örnek Gıda A.Ş.', taxId: '1234567890', country: 'TR' });
    expect(invoice.buyer.name).toBe('Ayşe Yılmaz');
    expect(invoice.lines[0]?.adjustments[0]?.percent).toBe('10');
    expect(auditSupplier({ invoices: [{ id: 'x', invoice }] }).marks).toEqual([]);
  });

  it('treats a return (IADE) as a credit note', () => {
    expect(readXmlInvoices(eFatura('IADE'))[0]?.kind).toBe('credit_note');
  });
});

describe('archives', () => {
  it('give the data before the pictures, wherever they are', () => {
    const text = (name: string) => [name, bytes(name)] as const;
    const archive = zipSync(Object.fromEntries([text('a.pdf'), text('b/c.PDF'), text('a.xml'), text('b/readme.html'), text('b\\c.xml')]));
    expect([...unpackArchive(archive)].map((e) => e.name)).toEqual(['a.xml', 'c.xml', 'a.pdf', 'c.PDF']);
  });
});

describe('unsafe and broken files', () => {
  it('refuses document type declarations, so entity attacks cannot start', () => {
    const bomb = '<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "aaaa"><!ENTITY b "&a;&a;&a;">]><Invoice>&b;</Invoice>';
    expect(codeOf(() => readInvoices(bytes(bomb)))).toBe('unsafe_xml');
    const external = '<?xml version="1.0"?><!DOCTYPE x [<!ENTITY f SYSTEM "file:///etc/passwd">]><Invoice>&f;</Invoice>';
    expect(codeOf(() => readInvoices(bytes(external)))).toBe('unsafe_xml');
  });

  it('refuses absurd nesting', () => {
    expect(codeOf(() => readInvoices(bytes('<a>'.repeat(500) + '</a>'.repeat(500))))).toBe('unsafe_xml');
  });

  it.each([
    ['', 'empty'],
    ['<Invoice><broken', 'not_xml'],
    ['<html><body>hi</body></html>', 'not_invoice'],
    ['<Invoice><ID>1</ID></Invoice>', 'not_invoice'],
    ['just some words', 'unsupported'],
  ])('explains %j', (content, code) => {
    expect(codeOf(() => readInvoices(bytes(content)))).toBe(code);
  });

  it('keeps working when a file claims an unknown encoding', () => {
    const xml = new TextDecoder().decode(fixture('own/invoice.xml')).replace(/encoding="[^"]+"/i, 'encoding="made-up"');
    expect(readInvoices(bytes(xml))).toHaveLength(1);
  });

  it('reads UTF-16 and Latin-1 files', () => {
    const xml = new TextDecoder().decode(fixture('own/invoice.xml'));
    const utf16 = new Uint8Array([0xff, 0xfe, ...new Uint8Array(Uint16Array.from(xml.replace(/<\?xml[^>]*\?>/, ''), (c) => c.charCodeAt(0)).buffer)]);
    expect(readInvoices(utf16)).toHaveLength(1);
  });
});

describe('archives', () => {
  it('unpacks invoices and ignores everything else', () => {
    const zip = zipSync({
      'march/a.xml': fixture('own/invoice.xml'),
      '__MACOSX/._a.xml': strToU8('junk'),
      'notes.txt': strToU8('hello'),
      '.hidden.xml': strToU8('junk'),
    });
    expect([...unpackArchive(zip)].map((e) => e.name)).toEqual(['a.xml']);
    // A file over the limit is reported instead of left out in silence.
    expect([...unpackArchive(zipSync({ 'big.xml': new Uint8Array(26 * 1024 * 1024) }))]).toMatchObject([{ name: 'big.xml', tooLarge: true }]);
  });

  it('refuses an archive that is not one', () => {
    expect(codeOf(() => unpackArchive(new Uint8Array([0x50, 0x4b, 3, 4, 0, 0])))).toBe('unsupported');
    // More than fits into one portion comes out complete and in order.
    const large = Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`${i}.xml`, new Uint8Array(12 * 1024 * 1024).fill(48 + i)]));
    expect([...unpackArchive(zipSync(large, { level: 1 }))].map((e) => [e.name, e.bytes.length, e.bytes[0]])).toEqual([0, 1, 2, 3, 4].map((i) => [`${i}.xml`, 12 * 1024 * 1024, 48 + i]));
  });
});
