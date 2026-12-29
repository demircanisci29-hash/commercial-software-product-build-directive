import { isCreditNoteCode, type Adjustment, type Invoice, type InvoiceLine, type Party, type PaymentAccount } from '../model.ts';
import { at, child, childrenOf, clean, textAt, type XmlNode } from '../xml.ts';
import { dec, readDec, sum, type Dec } from '../decimal.ts';
import {
  NO_LINES_WARNING,
  deriveTotals,
  gtin14,
  isoDate,
  normaliseAccount,
  normaliseId,
  numberText,
  missing,
  requireField,
  settleLine,
} from './shared.ts';

/** Turkish e-Fatura type names. IADE is a return, which works like a credit note. */
const RETURN_TYPES = new Set(['IADE', 'TEVKIFATIADE']);
/** The code of VAT (KDV) among the many taxes that a Turkish invoice can carry. */
const TURKISH_VAT = '0015';

/**
 * True for a Turkish return. There, the buyer writes the invoice for what goes back, not the supplier. So on a company's
 * own return the supplier stands where the customer usually does.
 */
export function isReturnInvoice(invoice: Pick<Invoice, 'typeCode'>): boolean {
  return RETURN_TYPES.has(invoice.typeCode?.toUpperCase() ?? '');
}

export function readUbl(root: XmlNode): Invoice {
  const isCreditRoot = root.name === 'CreditNote';
  const typeCode = textAt(root, isCreditRoot ? 'CreditNoteTypeCode' : 'InvoiceTypeCode');
  const currency = requireField(textAt(root, 'DocumentCurrencyCode'), missing.currency).toUpperCase();
  const profile = textAt(root, 'CustomizationID');
  const turkish = /^TR\d/i.test(profile ?? '');
  const totals = child(root, 'LegalMonetaryTotal') ?? child(root, 'RequestedMonetaryTotal');
  const given = {
    lines: childrenOf(root, isCreditRoot ? 'CreditNoteLine' : 'InvoiceLine')
      .map((line, index) => readLine(line, index, turkish))
      .map(settleLine),
    adjustments: childrenOf(root, 'AllowanceCharge').flatMap(readAdjustment),
  };
  const { lines, adjustments } = turkish ? settleTurkishDiscounts(given, numberText(textAt(totals, 'TaxExclusiveAmount'))) : given;

  // A second TaxTotal may give the VAT in the seller's accounting currency. We want the invoice currency.
  const taxTotals = childrenOf(root, 'TaxTotal');
  const taxTotal =
    taxTotals.find((t) => child(t, 'TaxAmount')?.attrs['currencyID'] === currency && child(t, 'TaxSubtotal')) ??
    taxTotals.find((t) => child(t, 'TaxAmount')?.attrs['currencyID'] === currency) ??
    taxTotals[0];

  const warnings: string[] = [];
  if (lines.length === 0) warnings.push(NO_LINES_WARNING);

  const due =
    isoDate(textAt(root, 'DueDate')) ??
    isoDate(textAt(root, 'PaymentMeans/PaymentDueDate')) ??
    isoDate(textAt(root, 'PaymentTerms/PaymentDueDate'));

  const payable = numberText(textAt(totals, 'PayableAmount'));
  const credit =
    isCreditRoot ||
    isCreditNoteCode(typeCode) ||
    isReturnInvoice({ typeCode }) ||
    (readDec(payable)?.lt(0) ?? false) ||
    (readDec(textAt(totals, 'TaxExclusiveAmount'))?.lt(0) ?? false);

  // Amounts collected for third parties are added to the amount due. The 2026 revision of EN 16931 has an element for
  // them (BT-179). The German extension used another one before that.
  const thirdParty = [
    ...childrenOf(root, 'PrepaidPayment').map((p) => textAt(p, 'PaidAmount')),
    ...childrenOf(root, 'CollectionInvoiceLine').map((l) => textAt(l, 'TaxInclusiveLineExtensionAmount')),
  ].flatMap((amount) => numberText(amount) ?? []);
  const withheld = sum(childrenOf(root, 'WithholdingTaxTotal').flatMap((total) => numberText(textAt(total, 'TaxAmount')) ?? []));

  return {
    kind: credit ? 'credit_note' : 'invoice',
    syntax: 'ubl',
    typeCode,
    profile,
    number: requireField(textAt(root, 'ID'), missing.number),
    issueDate: requireField(isoDate(textAt(root, 'IssueDate')), missing.date),
    dueDate: due,
    currency,
    seller: readParty(at(root, 'AccountingSupplierParty/Party')),
    buyer: readParty(at(root, 'AccountingCustomerParty/Party')),
    accounts: readAccounts(root),
    paymentTerms: textAt(root, 'PaymentTerms/Note'),
    orderRef: textAt(root, 'OrderReference/ID'),
    contractRef: textAt(root, 'ContractDocumentReference/ID'),
    corrects: childrenOf(root, 'BillingReference').flatMap((ref) => {
      const doc = child(ref, 'InvoiceDocumentReference', 'CreditNoteDocumentReference');
      const number = textAt(doc, 'ID');
      return number ? [{ number, issueDate: isoDate(textAt(doc, 'IssueDate')) }] : [];
    }),
    notes: childrenOf(root, 'Note').flatMap((n) => clean(n.text) ?? []),
    adjustments,
    taxes: childrenOf(taxTotal, 'TaxSubtotal').map((row) => {
      const rate = numberText(textAt(row, 'TaxCategory/Percent')) ?? numberText(textAt(row, 'Percent'));
      const tax = numberText(textAt(row, 'TaxAmount')) ?? '0';
      // Turkish excise taxes can be an amount per litre or per piece. Then the file says zero percent.
      const perUnit = turkish && taxCode(row) !== TURKISH_VAT && dec(rate ?? 0).eq(0) && !dec(tax).eq(0);
      return { category: textAt(row, 'TaxCategory/ID'), rate: perUnit ? null : rate, taxable: numberText(textAt(row, 'TaxableAmount')) ?? '0', tax };
    }),
    totals: {
      ...(withheld.eq(0) ? {} : { withheld: withheld.toFixed() }),
      ...deriveTotals({
        lines,
        taxSum: numberText(textAt(taxTotal, 'TaxAmount')),
        stated: {
          lines: numberText(textAt(totals, 'LineExtensionAmount')),
          allowances: numberText(textAt(totals, 'AllowanceTotalAmount')),
          charges: numberText(textAt(totals, 'ChargeTotalAmount')),
          net: numberText(textAt(totals, 'TaxExclusiveAmount')),
          tax: numberText(textAt(taxTotal, 'TaxAmount')),
          gross: numberText(textAt(totals, 'TaxInclusiveAmount')),
          prepaid: numberText(textAt(totals, 'PrepaidAmount')),
          rounding: numberText(textAt(totals, 'PayableRoundingAmount')),
          other: thirdParty.length > 0 ? sum(thirdParty).toFixed() : null,
          payable,
        },
      }),
    },
    lines,
    warnings,
  };
}

const taxCode = (subtotal: XmlNode): string | null => textAt(subtotal, 'TaxCategory/TaxScheme/TaxTypeCode');

/**
 * Turkish programs disagree on where a discount belongs. The amount before tax shows what was meant, so nothing changes
 * unless the sums prove it:
 *
 * - Some repeat the discounts of the lines once more for the whole invoice.
 * - Some give the lines before the discount, although the rules say after it.
 */
function settleTurkishDiscounts<T extends { lines: InvoiceLine[]; adjustments: Adjustment[] }>(given: T, net: string | null): T {
  const off = (list: Adjustment[]) => sum(list.filter((a) => a.kind === 'allowance').map((a) => a.amount));
  const inLines = sum(given.lines.map((line) => off(line.adjustments)));
  if (net === null || inLines.lte(0)) return given;
  const same = (a: Dec, b: Dec | string) => a.minus(b).abs().lte('0.02');
  const lineSum = sum(given.lines.map((line) => line.net));
  if (same(lineSum, net)) {
    return same(off(given.adjustments), inLines) ? { ...given, adjustments: given.adjustments.filter((a) => a.kind !== 'allowance') } : given;
  }
  const before = given.lines.every((line) => line.adjustments.length === 0 || same(dec(line.quantity).times(line.price).div(line.priceBase), line.net));
  if (!before || !same(lineSum.minus(inLines), net)) return given;
  return {
    ...given,
    lines: given.lines.map((line) => ({ ...line, net: dec(line.net).minus(off(line.adjustments)).toFixed() })),
    adjustments: same(off(given.adjustments), inLines) ? given.adjustments.filter((a) => a.kind !== 'allowance') : given.adjustments,
  };
}

function readParty(party: XmlNode | null): Party {
  const legal = child(party, 'PartyLegalEntity');
  const schemes = childrenOf(party, 'PartyTaxScheme');
  const vat = schemes.find((s) => textAt(s, 'TaxScheme/ID')?.toUpperCase() === 'VAT');
  const other = schemes.find((s) => s !== vat && textAt(s, 'CompanyID'));
  const ids = childrenOf(party, 'PartyIdentification').flatMap((p) => child(p, 'ID') ?? []);
  // Turkish e-Fatura puts the tax number in PartyIdentification with scheme VKN (company) or TCKN (person).
  const numbered = (scheme: string) => clean(ids.find((id) => id.attrs['schemeID']?.toUpperCase() === scheme)?.text);
  const company = numbered('VKN');
  const person = child(party, 'Person');
  const personName = [textAt(person, 'FirstName'), textAt(person, 'FamilyName')].filter(Boolean).join(' ');
  const endpoint = child(party, 'EndpointID');
  const address = child(party, 'PostalAddress');
  const scheme = endpoint?.attrs['schemeID'];
  const endpointId = clean(endpoint?.text);

  return {
    name: textAt(legal, 'RegistrationName') ?? textAt(party, 'PartyName/Name') ?? (personName || ''),
    // The number of a person identifies them everywhere in Turkey, so it stays out of the places where a VAT number is shown.
    vatId: normaliseId(textAt(vat, 'CompanyID') ?? company),
    taxId: normaliseId(company ?? numbered('TCKN') ?? textAt(other, 'CompanyID')),
    legalId: normaliseId(textAt(legal, 'CompanyID')),
    endpoint: endpointId ? (scheme ? `${scheme}:${endpointId}` : endpointId) : null,
    country: textAt(address, 'Country/IdentificationCode')?.toUpperCase() ?? null,
    email: textAt(party, 'Contact/ElectronicMail'),
    address:
      [
        textAt(address, 'StreetName'),
        textAt(address, 'BuildingNumber'),
        textAt(address, 'AdditionalStreetName'),
        [textAt(address, 'PostalZone'), textAt(address, 'CityName')].filter(Boolean).join(' '),
      ]
        .filter(Boolean)
        .join(', ') || null,
  };
}

function readAccounts(root: XmlNode): PaymentAccount[] {
  const accounts = new Map<string, PaymentAccount>();
  for (const means of childrenOf(root, 'PaymentMeans')) {
    for (const account of childrenOf(means, 'PayeeFinancialAccount')) {
      const id = normaliseAccount(textAt(account, 'ID'));
      if (id && !accounts.has(id)) accounts.set(id, { id, holder: textAt(account, 'Name') });
    }
  }
  return [...accounts.values()];
}

function readAdjustment(node: XmlNode): Adjustment[] {
  const amount = numberText(textAt(node, 'Amount'));
  if (amount === null) return [];
  const factor = readDec(textAt(node, 'MultiplierFactorNumeric'));
  const base = numberText(textAt(node, 'BaseAmount'));
  return [
    {
      kind: textAt(node, 'ChargeIndicator')?.toLowerCase() === 'true' ? 'charge' : 'allowance',
      amount,
      base,
      percent: factor ? percentFromFactor(factor.toFixed(), base, amount) : null,
      reason: textAt(node, 'AllowanceChargeReason'),
      reasonCode: textAt(node, 'AllowanceChargeReasonCode'),
    },
  ];
}

/** Peppol writes 10% as 10, while UBL-TR writes it as 0.10. The amounts tell us which one was meant. */
function percentFromFactor(factor: string, base: string | null, amount: string): string {
  const value = dec(factor);
  if (base && !dec(base).eq(0) && value.lte(1) && value.gt(0)) {
    const asFraction = dec(base).times(value).minus(amount).abs();
    const asPercent = dec(base).times(value).div(100).minus(amount).abs();
    if (asFraction.lt(asPercent)) return value.times(100).toFixed();
  }
  return value.toFixed();
}

function readLine(node: XmlNode, index: number, turkish: boolean): InvoiceLine {
  const item = child(node, 'Item');
  const price = child(node, 'Price');
  const quantityNode = child(node, 'InvoicedQuantity', 'CreditedQuantity');
  const quantity = numberText(clean(quantityNode?.text)) ?? '1';
  const net = numberText(textAt(node, 'LineExtensionAmount')) ?? '0';
  const standard = child(child(item, 'StandardItemIdentification'), 'ID');
  const priceDiscount = child(price, 'AllowanceCharge');
  const taxes = childrenOf(child(node, 'TaxTotal'), 'TaxSubtotal');
  const vat = taxes.find((row) => taxCode(row) === TURKISH_VAT) ?? taxes[0] ?? null;
  const tax = child(item, 'ClassifiedTaxCategory') ?? child(vat, 'TaxCategory');
  const base = numberText(textAt(price, 'BaseQuantity'));
  const unit = quantityNode?.attrs['unitCode']?.trim().toUpperCase() || 'C62';

  return {
    ref: textAt(node, 'ID') ?? String(index + 1),
    name: textAt(item, 'Name') ?? textAt(item, 'Description') ?? `#${index + 1}`,
    description: textAt(item, 'Description'),
    sellerCode: textAt(item, 'SellersItemIdentification/ID'),
    buyerCode: textAt(item, 'BuyersItemIdentification/ID'),
    gtin: gtin14(clean(standard?.text)),
    quantity,
    // Turkish programs write NIU for a piece. Elsewhere it means international units, as on medicine.
    unit: turkish && unit === 'NIU' ? 'C62' : unit,
    net,
    price: numberText(textAt(price, 'PriceAmount')) ?? fallbackPrice(net, quantity),
    priceBase: base && dec(base).gt(0) ? base : '1',
    grossPrice: numberText(textAt(priceDiscount, 'BaseAmount')),
    vatRate: numberText(textAt(tax, 'Percent')) ?? numberText(textAt(vat, 'Percent')),
    vatCategory: textAt(tax, 'ID'),
    adjustments: childrenOf(node, 'AllowanceCharge').flatMap(readAdjustment),
    note: childrenOf(node, 'Note').flatMap((n) => clean(n.text) ?? []).join(' ') || null,
    orderLineRef: textAt(node, 'OrderLineReference/LineID'),
    deliveryDate: isoDate(textAt(node, 'InvoicePeriod/StartDate')) ?? isoDate(textAt(node, 'Delivery/ActualDeliveryDate')),
  };
}

export function fallbackPrice(net: string, quantity: string): string {
  const q = dec(quantity);
  return q.eq(0) ? net : dec(net).div(q).round(6, 1).toFixed();
}
