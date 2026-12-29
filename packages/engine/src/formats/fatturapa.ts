import type { Adjustment, Invoice, InvoiceLine, Party, PaymentAccount } from '../model.ts';
import { child, childrenOf, clean, textAt, type XmlNode } from '../xml.ts';
import { dec, sum, type Dec } from '../decimal.ts';
import { unitCode } from '../units.ts';
import { gtin14, isoDate, normaliseAccount, normaliseId, numberText, missing, requireField } from './shared.ts';

const CREDIT_TYPES = new Set(['TD04', 'TD08']);

/** Italian e-invoices. One file may hold several invoices from the same supplier. */
export function readFatturaPa(root: XmlNode): Invoice[] {
  const header = child(root, 'FatturaElettronicaHeader');
  const seller = readParty(child(header, 'CedentePrestatore'));
  const buyer = readParty(child(header, 'CessionarioCommittente'));
  return childrenOf(root, 'FatturaElettronicaBody').map((body) => readBody(body, seller, buyer, root.attrs['versione'] ?? null));
}

function readBody(body: XmlNode, seller: Party, buyer: Party, version: string | null): Invoice {
  const general = child(body, 'DatiGenerali');
  const document = child(general, 'DatiGeneraliDocumento');
  const goods = child(body, 'DatiBeniServizi');
  const typeCode = textAt(document, 'TipoDocumento');
  const lines = childrenOf(goods, 'DettaglioLinee').map(readLine);
  const summary = childrenOf(goods, 'DatiRiepilogo');
  const taxes = summary.map((row) => ({
    category: textAt(row, 'Natura'),
    rate: numberText(textAt(row, 'AliquotaIVA')),
    taxable: numberText(textAt(row, 'ImponibileImporto')) ?? '0',
    tax: numberText(textAt(row, 'Imposta')) ?? '0',
  }));
  const payments = childrenOf(body, 'DatiPagamento').flatMap((p) => childrenOf(p, 'DettaglioPagamento'));

  const lineSum = sum(lines.map((l) => l.net));
  const adjustments: Adjustment[] = [
    ...childrenOf(document, 'ScontoMaggiorazione').flatMap((node) => readAdjustment(node, lineSum, dec(1))),
    ...summary.flatMap((row) => charge(textAt(row, 'SpeseAccessorie'), 'Spese accessorie')),
    ...childrenOf(document, 'DatiCassaPrevidenziale').flatMap((row) =>
      charge(textAt(row, 'ImportoContributoCassa'), `Contributo cassa ${textAt(row, 'TipoCassa') ?? ''}`.trim()),
    ),
  ];
  const allowances = sum(adjustments.filter((a) => a.kind === 'allowance').map((a) => a.amount));
  const charges = sum(adjustments.filter((a) => a.kind === 'charge').map((a) => a.amount));
  const net = taxes.length > 0 ? sum(taxes.map((t) => t.taxable)) : lineSum.minus(allowances).plus(charges);
  const tax = sum(taxes.map((t) => t.tax));
  const stated = numberText(textAt(document, 'ImportoTotaleDocumento'));
  const gross = stated ?? net.plus(tax).toFixed();

  return {
    kind: typeCode && CREDIT_TYPES.has(typeCode) ? 'credit_note' : 'invoice',
    syntax: 'fatturapa',
    typeCode,
    profile: version ? `FatturaPA ${version}` : 'FatturaPA',
    number: requireField(textAt(document, 'Numero'), missing.number),
    issueDate: requireField(isoDate(textAt(document, 'Data')), missing.date),
    dueDate: payments.map((p) => isoDate(textAt(p, 'DataScadenzaPagamento'))).find((d) => d !== null) ?? null,
    currency: (textAt(document, 'Divisa') ?? 'EUR').toUpperCase(),
    seller,
    buyer,
    accounts: uniqueAccounts(payments),
    paymentTerms: null,
    orderRef: textAt(general, 'DatiOrdineAcquisto/IdDocumento'),
    contractRef: textAt(general, 'DatiContratto/IdDocumento'),
    corrects: childrenOf(general, 'DatiFattureCollegate').flatMap((ref) => {
      const number = textAt(ref, 'IdDocumento');
      return number ? [{ number, issueDate: isoDate(textAt(ref, 'Data')) }] : [];
    }),
    notes: childrenOf(document, 'Causale').flatMap((n) => clean(n.text) ?? []),
    adjustments,
    taxes,
    totals: {
      lines: null,
      allowances: allowances.eq(0) ? null : allowances.toFixed(),
      charges: charges.eq(0) ? null : charges.toFixed(),
      net: net.toFixed(),
      tax: tax.toFixed(),
      gross,
      prepaid: null,
      rounding: null,
      other: null,
      payable: gross,
    },
    lines,
    warnings: [],
  };
}

function charge(amount: string | null, reason: string): Adjustment[] {
  const value = numberText(amount);
  if (value === null || dec(value).eq(0)) return [];
  return [{ kind: 'charge', amount: value, base: null, percent: null, reason, reasonCode: null }];
}

function readParty(node: XmlNode | null): Party {
  const data = child(node, 'DatiAnagrafici');
  const person = child(data, 'Anagrafica');
  const country = textAt(data, 'IdFiscaleIVA/IdPaese');
  const code = textAt(data, 'IdFiscaleIVA/IdCodice');
  const seat = child(node, 'Sede');
  return {
    name:
      textAt(person, 'Denominazione') ?? [textAt(person, 'Nome'), textAt(person, 'Cognome')].filter(Boolean).join(' '),
    vatId: code ? normaliseId(`${country ?? 'IT'}${code}`) : null,
    taxId: normaliseId(textAt(data, 'CodiceFiscale')),
    legalId: null,
    endpoint: null,
    country: textAt(seat, 'Nazione')?.toUpperCase() ?? country?.toUpperCase() ?? null,
    email: textAt(node, 'Contatti/Email'),
    address:
      [
        [textAt(seat, 'Indirizzo'), textAt(seat, 'NumeroCivico')].filter(Boolean).join(' '),
        [textAt(seat, 'CAP'), textAt(seat, 'Comune')].filter(Boolean).join(' '),
      ]
        .filter(Boolean)
        .join(', ') || null,
  };
}

function uniqueAccounts(payments: XmlNode[]): PaymentAccount[] {
  const accounts = new Map<string, PaymentAccount>();
  for (const payment of payments) {
    const id = normaliseAccount(textAt(payment, 'IBAN'));
    if (id && !accounts.has(id)) accounts.set(id, { id, holder: textAt(payment, 'Beneficiario') });
  }
  return [...accounts.values()];
}

/** Italian line discounts apply to the unit price, one after the other. We turn each into an amount for the line. */
function readAdjustment(node: XmlNode, unitBase: Dec, quantity: Dec): Adjustment[] {
  const kind = textAt(node, 'Tipo') === 'MG' ? 'charge' : 'allowance';
  const percent = numberText(textAt(node, 'Percentuale'));
  const amount = numberText(textAt(node, 'Importo'));
  const perUnit = amount && !dec(amount).eq(0) ? dec(amount) : percent ? unitBase.times(percent).div(100) : null;
  if (!perUnit || perUnit.eq(0)) return [];
  return [
    {
      kind,
      amount: perUnit.times(quantity).round(6).toFixed(),
      base: unitBase.times(quantity).round(6).toFixed(),
      percent,
      reason: kind === 'charge' ? 'Maggiorazione' : 'Sconto',
      reasonCode: null,
    },
  ];
}

function readLine(node: XmlNode, index: number): InvoiceLine {
  const quantity = numberText(textAt(node, 'Quantita')) ?? '1';
  const price = numberText(textAt(node, 'PrezzoUnitario')) ?? '0';
  const codes = childrenOf(node, 'CodiceArticolo').map((c) => ({
    type: textAt(c, 'CodiceTipo')?.toUpperCase() ?? '',
    value: textAt(c, 'CodiceValore'),
  }));
  const gtin = codes.map((c) => gtin14(c.value)).find((g) => g !== null) ?? null;
  const supplierCode = codes.find((c) => c.value && !(gtin && gtin14(c.value) === gtin))?.value ?? null;

  const adjustments: Adjustment[] = [];
  let unit = dec(price);
  for (const row of childrenOf(node, 'ScontoMaggiorazione')) {
    for (const adjustment of readAdjustment(row, unit, dec(quantity))) {
      adjustments.push(adjustment);
      const perUnit = dec(quantity).eq(0) ? dec(0) : dec(adjustment.amount).div(quantity);
      unit = adjustment.kind === 'charge' ? unit.plus(perUnit) : unit.minus(perUnit);
    }
  }

  return {
    ref: textAt(node, 'NumeroLinea') ?? String(index + 1),
    name: textAt(node, 'Descrizione') ?? `#${index + 1}`,
    description: null,
    sellerCode: supplierCode,
    buyerCode: null,
    gtin,
    quantity,
    unit: unitCode(textAt(node, 'UnitaMisura')),
    net: numberText(textAt(node, 'PrezzoTotale')) ?? '0',
    price,
    priceBase: '1',
    grossPrice: null,
    vatRate: numberText(textAt(node, 'AliquotaIVA')),
    vatCategory: textAt(node, 'Natura'),
    adjustments,
    note: null,
    orderLineRef: null,
    deliveryDate: isoDate(textAt(node, 'DataInizioPeriodo')),
  };
}

