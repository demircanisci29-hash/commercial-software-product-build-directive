import type {
  ColumnMap,
  DocumentKind,
  Facts,
  Invoice,
  Letter,
  LetterLanguage,
  PriceChange,
  RuleId,
  TableProblem,
  Weight,
} from '@obelus/engine';
import type { Language } from '@obelus/i18n';
import type { BillingInterval, PlanId } from './plans.ts';

/** Money in responses is an integer number of ten-thousandths. Field names end in E4 as a reminder. */

export type Role = 'owner' | 'admin' | 'reviewer' | 'viewer';
export const ROLES: Role[] = ['owner', 'admin', 'reviewer', 'viewer'];

/** What each role may do. The server enforces it, the web app hides what would be refused. */
export type Permission = 'review' | 'manage' | 'own';
const RANK: Record<Role, number> = { viewer: 0, reviewer: 1, admin: 2, owner: 3 };
const NEEDED: Record<Permission, number> = { review: 1, manage: 2, own: 3 };
export const can = (role: Role, permission: Permission): boolean => RANK[role] >= NEEDED[permission];

export interface ApiError {
  error: { code: string; message: string; fields?: Record<string, string>; requestId?: string };
}

// --- Account ---------------------------------------------------------------------------------------------------------

export interface User {
  id: string;
  email: string;
  name: string;
  emailVerified: boolean;
  twoFactor: boolean;
  /** Language of the app and of emails to this person. */
  language: Language;
}

export interface WorkspaceRef {
  id: string;
  name: string;
  role: Role;
  currency: string;
  isSample: boolean;
}

export interface Me {
  user: User;
  workspaces: WorkspaceRef[];
}

export interface SignInResult {
  /** `second_step` means the password was right and a code is needed. */
  stage: 'full' | 'second_step';
}

export interface SessionInfo {
  id: string;
  current: boolean;
  device: string;
  ip: string | null;
  createdAt: string;
  lastSeenAt: string;
}

// --- Company ---------------------------------------------------------------------------------------------------------

export interface CheckSettings {
  pricePercent: string;
  increasePercent: string;
  minImpact: string;
  disabledRules: RuleId[];
}

export interface Workspace extends WorkspaceRef {
  country: string;
  vatId: string | null;
  settings: CheckSettings;
  digest: boolean;
  usage: Usage;
  /** Invoices are still being checked in the background. */
  auditing: boolean;
  queue: { claim: number; ask: number; alert: number };
}

export interface Usage {
  plan: PlanId;
  used: number;
  limit: number;
  starterLeft: number;
}

export interface MoneyRow {
  currency: string;
  /** Open marks that contradict an agreement or simple arithmetic. */
  toClaimE4: number;
  /** Open marks worth a question. */
  toAskE4: number;
  /** Sent to suppliers and not credited yet. */
  claimedE4: number;
  recoveredE4: number;
}

export type Attention =
  | { kind: 'alert'; mark: MarkRow }
  | { kind: 'credit'; claim: ClaimRef; creditNote: { id: string; number: string; date: string; amountE4: number; currency: string }; supplier: SupplierRef }
  | { kind: 'overdue'; claim: ClaimRef; supplier: SupplierRef; deadline: string; outstandingE4: number; currency: string };

export interface Overview {
  invoiceCount: number;
  supplierCount: number;
  lineCount: number;
  firstInvoice: string | null;
  lastInvoice: string | null;
  money: MoneyRow[];
  counts: { claim: number; ask: number; alert: number };
  attention: Attention[];
  /** The largest marks. The same problem on several invoices counts as one. */
  marks: { mark: MarkRow; count: number; totalE4: number }[];
  drift: DriftRow[];
}

export interface DriftRow {
  supplier: SupplierRef;
  currency: string;
  /** Price index, 100 at the first invoice. */
  points: [date: string, value: number][];
  change: number;
  spendE4: number;
}

// --- Suppliers -------------------------------------------------------------------------------------------------------

export interface SupplierRef {
  id: string;
  name: string;
}

export interface SupplierRow extends SupplierRef {
  country: string | null;
  invoiceCount: number;
  lastInvoice: string | null;
  spend: { currency: string; amountE4: number } | null;
  openMarks: number;
  openE4: number;
  recoveredE4: number;
  priceChange: number | null;
  agreedPrices: number;
}

export interface AllowedCharge {
  id: string;
  label: string;
  maxAmount: string | null;
  maxPercent: string | null;
}

export interface SupplierDetail extends SupplierRef {
  country: string | null;
  vatId: string | null;
  email: string | null;
  language: LetterLanguage;
  paymentDays: number | null;
  discountPercent: string | null;
  notes: string;
  invoiceCount: number;
  firstInvoice: string | null;
  lastInvoice: string | null;
  currency: string;
  spendE4: number;
  openE4: number;
  openMarks: number;
  claimedE4: number;
  recoveredE4: number;
  index: [date: string, value: number][];
  accounts: { account: string; firstSeen: string; lastSeen: string; confirmed: boolean; confirmedBy: string | null; confirmedAt: string | null; first: boolean }[];
  charges: AllowedCharge[];
  items: ItemRow[];
  priceLists: PriceListRow[];
}

export interface ItemRow {
  key: string;
  code: string | null;
  name: string;
  unit: string;
  currency: string;
  lastPrice: string;
  /** Set when the content of the pack changed since the first purchase. */
  pack: { first: string; now: string } | null;
  firstDate: string;
  lastDate: string;
  invoiceCount: number;
  spendE4: number;
  /** Percent since the first purchase, for the same amount of product. */
  change: number;
  /** Prices for the first pack size, so that they can be compared. */
  points: [date: string, price: number][];
  agreed: { id: string; price: string; per: string; unit: string } | null;
  floating: boolean;
}

export interface PriceListRow {
  id: string;
  name: string;
  origin: 'file' | 'invoice' | 'manual';
  validFrom: string;
  createdAt: string;
  createdBy: string | null;
  priceCount: number;
  activeCount: number;
}

export interface AgreedPriceRow {
  id: string;
  code: string | null;
  gtin: string | null;
  name: string;
  price: string;
  per: string;
  unit: string;
  minQuantity: string;
  currency: string;
  validFrom: string;
  validTo: string | null;
  list: string;
}

export interface TablePreview {
  sheets: string[];
  sheet: number;
  header: number;
  columns: ColumnMap;
  /** The first rows of the sheet, so the user can check the choice of columns. */
  rows: string[][];
  problems: TableProblem[];
}

export interface PriceListPreview extends TablePreview {
  priceCount: number;
  skipped: number;
  changes: PriceChange[];
  /** Name taken from the file. */
  suggestedName: string;
  currency: string;
}

export interface InvoiceTablePreview extends TablePreview {
  invoiceCount: number;
  lineCount: number;
  suppliers: string[];
}

// --- Invoices --------------------------------------------------------------------------------------------------------

export interface InvoiceRow {
  id: string;
  kind: DocumentKind;
  number: string;
  issueDate: string;
  dueDate: string | null;
  supplier: SupplierRef;
  currency: string;
  netE4: number;
  payableE4: number;
  lineCount: number;
  openMarks: number;
  openE4: number;
  hasAlert: boolean;
}

export interface Page<T> {
  rows: T[];
  total: number;
  /** Pass as `after` to get the next page. */
  next: string | null;
}

export interface InvoiceDetail {
  id: string;
  supplier: SupplierRef;
  invoice: Invoice;
  marks: MarkRow[];
  document: { filename: string; mediaType: string; size: number } | null;
  importedAt: string;
  previous: string | null;
  following: string | null;
  /** For credit notes: the claim it was counted towards. */
  creditedTo: ClaimRef | null;
}

export type ImportOutcome = 'imported' | 'duplicate' | 'failed' | 'limit';

export interface ImportedFile {
  filename: string;
  outcome: ImportOutcome;
  message: string | null;
  invoiceId: string | null;
  label: string | null;
}

export interface ImportResult {
  importId: string;
  files: ImportedFile[];
  /** PDF files without data that were not needed, because an XML file of the same name came with them. */
  pictures: number;
  usage: Usage;
}

export interface ImportRow {
  id: string;
  source: 'web' | 'api' | 'sample' | 'table';
  createdAt: string;
  by: string | null;
  imported: number;
  duplicate: number;
  failed: number;
  problems: { filename: string; message: string }[];
}

// --- Marks and claims ------------------------------------------------------------------------------------------------

export type MarkStatus = 'open' | 'stands' | 'claimed';

export interface MarkRow {
  id: string;
  rule: RuleId;
  weight: Weight;
  status: MarkStatus;
  impactE4: number;
  currency: string;
  facts: Facts;
  line: number | null;
  itemKey: string | null;
  itemName: string | null;
  itemCode: string | null;
  supplier: SupplierRef;
  invoice: { id: string; number: string; date: string };
  claim: ClaimRef | null;
  note: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
}

/** Rules where the same problem on several invoices is best decided once. */
const REPEATING: ReadonlySet<RuleId> = new Set(['above_agreed', 'tier_missed', 'discount_missing', 'short_terms']);

/** Marks with the same key are the same problem on different invoices. */
export const problemKey = (mark: Pick<MarkRow, 'id' | 'rule' | 'itemKey' | 'currency'> & { supplier: SupplierRef }): string =>
  REPEATING.has(mark.rule) ? [mark.supplier.id, mark.rule, mark.itemKey ?? '', mark.currency].join('|') : mark.id;

/** What can be done with a mark besides claiming it. */
export type MarkAction = 'stand' | 'reopen' | 'accept_price' | 'hold_price' | 'float_price' | 'allow_charge' | 'confirm_account';

export type ClaimStatus = 'draft' | 'sent' | 'settled' | 'withdrawn';

export interface ClaimRef {
  id: string;
  reference: string;
  status: ClaimStatus;
}

export interface ClaimRow extends ClaimRef {
  supplier: SupplierRef;
  currency: string;
  totalE4: number;
  creditedE4: number;
  markCount: number;
  deadline: string;
  sentOn: string | null;
  remindedOn: string | null;
  overdue: boolean;
  createdAt: string;
}

export interface ClaimDetail extends ClaimRow {
  supplierEmail: string | null;
  language: LetterLanguage;
  message: string;
  marks: MarkRow[];
  letter: Letter;
  letterText: string;
  credits: { id: string; amountE4: number; note: string; creditedOn: string; creditNote: { id: string; number: string } | null; by: string | null }[];
  suggestions: { invoiceId: string; number: string; date: string; amountE4: number; reason: string }[];
  history: ActivityRow[];
}

// --- Settings --------------------------------------------------------------------------------------------------------

export interface Member {
  userId: string;
  name: string;
  email: string;
  role: Role;
  joinedAt: string;
  you: boolean;
}

export interface InviteRow {
  id: string;
  email: string;
  role: Exclude<Role, 'owner'>;
  expiresAt: string;
  invitedBy: string;
}

export interface Team {
  members: Member[];
  invites: InviteRow[];
}

export interface InviteInfo {
  company: string;
  invitedBy: string;
  email: string;
  role: Role;
  /** Whether someone with this email address already has an account. */
  hasAccount: boolean;
}

export interface ApiTokenRow {
  id: string;
  name: string;
  hint: string;
  createdAt: string;
  createdBy: string;
  lastUsedAt: string | null;
}

export interface ActivityRow {
  id: number;
  action: string;
  details: Record<string, string>;
  by: string | null;
  at: string;
}

export interface Billing {
  enabled: boolean;
  usage: Usage;
  interval: BillingInterval | null;
  status: 'active' | 'past_due' | 'cancelled';
  periodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  /** Only the account owner can change the plan. */
  canManage: boolean;
  companies: number;
}

/** Settings of this installation that the web app needs before anyone signs in. */
export interface PublicInfo {
  signupsOpen: boolean;
  billing: boolean;
  supportEmail: string | null;
}
