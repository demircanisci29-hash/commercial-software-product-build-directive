import { setImmediate as nextTurn } from 'node:timers/promises';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  INVOICE_FIELDS,
  LETTER_LANGUAGES,
  LETTERS,
  PRICE_LIST_FIELDS,
  dataFirst,
  formatFor,
  gtin14,
  guessColumns,
  readInvoiceTable,
  readWorkbook,
  toE4,
  unitCode,
  type ColumnField,
  type ColumnMap,
  type LetterLanguage,
} from '@obelus/engine';
import type { ImportResult, ImportedFile, InvoiceTablePreview } from '@obelus/shared';
import type { Context } from '../context.ts';
import type { Services } from '../services.ts';
import type { WorkspaceRow } from '../auth/guard.ts';
import { AppError, invalid } from '../lib/errors.ts';
import { today } from '../lib/time.ts';
import { because, currency, decimal, isoDay, parse, text } from '../lib/validate.ts';
import { letterPdf } from '../claims/pdf.ts';
import { download, inWorkspace, readSingleUpload, readUploads, type Upload } from './helpers.ts';
import { later, say } from '@obelus/i18n';

const ids = z.array(z.string().max(40)).min(1, because(() => say`Choose at least one mark.`)).max(500);
const note = z.string().trim().max(500).optional();
const optionalDecimal = (options: Parameters<typeof decimal>[0]) => z.preprocess((v) => (v === '' || v === null ? undefined : v), decimal(options).optional());
const page = { after: z.string().max(20).optional(), limit: z.coerce.number().int().min(1).max(200).optional() };
const language = z.enum(LETTER_LANGUAGES as [LetterLanguage, ...LetterLanguage[]]);

const columnMap = (fields: readonly ColumnField[]) =>
  z.partialRecord(z.enum(fields as [ColumnField, ...ColumnField[]]), z.number().int().min(0).max(200)).transform((v) => v as ColumnMap);
const tableChoice = (fields: readonly ColumnField[]) => ({
  sheet: z.number().int().min(0).max(100).optional(),
  header: z.number().int().min(-1).max(1000).optional(),
  columns: columnMap(fields).optional(),
});

/** Imports uploaded files one after the other. Shared by the web app and the public API. */
export async function importUploads(services: Services, workspace: WorkspaceRow, importId: string, files: Upload[]): Promise<ImportResult> {
  const results: ImportedFile[] = [];
  const tally = { pictures: 0 };
  for (const file of dataFirst(files.map((f) => ({ ...f, name: f.filename })))) {
    if (file.tooLarge) results.push({ filename: file.filename, outcome: 'failed', message: say`This file is larger than 25 MB.`, invoiceId: null, label: null });
    else results.push(...(await services.imports.addFile(workspace, importId, file.filename, file.bytes, tally)));
  }
  return { importId, files: results, pictures: tally.pictures, usage: services.workspaces.usage(workspace.billing_account_id) };
}

export function workRoutes(app: FastifyInstance, ctx: Context, services: Services): void {
  const { imports, invoices, marks, claims, suppliers, prices } = services;
  const base = '/w/:workspaceId';
  const uploads = { config: { rateLimit: { max: 240, timeWindow: '1 minute' } } };

  // --- Importing -----------------------------------------------------------------------------------------------------

  app.get(`${base}/imports`, inWorkspace(ctx, services, null, ({ access }) => imports.list(access.workspace.id)));

  app.post(
    `${base}/imports`,
    uploads,
    inWorkspace(ctx, services, 'review', async ({ access, request }): Promise<ImportResult> => {
      const { files } = await readUploads(request);
      if (files.length === 0) throw invalid(say`Choose at least one file.`);
      const { importId } = parse(z.object({ importId: z.string().max(40).optional() }), request.query);
      const id = importId ? imports.resume(access.workspace, importId) : imports.begin(access.workspace, access.userId, 'web');
      return importUploads(services, access.workspace, id, files);
    }),
  );

  const readTable = (bytes: Uint8Array, options: unknown) => {
    const choice = parse(z.object({ ...tableChoice(INVOICE_FIELDS), supplierName: z.string().trim().max(120).optional(), currency: currency.optional() }), options);
    const sheets = readWorkbook(bytes);
    const guesses = sheets.map((s) => guessColumns(s.rows, INVOICE_FIELDS));
    const best = guesses.reduce((b, g, i) => (Object.keys(g.columns).length > Object.keys(guesses[b]?.columns ?? {}).length ? i : b), 0);
    const sheet = Math.min(choice.sheet ?? best, sheets.length - 1);
    const rows = sheets[sheet]?.rows ?? [];
    const guess = guesses[sheet] ?? { header: -1, columns: {} };
    return { sheets: sheets.map((s) => s.name), sheet, rows, header: choice.header ?? guess.header, columns: choice.columns ?? guess.columns, supplierName: choice.supplierName || null, currency: choice.currency };
  };

  app.post(
    `${base}/imports/table/preview`,
    uploads,
    inWorkspace(ctx, services, 'review', async ({ access, request }): Promise<InvoiceTablePreview> => {
      const { file, options } = await readSingleUpload(request);
      const table = readTable(file.bytes, options);
      const result = readInvoiceTable(table.rows, table.header, table.columns, { supplierName: table.supplierName, currency: table.currency ?? access.workspace.currency });
      return {
        sheets: table.sheets,
        sheet: table.sheet,
        header: table.header,
        columns: table.columns,
        rows: table.rows.slice(0, 25).map((r) => r.slice(0, 40).map((c) => c.slice(0, 80))),
        problems: result.problems.slice(0, 100),
        invoiceCount: result.invoices.length,
        lineCount: result.invoices.reduce((n, i) => n + i.lines.length, 0),
        suppliers: [...new Set(result.invoices.map((i) => i.seller.name))].slice(0, 20),
      };
    }),
  );

  app.post(
    `${base}/imports/table`,
    uploads,
    inWorkspace(ctx, services, 'review', async ({ access, request }): Promise<ImportResult> => {
      const { file, options } = await readSingleUpload(request);
      const table = readTable(file.bytes, options);
      const result = readInvoiceTable(table.rows, table.header, table.columns, { supplierName: table.supplierName, currency: table.currency ?? access.workspace.currency });
      if (result.invoices.length === 0) throw new AppError(422, 'no_invoices', say`No invoices were found with these columns.`);
      const importId = imports.begin(access.workspace, access.userId, 'table');
      const files: ImportedFile[] = [];
      for (const invoice of result.invoices) {
        files.push(imports.addInvoice(access.workspace, importId, file.filename, invoice, null));
        await nextTurn();
      }
      return { importId, files, pictures: 0, usage: services.workspaces.usage(access.workspace.billing_account_id) };
    }),
  );

  // --- Invoices ------------------------------------------------------------------------------------------------------

  app.get(
    `${base}/invoices`,
    inWorkspace(ctx, services, null, ({ access, request }) =>
      invoices.list(
        access.workspace.id,
        parse(z.object({ q: z.string().trim().max(100).optional(), supplierId: z.string().max(40).optional(), show: z.enum(['all', 'marked', 'clean', 'credit_notes']).optional(), ...page }), request.query),
      ),
    ),
  );
  app.get(`${base}/invoices/:id`, inWorkspace(ctx, services, null, ({ access, id }) => invoices.detail(access.workspace.id, id)));
  app.get(`${base}/invoices/:id/file`, inWorkspace(ctx, services, null, ({ access, id, reply }) => download(reply, invoices.document(access.workspace.id, id))));
  app.delete(`${base}/invoices/:id`, inWorkspace(ctx, services, 'manage', ({ access, id }) => invoices.remove(access, id)));
  app.post(`${base}/invoices/:id/agree-prices`, inWorkspace(ctx, services, 'review', ({ access, id }) => prices.fromInvoice(access, id)));

  // --- Marks ---------------------------------------------------------------------------------------------------------

  app.get(
    `${base}/marks`,
    inWorkspace(ctx, services, null, ({ access, request }) =>
      marks.list(
        access.workspace.id,
        parse(z.object({ status: z.enum(['open', 'stands', 'claimed']).optional(), weight: z.enum(['claim', 'ask', 'alert']).optional(), supplierId: z.string().max(40).optional(), ...page }), request.query),
      ),
    ),
  );
  app.post(
    `${base}/marks/:id/act`,
    inWorkspace(ctx, services, 'review', ({ access, id, request }) => {
      const input = parse(
        z.object({
          action: z.enum(['stand', 'reopen', 'accept_price', 'hold_price', 'float_price', 'allow_charge', 'confirm_account']),
          note,
          maxAmount: optionalDecimal({ label: later`The amount` }),
          maxPercent: optionalDecimal({ max: 100, label: later`The percentage` }),
        }),
        request.body,
      );
      marks.act(access, id, input.action, input);
    }),
  );
  app.post(
    `${base}/marks/stand`,
    inWorkspace(ctx, services, 'review', ({ access, request }) => {
      const input = parse(z.object({ ids, note }), request.body);
      return { changed: marks.standMany(access, input.ids, input.note) };
    }),
  );

  // --- Claims --------------------------------------------------------------------------------------------------------

  app.get(
    `${base}/claims`,
    inWorkspace(ctx, services, null, ({ access, request }) => claims.list(access.workspace.id, parse(z.object({ supplierId: z.string().max(40).optional() }), request.query).supplierId)),
  );
  app.post(`${base}/claims`, inWorkspace(ctx, services, 'review', ({ access, request }) => ({ claimIds: claims.addMarks(access, parse(z.object({ ids }), request.body).ids) })));
  app.get(`${base}/claims/:id`, inWorkspace(ctx, services, null, ({ access, id }) => claims.detail(access, id)));
  app.patch(
    `${base}/claims/:id`,
    inWorkspace(ctx, services, 'review', ({ access, id, request }) =>
      claims.update(access, id, parse(z.object({ language: language.optional(), message: z.string().max(2000).optional(), deadline: isoDay.optional() }), request.body)),
    ),
  );
  app.delete(`${base}/claims/:id`, inWorkspace(ctx, services, 'review', ({ access, id }) => claims.discard(access, id)));
  app.delete(
    `${base}/claims/:id/marks/:markId`,
    inWorkspace(ctx, services, 'review', ({ access, id, request }) => claims.removeMark(access, id, (request.params as { markId: string }).markId)),
  );
  app.post(
    `${base}/claims/:id/status`,
    inWorkspace(ctx, services, 'review', ({ access, id, request }) => {
      const { to } = parse(z.object({ to: z.enum(['sent', 'reminded', 'settled', 'withdrawn', 'reopened']) }), request.body);
      if (to === 'sent') claims.markSent(access, id);
      else if (to === 'reminded') claims.markReminded(access, id);
      else if (to === 'reopened') claims.reopen(access, id);
      else claims.close(access, id, to);
    }),
  );
  app.post(
    `${base}/claims/:id/credits`,
    inWorkspace(ctx, services, 'review', ({ access, id, request }) => {
      const input = parse(
        z.object({ amount: decimal({ min: 0.01, label: later`The amount` }), invoiceId: z.string().max(40).optional(), note: z.string().trim().max(200).default(''), creditedOn: isoDay.optional() }),
        request.body,
      );
      claims.addCredit(access, id, { amountE4: toE4(input.amount), invoiceId: input.invoiceId, note: input.note, creditedOn: input.creditedOn ?? today(ctx.clock) });
    }),
  );
  app.delete(
    `${base}/claims/:id/credits/:creditId`,
    inWorkspace(ctx, services, 'review', ({ access, id, request }) => claims.removeCredit(access, id, (request.params as { creditId: string }).creditId)),
  );
  app.get(
    `${base}/claims/:id/letter.pdf`,
    inWorkspace(ctx, services, null, async ({ access, id, reply }) => {
      const { letter, reference } = claims.letterFor(access, id);
      const claim = claims.list(access.workspace.id).find((c) => c.id === id);
      const supplier = suppliers.record(access.workspace.id, claim?.supplier.id ?? '');
      const bytes = await letterPdf(letter, {
        sender: { name: access.workspace.name, vatId: access.workspace.vat_id },
        supplier: { name: supplier.name, vatId: supplier.vat_id },
        date: formatFor(LETTERS[letter.language].locale).date(today(ctx.clock)),
      });
      return download(reply, { filename: `${reference}.pdf`, mediaType: 'application/pdf', bytes });
    }),
  );

  // --- Suppliers and agreements --------------------------------------------------------------------------------------

  app.get(`${base}/suppliers`, inWorkspace(ctx, services, null, ({ access }) => suppliers.list(access.workspace.id)));
  app.get(`${base}/suppliers/:id`, inWorkspace(ctx, services, null, ({ access, id }) => suppliers.detail(access, id)));
  app.patch(
    `${base}/suppliers/:id`,
    inWorkspace(ctx, services, 'review', ({ access, id, request }) => {
      const input = parse(
        z.object({
          name: text(120, later`The name`),
          email: z.union([z.literal(''), z.string().trim().max(254).regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, because(() => say`This does not look like an email address.`))]).nullable(),
          language,
          paymentDays: z.preprocess((v) => (v === '' ? null : v), z.coerce.number().int(because(() => say`Use whole days.`)).min(0).max(365, because(() => say`Use at most 365 days.`)).nullable()),
          discountPercent: optionalDecimal({ max: 99, label: later`The discount` }),
          notes: z.string().max(4000),
        }),
        request.body,
      );
      suppliers.update(access, id, { ...input, email: input.email || null, discountPercent: input.discountPercent && Number(input.discountPercent) > 0 ? input.discountPercent : null });
    }),
  );
  app.delete(`${base}/suppliers/:id`, inWorkspace(ctx, services, 'manage', ({ access, id }) => suppliers.remove(access, id)));
  app.post(`${base}/suppliers/:id/merge`, inWorkspace(ctx, services, 'manage', ({ access, id, request }) => suppliers.merge(access, id, parse(z.object({ into: z.string().max(40) }), request.body).into)));
  app.post(
    `${base}/suppliers/:id/charges`,
    inWorkspace(ctx, services, 'review', ({ access, id, request }) => {
      const input = parse(z.object({ label: text(80, later`The name`), maxAmount: optionalDecimal({ label: later`The amount` }), maxPercent: optionalDecimal({ max: 100, label: later`The percentage` }) }), request.body);
      suppliers.addCharge(access, id, { label: input.label, maxAmount: input.maxAmount ?? null, maxPercent: input.maxPercent ?? null });
    }),
  );
  app.delete(
    `${base}/suppliers/:id/charges/:chargeId`,
    inWorkspace(ctx, services, 'review', ({ access, id, request }) => suppliers.removeCharge(access, id, (request.params as { chargeId: string }).chargeId)),
  );
  app.post(
    `${base}/suppliers/:id/floating`,
    inWorkspace(ctx, services, 'review', ({ access, id, request }) => {
      const input = parse(z.object({ itemKey: z.string().min(1).max(500), on: z.boolean() }), request.body);
      suppliers.setFloating(access, id, input.itemKey, input.on);
    }),
  );
  app.get(`${base}/suppliers/:id/prices`, inWorkspace(ctx, services, null, ({ access, id }) => suppliers.prices(access.workspace.id, id)));
  app.post(
    `${base}/suppliers/:id/prices`,
    inWorkspace(ctx, services, 'review', ({ access, id, request }) => {
      const input = parse(
        z.object({
          code: z.string().trim().max(80).default(''),
          gtin: z.string().trim().max(20).default(''),
          name: text(200, later`The product name`),
          price: decimal({ min: 0.000001, label: later`The price` }),
          per: decimal({ min: 0.001, label: later`The quantity` }).default('1'),
          unit: z.string().trim().max(20).default('pc'),
          minQuantity: optionalDecimal({ label: later`The minimum quantity` }),
          currency,
          validFrom: isoDay,
        }),
        request.body,
      );
      prices.addPrice(
        access,
        id,
        { code: input.code || null, gtin: gtin14(input.gtin), name: input.name, price: input.price, per: input.per, unit: unitCode(input.unit), minQuantity: input.minQuantity ?? '0', currency: input.currency, validFrom: null, validTo: null },
        input.validFrom,
      );
    }),
  );
  app.delete(
    `${base}/suppliers/:id/prices/:priceId`,
    inWorkspace(ctx, services, 'review', ({ access, id, request }) => prices.endPrice(access, id, (request.params as { priceId: string }).priceId)),
  );
  app.post(
    `${base}/suppliers/:id/price-lists/preview`,
    uploads,
    inWorkspace(ctx, services, 'review', async ({ access, id, request }) => {
      const { file, options } = await readSingleUpload(request);
      return prices.preview(access, id, file.filename, file.bytes, parse(z.object(tableChoice(PRICE_LIST_FIELDS)), options));
    }),
  );
  app.post(
    `${base}/suppliers/:id/price-lists`,
    uploads,
    inWorkspace(ctx, services, 'review', async ({ access, id, request }) => {
      const { file, options } = await readSingleUpload(request);
      const input = parse(z.object({ ...tableChoice(PRICE_LIST_FIELDS), name: text(80, later`The name`), validFrom: isoDay, mode: z.enum(['replace', 'update']), currency }), options);
      return prices.save(access, id, file.bytes, input, input);
    }),
  );
  app.delete(
    `${base}/suppliers/:id/price-lists/:listId`,
    inWorkspace(ctx, services, 'review', ({ access, id, request }) => prices.removeList(access, id, (request.params as { listId: string }).listId)),
  );
}

