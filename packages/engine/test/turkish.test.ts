import { describe, expect, it } from 'vitest';
import { auditSupplier, isReturnInvoice, normaliseId, readXmlInvoices, unitLabel, type Invoice } from '../src/index.ts';

/**
 * Turkish e-Fatura files, written by hand after the official structure (UBL-TR 1.2) with everything around the data that
 * real programs add: a signature, the style sheet for printing, the tax office and several company numbers.
 */
interface Line {
  name: string;
  quantity: string;
  price: string;
  net: string;
  unit?: string;
  discount?: string;
  /** Percent, amount and code of each tax. 0015 is KDV, the Turkish VAT. */
  taxes?: [percent: string, amount: string, code: string][];
}
interface Draft {
  type?: string;
  lines: Line[];
  net: string;
  tax: string;
  payable: string;
  /** What the programs call the sum of the goods, before or after discounts. */
  goods?: string;
  discounts?: string;
  /** The discount once more, for the whole invoice. */
  repeated?: boolean;
  taxes?: [taxable: string, percent: string, amount: string, code: string][];
  withheld?: [taxable: string, percent: string, amount: string];
  corrects?: string;
}

const money = (tag: string, value: string) => `<cbc:${tag} currencyID="TRY">${value}</cbc:${tag}>`;
const scheme = (code: string) => `<cac:TaxCategory><cac:TaxScheme><cbc:Name>${code === '0015' ? 'Gerçek Usulde KDV' : 'ÖTV'}</cbc:Name><cbc:TaxTypeCode>${code}</cbc:TaxTypeCode></cac:TaxScheme></cac:TaxCategory>`;
const subtotal = ([taxable, percent, amount, code]: [string, string, string, string]) =>
  `<cac:TaxSubtotal>${money('TaxableAmount', taxable)}${money('TaxAmount', amount)}<cbc:CalculationSequenceNumeric>1</cbc:CalculationSequenceNumeric><cbc:Percent>${percent}</cbc:Percent>${scheme(code)}</cac:TaxSubtotal>`;
const party = (vkn: string, name: string, office: string) => `<cac:Party><cbc:WebsiteURI>www.example.com</cbc:WebsiteURI>
<cac:PartyIdentification><cbc:ID schemeID="MERSISNO">0123456789000015</cbc:ID></cac:PartyIdentification><cac:PartyIdentification><cbc:ID schemeID="${vkn.length === 11 ? 'TCKN' : 'VKN'}">${vkn}</cbc:ID></cac:PartyIdentification>
<cac:PartyName><cbc:Name>${name}</cbc:Name></cac:PartyName><cac:PostalAddress><cbc:StreetName>Örnek Sokak</cbc:StreetName><cbc:BuildingNumber>5</cbc:BuildingNumber><cbc:CitySubdivisionName>Kadıköy</cbc:CitySubdivisionName><cbc:CityName>İstanbul</cbc:CityName><cac:Country><cbc:IdentificationCode>TR</cbc:IdentificationCode><cbc:Name>Türkiye</cbc:Name></cac:Country></cac:PostalAddress>
<cac:PartyTaxScheme><cac:TaxScheme><cbc:Name>${office}</cbc:Name></cac:TaxScheme></cac:PartyTaxScheme></cac:Party>`;

function eFatura(number: string, date: string, draft: Draft): Invoice {
  const discounts = draft.discounts ?? '0';
  const xml = `<?xml version="1.0" encoding="UTF-8"?><?xml-stylesheet type="text/xsl" href="general.xslt"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2" xmlns:ext="urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2" xmlns:ds="http://www.w3.org/2000/09/xmldsig#">
<ext:UBLExtensions><ext:UBLExtension><ext:ExtensionContent><ds:Signature><ds:SignedInfo><ds:Reference URI=""/></ds:SignedInfo><ds:SignatureValue>AAAA</ds:SignatureValue></ds:Signature></ext:ExtensionContent></ext:UBLExtension></ext:UBLExtensions>
<cbc:UBLVersionID>2.1</cbc:UBLVersionID><cbc:CustomizationID>TR1.2</cbc:CustomizationID><cbc:ProfileID>TEMELFATURA</cbc:ProfileID><cbc:ID>${number}</cbc:ID><cbc:CopyIndicator>false</cbc:CopyIndicator><cbc:UUID>5f0c9a52-7f1b-4c57-9d3a-0d5a6a7b8c9d</cbc:UUID><cbc:IssueDate>${date}</cbc:IssueDate><cbc:IssueTime>10:15:00</cbc:IssueTime><cbc:InvoiceTypeCode>${draft.type ?? 'SATIS'}</cbc:InvoiceTypeCode><cbc:Note>Yalnız BİNSEKSEN TL</cbc:Note><cbc:DocumentCurrencyCode>TRY</cbc:DocumentCurrencyCode><cbc:LineCountNumeric>${draft.lines.length}</cbc:LineCountNumeric>
${draft.corrects ? `<cac:BillingReference><cac:InvoiceDocumentReference><cbc:ID>${draft.corrects}</cbc:ID><cbc:IssueDate>2026-01-10</cbc:IssueDate><cbc:DocumentTypeCode>IADE</cbc:DocumentTypeCode></cac:InvoiceDocumentReference></cac:BillingReference>` : ''}
<cac:AdditionalDocumentReference><cbc:ID>1</cbc:ID><cbc:IssueDate>${date}</cbc:IssueDate><cbc:DocumentType>XSLT</cbc:DocumentType><cac:Attachment><cbc:EmbeddedDocumentBinaryObject characterSetCode="UTF-8" encodingCode="Base64" filename="general.xslt" mimeCode="application/xml">PHhzbDpzdHlsZXNoZWV0Lz4=</cbc:EmbeddedDocumentBinaryObject></cac:Attachment></cac:AdditionalDocumentReference>
<cac:AccountingSupplierParty>${party('1234567890', 'Örnek Gıda A.Ş.', 'KADIKÖY')}</cac:AccountingSupplierParty><cac:AccountingCustomerParty>${party('9876543210', 'Fırın Ltd. Şti.', 'ÜSKÜDAR')}</cac:AccountingCustomerParty>
${draft.repeated ? `<cac:AllowanceCharge><cbc:ChargeIndicator>false</cbc:ChargeIndicator>${money('Amount', discounts)}</cac:AllowanceCharge>` : ''}
<cac:TaxTotal>${money('TaxAmount', draft.tax)}${(draft.taxes ?? [[draft.net, '20', draft.tax, '0015']]).map(subtotal).join('')}</cac:TaxTotal>
${draft.withheld ? `<cac:WithholdingTaxTotal>${money('TaxAmount', draft.withheld[2])}<cac:TaxSubtotal>${money('TaxableAmount', draft.withheld[0])}${money('TaxAmount', draft.withheld[2])}<cbc:Percent>${draft.withheld[1]}</cbc:Percent><cac:TaxCategory><cac:TaxScheme><cbc:Name>YEMEK SERVİS HİZMETİ</cbc:Name><cbc:TaxTypeCode>604</cbc:TaxTypeCode></cac:TaxScheme></cac:TaxCategory></cac:TaxSubtotal></cac:WithholdingTaxTotal>` : ''}
<cac:LegalMonetaryTotal>${money('LineExtensionAmount', draft.goods ?? draft.net)}${money('TaxExclusiveAmount', draft.net)}${money('TaxInclusiveAmount', String(Number(draft.net) + Number(draft.tax)))}${money('AllowanceTotalAmount', discounts)}${money('PayableAmount', draft.payable)}</cac:LegalMonetaryTotal>
${draft.lines
  .map(
    (line, i) => `<cac:InvoiceLine><cbc:ID>${i + 1}</cbc:ID><cbc:InvoicedQuantity unitCode="${line.unit ?? 'NIU'}">${line.quantity}</cbc:InvoicedQuantity>${money('LineExtensionAmount', line.net)}
${line.discount ? `<cac:AllowanceCharge><cbc:ChargeIndicator>false</cbc:ChargeIndicator><cbc:MultiplierFactorNumeric>0.10</cbc:MultiplierFactorNumeric>${money('Amount', line.discount)}${money('BaseAmount', String(Number(line.quantity) * Number(line.price)))}</cac:AllowanceCharge>` : ''}
<cac:TaxTotal>${money('TaxAmount', '0')}${(line.taxes ?? [['20', '0', '0015']]).map(([percent, amount, code]) => subtotal([line.net, percent, amount, code])).join('')}</cac:TaxTotal>
<cac:Item><cbc:Name>${line.name}</cbc:Name><cac:SellersItemIdentification><cbc:ID>K-${i + 1}</cbc:ID></cac:SellersItemIdentification></cac:Item><cac:Price>${money('PriceAmount', line.price)}</cac:Price></cac:InvoiceLine>`,
  )
  .join('')}
</Invoice>`;
  return readXmlInvoices(xml)[0] as Invoice;
}

const marks = (...invoices: Invoice[]) => auditSupplier({ invoices: invoices.map((invoice, i) => ({ id: String(i), invoice })) }).marks;
const flour = { name: 'Un 50 kg', quantity: '10', price: '100', net: '900', discount: '100' };
const right: Draft = { lines: [flour], goods: '1000', discounts: '100', net: '900', tax: '180', payable: '1080' };

describe('Turkish invoices', () => {
  it('give the company, its tax number and pieces in words', () => {
    const invoice = eFatura('ORN2026000000001', '2026-01-10', right);
    expect(invoice.seller).toMatchObject({ name: 'Örnek Gıda A.Ş.', vatId: '1234567890', country: 'TR' });
    expect(invoice.buyer.vatId).toBe('9876543210');
    expect(unitLabel(invoice.lines[0]?.unit ?? '', 'tr')).toBe('adet');
    expect(invoice.lines[0]?.vatRate).toBe('20');
  });

  it('keep the number of a person out of the places where VAT numbers are shown', () => {
    const xml = (id: string) => `<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:x" xmlns:cbc="urn:y"><cbc:ID>1</cbc:ID><cbc:IssueDate>2026-01-10</cbc:IssueDate><cbc:DocumentCurrencyCode>TRY</cbc:DocumentCurrencyCode><cac:AccountingSupplierParty><cac:Party><cac:PartyIdentification><cbc:ID schemeID="TCKN">${id}</cbc:ID></cac:PartyIdentification></cac:Party></cac:AccountingSupplierParty></Invoice>`;
    expect(readXmlInvoices(xml('11111111111'))[0]?.seller).toMatchObject({ vatId: null, taxId: '11111111111' });
  });

  it('accept a tax number with and without the country', () => {
    expect(['TR 123 456 7890', '1234567890', 'TR11111111111', 'BE0123456789', 'TR12'].map(normaliseId)).toEqual(['1234567890', '1234567890', '11111111111', 'BE0123456789', 'TR12']);
  });

  // The rules leave room for where a discount is shown, and programs use all of it. None of these is a mistake.
  it.each<[string, Draft]>([
    ['after the discount', right],
    ['with the discount repeated for the whole invoice', { ...right, repeated: true }],
    ['before the discount', { ...right, lines: [{ ...flour, net: '1000' }] }],
    ['before the discount, repeated', { ...right, lines: [{ ...flour, net: '1000' }], repeated: true }],
  ])('add up with lines %s', (_, draft) => {
    const invoice = eFatura('ORN2026000000001', '2026-01-10', draft);
    expect(invoice.lines[0]?.net).toBe('900');
    expect(marks(invoice)).toEqual([]);
  });

  it('are still marked when a discount is shown but not taken off', () => {
    const invoice = eFatura('ORN2026000000001', '2026-01-10', { ...right, lines: [{ ...flour, net: '1000' }], net: '1000', tax: '200', payable: '1200' });
    expect(marks(invoice).map((m) => [m.rule, m.impact])).toEqual([['line_math', '100.00']]);
  });

  it('may leave VAT for the customer to pay to the state (tevkifat)', () => {
    const invoice = eFatura('ORN2026000000002', '2026-01-10', {
      type: 'TEVKIFAT',
      lines: [{ name: 'Yemek servisi', quantity: '1', price: '1000', net: '1000' }],
      net: '1000',
      tax: '200',
      withheld: ['200', '50', '100'],
      payable: '1100',
    });
    expect(invoice.totals).toMatchObject({ withheld: '100', payable: '1100' });
    expect(marks(invoice)).toEqual([]);
  });

  it('may carry other taxes, in percent or as an amount per piece', () => {
    const base = { name: 'Gazoz', quantity: '100', price: '10', net: '1000' };
    const percent = eFatura('ORN2026000000003', '2026-01-10', {
      lines: [{ ...base, taxes: [['10', '100', '0071'], ['20', '220', '0015']] }],
      net: '1000',
      tax: '320',
      taxes: [['1000', '10', '100', '0071'], ['1100', '20', '220', '0015']],
      payable: '1320',
    });
    const fixed = eFatura('ORN2026000000004', '2026-02-10', {
      lines: [{ ...base, taxes: [['0', '35.50', '0071'], ['20', '207.10', '0015']] }],
      net: '1000',
      tax: '242.60',
      taxes: [['1000', '0', '35.50', '0071'], ['1035.50', '20', '207.10', '0015']],
      payable: '1242.60',
    });
    expect(percent.lines[0]?.vatRate).toBe('20');
    expect(marks(percent, fixed)).toEqual([]);
  });

  it('show price increases like all others', () => {
    const month = (n: string, date: string, price: string) => eFatura(n, date, { lines: [{ name: 'Süt 1 l', quantity: '100', price, net: String(100 * Number(price)) }], net: String(100 * Number(price)), tax: String(20 * Number(price)), payable: String(120 * Number(price)) });
    const found = marks(month('A1', '2026-01-10', '30'), month('A2', '2026-02-10', '30'), month('A3', '2026-03-10', '36'));
    expect(found.map((m) => [m.rule, m.impact])).toEqual([['price_increase', '600.00']]);
  });

  it('say which invoice a return belongs to', () => {
    const invoice = eFatura('IAD2026000000001', '2026-02-01', { ...right, type: 'IADE', corrects: 'ORN2026000000001' });
    expect(invoice).toMatchObject({ kind: 'credit_note', corrects: [{ number: 'ORN2026000000001', issueDate: '2026-01-10' }] });
    expect(isReturnInvoice(invoice)).toBe(true);
  });
});
