/**
 * The normalised invoice. Field comments give the matching business term of the European standard EN 16931.
 * All numbers are decimal strings so that nothing is lost between the file and the check.
 */

export type DocumentKind = 'invoice' | 'credit_note';
export type Syntax = 'ubl' | 'cii' | 'fatturapa' | 'table';

export interface Party {
  name: string;
  /** VAT number, upper case without spaces (BT-31, BT-48). */
  vatId: string | null;
  /** Local tax number (BT-32). */
  taxId: string | null;
  /** Company register number (BT-30, BT-47). */
  legalId: string | null;
  /** Electronic address with its scheme, such as "0208:0123456789" (BT-34, BT-49). */
  endpoint: string | null;
  country: string | null;
  email: string | null;
  address: string | null;
}

export interface Adjustment {
  kind: 'allowance' | 'charge';
  amount: string;
  base: string | null;
  percent: string | null;
  reason: string | null;
  reasonCode: string | null;
}

export interface TaxRow {
  category: string | null;
  rate: string | null;
  taxable: string;
  tax: string;
}

export interface PaymentAccount {
  /** IBAN or local account number, upper case without spaces (BT-84). */
  id: string;
  holder: string | null;
}

export interface InvoiceLine {
  /** Line number as printed by the supplier (BT-126). */
  ref: string;
  name: string;
  description: string | null;
  sellerCode: string | null;
  buyerCode: string | null;
  gtin: string | null;
  quantity: string;
  /** UN/ECE Recommendation 20 unit code (BT-130). */
  unit: string;
  /** Line total without VAT (BT-131). */
  net: string;
  /** Price without VAT after the price discount (BT-146). */
  price: string;
  /** How many units the price is for (BT-149). Suppliers often price per 100. */
  priceBase: string;
  grossPrice: string | null;
  vatRate: string | null;
  vatCategory: string | null;
  adjustments: Adjustment[];
  note: string | null;
  orderLineRef: string | null;
  deliveryDate: string | null;
}

export interface InvoiceTotals {
  lines: string | null;
  allowances: string | null;
  charges: string | null;
  net: string;
  tax: string;
  gross: string;
  prepaid: string | null;
  rounding: string | null;
  /** Amounts collected for others or adjustments that change the amount due without being goods. */
  other: string | null;
  /** VAT that the customer keeps back and pays to the state themselves, as Turkey asks for in some trades. */
  withheld?: string;
  payable: string;
}

export interface Invoice {
  kind: DocumentKind;
  syntax: Syntax;
  /** Document type code, such as 380 or 381 (BT-3). */
  typeCode: string | null;
  /** Specification the file claims to follow (BT-24). */
  profile: string | null;
  number: string;
  /** ISO date. */
  issueDate: string;
  dueDate: string | null;
  currency: string;
  seller: Party;
  buyer: Party;
  accounts: PaymentAccount[];
  paymentTerms: string | null;
  orderRef: string | null;
  contractRef: string | null;
  /** Earlier invoices this document corrects or credits (BG-3). */
  corrects: { number: string; issueDate: string | null }[];
  notes: string[];
  adjustments: Adjustment[];
  taxes: TaxRow[];
  totals: InvoiceTotals;
  lines: InvoiceLine[];
  /** Things a reader should know, in plain language. */
  warnings: string[];
}

export class InvoiceReadError extends Error {
  readonly code: ReadErrorCode;
  constructor(code: ReadErrorCode, message: string) {
    super(message);
    this.name = 'InvoiceReadError';
    this.code = code;
  }
}

export type ReadErrorCode =
  | 'empty'
  | 'too_large'
  | 'not_xml'
  | 'unsafe_xml'
  | 'not_invoice'
  | 'missing_field'
  | 'pdf_without_data'
  | 'pdf_encrypted'
  | 'zip_unsafe'
  | 'unsupported'
  | 'table_columns';

/** Document type codes that EN 16931 treats as credit notes. */
const CREDIT_NOTE_CODES = new Set(['81', '83', '261', '262', '296', '308', '381', '396', '420', '458', '532']);

export function isCreditNoteCode(code: string | null): boolean {
  return code !== null && CREDIT_NOTE_CODES.has(code.trim());
}

export function emptyParty(): Party {
  return { name: '', vatId: null, taxId: null, legalId: null, endpoint: null, country: null, email: null, address: null };
}
