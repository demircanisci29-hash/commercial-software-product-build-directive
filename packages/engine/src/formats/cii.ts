import { isCreditNoteCode, type Adjustment, type Invoice, type InvoiceLine, type Party, type PaymentAccount } from '../model.ts';
import { at, child, childrenOf, clean, textAt, type XmlNode } from '../xml.ts';
import { dec, readDec, sum } from '../decimal.ts';
import {
  NO_LINES_WARNING,
  deriveTotals,
  gtin14,
  isoDate,
  normaliseAccount,
  normaliseId,
  numberText,
  missing, requireField,
  settleLine,
  UNPRICED_LINES_WARNING,
} from './shared.ts';
import { fallbackPrice } from './ubl.ts';

/**
 * Reads UN/CEFACT Cross Industry Invoices, the syntax inside ZUGFeRD and Factur-X. Version 1 of ZUGFeRD used other
 * element names for the same structure, so most lookups take both.
 */
export function readCii(root: XmlNode): Invoice {
  const document = child(root, 'ExchangedDocument', 'HeaderExchangedDocument');
  const transaction = child(root, 'SupplyChainTradeTransaction', 'SpecifiedSupplyChainTradeTransaction');
  const agreement = child(transaction, 'ApplicableHeaderTradeAgreement', 'ApplicableSupplyChainTradeAgreement');
  const delivery = child(transaction, 'ApplicableHeaderTradeDelivery', 'ApplicableSupplyChainTradeDelivery');
  const settlement = child(transaction, 'ApplicableHeaderTradeSettlement', 'ApplicableSupplyChainTradeSettlement');
  const totals = child(settlement, 'SpecifiedTradeSettlementHeaderMonetarySummation', 'SpecifiedTradeSettlementMonetarySummation');

  const typeCode = textAt(document, 'TypeCode');
  const currency = requireField(textAt(settlement, 'InvoiceCurrencyCode'), missing.currency).toUpperCase();
  const headerDelivery = readDate(at(delivery, 'ActualDeliverySupplyChainEvent/OccurrenceDateTime'));

  const billable = childrenOf(transaction, 'IncludedSupplyChainTradeLineItem').filter(isBillableLine);
  const priced = billable.filter(hasAmount);
  const lines = priced.map(readLine).map(settleLine);

  const taxTotal =
    childrenOf(totals, 'TaxTotalAmount').find((t) => t.attrs['currencyID'] === currency) ?? child(totals, 'TaxTotalAmount');
  const taxes = childrenOf(settlement, 'ApplicableTradeTax').map((row) => ({
    category: textAt(row, 'CategoryCode'),
    rate: numberText(textAt(row, 'RateApplicablePercent')) ?? numberText(textAt(row, 'ApplicablePercent')),
    taxable: numberText(textAt(row, 'BasisAmount')) ?? '0',
    tax: numberText(textAt(row, 'CalculatedAmount')) ?? '0',
  }));

  const terms = childrenOf(settlement, 'SpecifiedTradePaymentTerms');
  const dueDate = terms.map((t) => readDate(child(t, 'DueDateDateTime'))).find((d) => d !== null) ?? null;
  const payable = numberText(textAt(totals, 'DuePayableAmount'));
  const warnings: string[] = [];
  if (lines.length === 0) warnings.push(NO_LINES_WARNING);
  else if (priced.length < billable.length) warnings.push(UNPRICED_LINES_WARNING);

  const negative = [payable, textAt(totals, 'TaxBasisTotalAmount')].some((amount) => readDec(amount)?.lt(0) ?? false);
  const adjustments = childrenOf(settlement, 'SpecifiedFinancialAdjustment').flatMap((a) => numberText(textAt(a, 'ActualAmount')) ?? []);

  return {
    kind: isCreditNoteCode(typeCode) || negative ? 'credit_note' : 'invoice',
    syntax: 'cii',
    typeCode,
    profile:
      textAt(root, 'ExchangedDocumentContext/GuidelineSpecifiedDocumentContextParameter/ID') ??
      textAt(root, 'SpecifiedExchangedDocumentContext/GuidelineSpecifiedDocumentContextParameter/ID'),
    number: requireField(textAt(document, 'ID'), missing.number),
    issueDate: requireField(readDate(child(document, 'IssueDateTime')), missing.date),
    dueDate,
    currency,
    seller: readParty(child(agreement, 'SellerTradeParty')),
    buyer: readParty(child(agreement, 'BuyerTradeParty')),
    accounts: readAccounts(settlement),
    paymentTerms: terms.flatMap((t) => textAt(t, 'Description') ?? []).join(' ') || null,
    orderRef: textAt(agreement, 'BuyerOrderReferencedDocument/IssuerAssignedID') ?? textAt(agreement, 'BuyerOrderReferencedDocument/ID'),
    contractRef:
      textAt(agreement, 'ContractReferencedDocument/IssuerAssignedID') ?? textAt(agreement, 'ContractReferencedDocument/ID'),
    corrects: childrenOf(settlement, 'InvoiceReferencedDocument').flatMap((ref) => {
      const number = textAt(ref, 'IssuerAssignedID') ?? textAt(ref, 'ID');
      return number ? [{ number, issueDate: readDate(child(ref, 'FormattedIssueDateTime')) }] : [];
    }),
    notes: childrenOf(document, 'IncludedNote').flatMap((n) => textAt(n, 'Content') ?? []),
    adjustments: [
      ...childrenOf(settlement, 'SpecifiedTradeAllowanceCharge').flatMap(readAdjustment),
      ...childrenOf(settlement, 'SpecifiedLogisticsServiceCharge').flatMap(readLogisticsCharge),
    ],
    taxes,
    totals: deriveTotals({
      lines,
      taxSum: taxes.length > 0 ? sum(taxes.map((t) => t.tax)).toFixed() : null,
      stated: {
        lines: numberText(textAt(totals, 'LineTotalAmount')),
        allowances: numberText(textAt(totals, 'AllowanceTotalAmount')),
        charges: numberText(textAt(totals, 'ChargeTotalAmount')),
        net: numberText(textAt(totals, 'TaxBasisTotalAmount')),
        tax: numberText(clean(taxTotal?.text)),
        gross: numberText(textAt(totals, 'GrandTotalAmount')),
        prepaid: numberText(textAt(totals, 'TotalPrepaidAmount')),
        rounding: numberText(textAt(totals, 'RoundingAmount')),
        other: adjustments.length > 0 ? sum(adjustments).toFixed() : null,
        payable,
      },
    }),
    lines: headerDelivery ? lines.map((l) => ({ ...l, deliveryDate: l.deliveryDate ?? headerDelivery })) : lines,
    warnings,
  };
}

/** The extended profile adds subtotal and information lines, which must not be counted as goods. */
function isBillableLine(line: XmlNode): boolean {
  const status = textAt(line, 'AssociatedDocumentLineDocument/LineStatusReasonCode')?.toUpperCase();
  if (status === 'GROUP' || status === 'INFORMATION') return false;
  // ZUGFeRD 1 allowed pure text lines without any quantity or total.
  return child(line, 'SpecifiedTradeProduct') !== null || child(line, 'SpecifiedLineTradeSettlement') !== null;
}

function hasAmount(line: XmlNode): boolean {
  const settlement = child(line, 'SpecifiedLineTradeSettlement', 'SpecifiedSupplyChainTradeSettlement');
  const agreement = child(line, 'SpecifiedLineTradeAgreement', 'SpecifiedSupplyChainTradeAgreement');
  return (
    textAt(settlement, 'SpecifiedTradeSettlementLineMonetarySummation/LineTotalAmount') !== null ||
    textAt(settlement, 'SpecifiedTradeSettlementMonetarySummation/LineTotalAmount') !== null ||
    textAt(agreement, 'NetPriceProductTradePrice/ChargeAmount') !== null
  );
}

function readDate(node: XmlNode | null): string | null {
  return isoDate(textAt(node, 'DateTimeString') ?? textAt(node, 'DateTime') ?? clean(node?.text));
}

function readParty(party: XmlNode | null): Party {
  const legal = child(party, 'SpecifiedLegalOrganization');
  const registrations = childrenOf(party, 'SpecifiedTaxRegistration').flatMap((r) => child(r, 'ID') ?? []);
  const vat = registrations.find((id) => id.attrs['schemeID']?.toUpperCase() === 'VA');
  const local = registrations.find((id) => id.attrs['schemeID']?.toUpperCase() === 'FC');
  const uri = at(party, 'URIUniversalCommunication/URIID');
  const endpoint = clean(uri?.text);
  const address = child(party, 'PostalTradeAddress');
  const scheme = uri?.attrs['schemeID'];
  return {
    name: textAt(party, 'Name') ?? textAt(legal, 'TradingBusinessName') ?? '',
    vatId: normaliseId(clean(vat?.text)),
    taxId: normaliseId(clean(local?.text)),
    legalId: normaliseId(textAt(legal, 'ID')),
    endpoint: endpoint ? (scheme ? `${scheme}:${endpoint}` : endpoint) : null,
    country: textAt(address, 'CountryID')?.toUpperCase() ?? null,
    email: textAt(party, 'DefinedTradeContact/EmailURIUniversalCommunication/URIID'),
    address:
      [
        textAt(address, 'LineOne'),
        textAt(address, 'LineTwo'),
        [textAt(address, 'PostcodeCode'), textAt(address, 'CityName')].filter(Boolean).join(' '),
      ]
        .filter(Boolean)
        .join(', ') || null,
  };
}

function readAccounts(settlement: XmlNode | null): PaymentAccount[] {
  const accounts = new Map<string, PaymentAccount>();
  for (const means of childrenOf(settlement, 'SpecifiedTradeSettlementPaymentMeans')) {
    for (const account of childrenOf(means, 'PayeePartyCreditorFinancialAccount')) {
      const id = normaliseAccount(textAt(account, 'IBANID') ?? textAt(account, 'ProprietaryID'));
      if (id && !accounts.has(id)) accounts.set(id, { id, holder: textAt(account, 'AccountName') });
    }
  }
  return [...accounts.values()];
}

function readAdjustment(node: XmlNode): Adjustment[] {
  const amount = numberText(textAt(node, 'ActualAmount'));
  if (amount === null) return [];
  const indicator = textAt(node, 'ChargeIndicator/Indicator') ?? textAt(node, 'ChargeIndicator');
  return [
    {
      kind: indicator?.toLowerCase() === 'true' ? 'charge' : 'allowance',
      amount,
      base: numberText(textAt(node, 'BasisAmount')),
      percent: numberText(textAt(node, 'CalculationPercent')),
      reason: textAt(node, 'Reason'),
      reasonCode: textAt(node, 'ReasonCode'),
    },
  ];
}

function readLogisticsCharge(node: XmlNode): Adjustment[] {
  const amount = numberText(textAt(node, 'AppliedAmount'));
  if (amount === null) return [];
  return [{ kind: 'charge', amount, base: null, percent: null, reason: textAt(node, 'Description'), reasonCode: null }];
}

function readLine(node: XmlNode, index: number): InvoiceLine {
  const doc = child(node, 'AssociatedDocumentLineDocument');
  const product = child(node, 'SpecifiedTradeProduct');
  const agreement = child(node, 'SpecifiedLineTradeAgreement', 'SpecifiedSupplyChainTradeAgreement');
  const delivery = child(node, 'SpecifiedLineTradeDelivery', 'SpecifiedSupplyChainTradeDelivery');
  const settlement = child(node, 'SpecifiedLineTradeSettlement', 'SpecifiedSupplyChainTradeSettlement');
  const netPrice = child(agreement, 'NetPriceProductTradePrice');
  const grossPrice = child(agreement, 'GrossPriceProductTradePrice');
  const quantityNode = child(delivery, 'BilledQuantity');
  const quantity = numberText(clean(quantityNode?.text)) ?? '1';
  const tax = child(settlement, 'ApplicableTradeTax');
  const net =
    numberText(textAt(settlement, 'SpecifiedTradeSettlementLineMonetarySummation/LineTotalAmount')) ??
    numberText(textAt(settlement, 'SpecifiedTradeSettlementMonetarySummation/LineTotalAmount')) ??
    dec(numberText(textAt(netPrice, 'ChargeAmount')) ?? '0')
      .times(quantity)
      .round(2, 1)
      .toFixed();
  const base = numberText(textAt(netPrice, 'BasisQuantity')) ?? numberText(textAt(grossPrice, 'BasisQuantity'));

  return {
    ref: textAt(doc, 'LineID') ?? String(index + 1),
    name: textAt(product, 'Name') ?? textAt(product, 'Description') ?? textAt(doc, 'IncludedNote/Content') ?? `#${index + 1}`,
    description: textAt(product, 'Description'),
    sellerCode: textAt(product, 'SellerAssignedID'),
    buyerCode: textAt(product, 'BuyerAssignedID'),
    gtin: gtin14(textAt(product, 'GlobalID')),
    quantity,
    unit: quantityNode?.attrs['unitCode']?.trim().toUpperCase() || 'C62',
    net,
    price: numberText(textAt(netPrice, 'ChargeAmount')) ?? fallbackPrice(net, quantity),
    priceBase: base && dec(base).gt(0) ? base : '1',
    grossPrice: numberText(textAt(grossPrice, 'ChargeAmount')),
    vatRate: numberText(textAt(tax, 'RateApplicablePercent')) ?? numberText(textAt(tax, 'ApplicablePercent')),
    vatCategory: textAt(tax, 'CategoryCode'),
    adjustments: childrenOf(settlement, 'SpecifiedTradeAllowanceCharge').flatMap(readAdjustment),
    note: childrenOf(doc, 'IncludedNote').flatMap((n) => textAt(n, 'Content') ?? []).join(' ') || null,
    orderLineRef: textAt(agreement, 'BuyerOrderReferencedDocument/LineID'),
    deliveryDate:
      readDate(at(settlement, 'BillingSpecifiedPeriod/StartDateTime')) ??
      readDate(at(delivery, 'ActualDeliverySupplyChainEvent/OccurrenceDateTime')),
  };
}
