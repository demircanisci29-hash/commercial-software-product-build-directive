import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { strToU8, zipSync } from 'fflate';
import { APP, PAPER, checked, expect, importFiles, invoice, test, withCompany } from './support/test.ts';

const PRICE_LIST = 'Article no.;Description;Net price;Unit\nOIL-5;Olive oil 5 l;10,00;pc\nVIN-1;Vinegar 1 l;2,40;pc\nSALT-1;Sea salt 1 kg;1,10;pc\n';
const csv = (name: string, text: string) => ({ name, mimeType: 'text/csv', buffer: Buffer.from(text) });
const toast = (page: Page, text: string | RegExp) => expect(page.locator('.toast', { hasText: text }).first()).toBeVisible();

/** Three invoices from one supplier. The last one is 1.50 more for each of 20 bottles. */
const OIL_INVOICES = [invoice('OV-101', '2026-01-10'), invoice('OV-102', '2026-02-10'), invoice('OV-103', '2026-03-10', { price: '11.50' })];

async function supplierPage(page: Page, ws: string, name: string, tab = ''): Promise<void> {
  await page.goto(`/app/w/${ws}/suppliers`);
  await page.getByRole('link', { name, exact: true }).click();
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();
  if (tab) await page.getByRole('navigation', { name: 'Supplier' }).getByRole('link', { name: tab }).click();
}

test('the whole job: import, agree on prices, claim, get the money back', async ({ page, copied }) => {
  const { ws } = await withCompany(page);
  await page.goto('/app');
  await page.getByRole('link', { name: 'Import invoices' }).first().click();

  // Files of every kind at once: good ones, one twice, one that is only a picture, and a ZIP.
  const [first, second, third] = OIL_INVOICES as [(typeof OIL_INVOICES)[0], (typeof OIL_INVOICES)[0], (typeof OIL_INVOICES)[0]];
  const zip = Buffer.from(zipSync({ 'inside/OV-102.xml': new Uint8Array(second.buffer), 'readme.txt': strToU8('hello') }));
  await page.getByLabel('Drop your invoices here').setInputFiles([first, { ...first, name: 'copy.xml' }, { name: 'march.zip', mimeType: 'application/zip', buffer: zip }, third, { name: 'scan.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7 a picture') }]);
  await expect(page.getByRole('heading', { name: '3 invoices read and checked' })).toBeVisible();
  await expect(page.getByText('1 mark is open, worth €30.00.')).toBeVisible();
  await expect(page.getByText('1 file not read')).toBeVisible();
  await expect(page.locator('li', { hasText: 'scan.pdf' }).first()).toContainText(/picture|no invoice data|does not contain/i);
  await page.getByText('1 file not read').click();
  await page.getByText('1 invoice you already had').click();
  await page.getByText('3 invoices added', { exact: true }).click();
  await page.getByRole('link', { name: 'Olio Verde, OV-103' }).click();
  await expect(page.getByRole('heading', { name: 'Invoice OV-103' })).toBeVisible();
  await page.goto(`/app/w/${ws}/import`);
  await page.getByText('What went wrong').click();
  await expect(page.locator('.timeline')).toContainText('scan.pdf');

  // The same file again changes nothing. This time it is dropped.
  const dropped = await page.evaluateHandle((text) => {
    const data = new DataTransfer();
    data.items.add(new File([text], 'again.xml', { type: 'application/xml' }));
    return data;
  }, first.buffer.toString());
  await page.locator('.drop').dispatchEvent('drop', { dataTransfer: dropped });
  await expect(page.getByText('1 invoice you already had')).toBeVisible();

  // Without a price list, the increase is a question.
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Marks' }).click();
  await expect(page.locator('.detail')).toContainText('Price up 15%');
  await expect(page.locator('.detail')).toContainText('There is no agreed price on file');

  // With the price list it becomes a claim.
  await supplierPage(page, ws, 'Olio Verde', 'Agreement');
  await page.getByRole('button', { name: 'Import price list' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Drop the price list here').setInputFiles(csv('Olio 2026.csv', PRICE_LIST));
  await expect(dialog.getByText('3 prices found.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Choose another file' }).click();
  await dialog.getByLabel('Drop the price list here').setInputFiles(csv('Olio 2026.csv', PRICE_LIST));
  await expect(dialog.getByLabel('Name')).toHaveValue('Olio 2026');
  await expect(dialog.getByLabel('Valid from')).toHaveValue('2026-01-10');
  await dialog.getByRole('button', { name: 'Agree to 3 prices' }).click();
  await toast(page, '3 prices agreed.');
  await checked(page, ws);

  await page.goto(`/app/w/${ws}`);
  await expect(page.locator('.lead-figure')).toContainText('To claim back');
  await expect(page.locator('.lead-figure .amount')).toHaveText('€30.00');
  await page.getByRole('link', { name: 'Review 1 mark' }).click();
  await expect(page.locator('.detail')).toContainText('€1.50 per pc above the agreed price');
  await page.getByRole('button', { name: 'Add to claim' }).click();
  await page.locator('.toast').getByRole('button', { name: 'Open claim' }).click();

  // The letter, in another language and with own words.
  await expect(page.getByRole('heading', { name: 'OB-0001 to Olio Verde' })).toBeVisible();
  const letter = page.locator('.letter');
  await expect(letter).toContainText('OV-103');
  await page.getByLabel('Language').selectOption('de');
  await expect(letter).toContainText('Bitte um Gutschrift');
  await expect(letter).toContainText('30,00 €');
  await page.getByLabel('Your own words').fill('Wir freuen uns auf die weitere Zusammenarbeit.');
  await expect(page.getByRole('button', { name: 'Download as PDF' })).toBeDisabled();
  await expect(letter).toContainText('weitere Zusammenarbeit');
  const download = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Download as PDF' }).click();
  const pdf = await download;
  expect(pdf.suggestedFilename()).toMatch(/OB-0001.*\.pdf$/);
  const bytes = readFileSync(await pdf.path());
  expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
  expect(bytes.length).toBeGreaterThan(5000);
  await page.getByRole('button', { name: 'Copy text' }).click();
  const text = await copied(page);
  expect(text).toContain('weitere Zusammenarbeit');
  expect(text).toContain('OV-103');
  await expect(page.getByRole('link', { name: 'Open mail' })).toHaveAttribute('href', /^mailto:billing\.olio%40example\.com\?subject=.*OB-0001/);
  await page.getByRole('link', { name: 'Open mail' }).click();
  await page.getByRole('button', { name: 'I have sent it' }).click();
  await toast(page, 'Good. The claim now waits for a credit note.');
  await expect(page.locator('.page-head')).toContainText('Waiting');

  // The credit note arrives with the next import.
  await importFiles(page, ws, [invoice('CN-7', '2026-03-20', { kind: 'credit_note', corrects: { number: 'OV-103', date: '2026-03-10' }, lines: [{ code: 'OIL-5', name: 'Olive oil 5 l', quantity: '20', unit: 'C62', price: '1.50', vat: '6' }] })]);
  await page.goto(`/app/w/${ws}`);
  await expect(page.getByText('Olio Verde seems to have credited €30.00')).toBeVisible();
  await page.getByRole('button', { name: 'Count it' }).click();
  await toast(page, '€30.00 counted towards OB-0001.');
  await expect(page.locator('.track')).toContainText('Recovered €30.00');
  await expect(page.locator('.lead-figure')).toContainText('nothing is waiting for you');
  await page.getByRole('main').getByRole('link', { name: 'Import invoices' }).click();
  await page.goto(`/app/w/${ws}/claims`);
  await expect(page.getByRole('row', { name: /OB-0001/ })).toContainText('Settled');
  await page.getByRole('row', { name: /OB-0001/ }).click();
  await expect(page.locator('.steps')).toContainText('€30.00 credited');
  await page.locator('.facts').getByRole('link', { name: 'CN-7' }).click();
  await expect(page.getByText('Counted towards claim OB-0001.')).toBeVisible();
  await page.getByRole('link', { name: 'OB-0001' }).click();
  await expect(page.getByRole('heading', { name: 'OB-0001 to Olio Verde' })).toBeVisible();
  await page.getByRole('link', { name: 'Claims' }).last().click();
});

test('claims: every way they can go', async ({ page }) => {
  const { ws } = await withCompany(page);
  await importFiles(page, ws, [...OIL_INVOICES, invoice('OV-104', '2026-04-10', { price: '11.50' }), invoice('P-1', '2026-01-08', { from: PAPER }), invoice('P-2', '2026-03-08', { from: PAPER, price: '13.00' })]);
  await page.goto(`/app/w/${ws}/marks`);
  await page.locator('.queue .check input').first().check();
  await expect(page.getByRole('region', { name: 'Chosen marks' })).toContainText('1 mark chosen');
  await page.getByRole('button', { name: 'Clear' }).click();
  await expect(page.getByRole('region', { name: 'Chosen marks' })).toBeHidden();
  await expect(page.locator('.queue .check input')).toHaveCount(2);
  for (const box of await page.locator('.queue .check input').all()) await box.check();
  await page.getByRole('region', { name: 'Chosen marks' }).getByRole('button', { name: 'Add to claim' }).click();
  await toast(page, 'Added to 2 claims, one per supplier.');
  await page.locator('.toast').getByRole('button', { name: 'See claims' }).click();

  // A mark leaves the draft, the draft is discarded, and the marks are open again.
  await page.getByRole('link', { name: /OB-000\d/ }).nth(0).click();
  const heading = page.getByRole('heading', { level: 1 });
  await expect(heading).toContainText('to ');
  await page.goto(`/app/w/${ws}/claims`);
  await page.getByRole('row', { name: /Papier & Co/ }).click();
  await page.getByRole('button', { name: 'Remove P-2 from the claim' }).click();
  await toast(page, 'The claim was empty, so it was removed.');
  await page.getByRole('row', { name: /Olio Verde/ }).click();
  await page.getByRole('button', { name: 'Discard' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Discard' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Discard draft' }).click();
  await toast(page, 'Draft discarded.');
  await expect(page.getByRole('heading', { name: 'No claims yet' })).toBeVisible();
  await page.getByRole('link', { name: 'Go to marks' }).click();
  await expect(page.locator('.queue li')).toHaveCount(2);

  // Sent, partly credited by hand, closed, opened again, withdrawn.
  await page.getByRole('button', { name: 'Ask the supplier in a claim' }).click();
  await page.locator('.toast').getByRole('button', { name: 'Open claim' }).click();
  await page.getByLabel('Answer by').fill('2030-01-31');
  await expect(page.locator('.letter')).toContainText('31 januari 2030');
  await page.locator('.block', { hasText: 'Marks in this claim' }).getByRole('link').first().click();
  await expect(page.locator('.crumb')).toContainText('Invoices');
  await page.goBack();
  await page.getByRole('button', { name: 'I have sent it' }).click();
  const letter = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Download the letter' }).click();
  expect((await letter).suggestedFilename()).toMatch(/\.pdf$/);
  await page.getByRole('button', { name: 'Enter a credit' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Amount without VAT').fill('a lot');
  await dialog.getByRole('button', { name: 'Record credit' }).click();
  await expect(dialog.getByLabel('Amount without VAT')).toHaveAttribute('aria-invalid', 'true');
  await dialog.getByLabel('Amount without VAT').fill('10');
  await dialog.getByLabel('Date').fill('2026-05-02');
  await dialog.getByLabel('Note').fill('On the phone');
  await dialog.getByRole('button', { name: 'Record credit' }).click();
  await toast(page, 'Credit recorded.');
  await expect(page.locator('.facts')).toContainText('On the phone');
  await page.getByRole('button', { name: 'Enter a credit' }).click();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Remove this credit' }).click();
  await expect(page.locator('.facts')).not.toContainText('On the phone');
  await page.getByRole('button', { name: 'Close the claim' }).click();
  await dialog.getByRole('button', { name: 'Accept what was credited' }).click();
  await expect(page.locator('.page-head')).toContainText('Settled');
  await page.getByRole('button', { name: 'Open again' }).click();
  await expect(page.locator('.page-head')).toContainText('Waiting');
  await page.getByRole('button', { name: 'Close the claim' }).click();
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('button', { name: 'Close the claim' }).click();
  await dialog.getByRole('button', { name: 'Withdraw the claim' }).click();
  await expect(page.locator('.page-head')).toContainText('Withdrawn');
  await expect(page.locator('.block', { hasText: 'History' })).toContainText('Withdrawn');

  // Words typed just before leaving are not lost.
  await page.getByRole('button', { name: 'Open again' }).click();
  await page.getByLabel('Your own words').fill('Typed at the last moment.');
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Claims' }).click();
  await page.getByRole('link', { name: /OB-000\d/ }).click();
  await expect(page.getByLabel('Your own words')).toHaveValue('Typed at the last moment.');
});

test('marks: every decision', async ({ page }) => {
  const { ws } = await withCompany(page);
  const line = (price: string, name = 'Olive oil 5 l') => [{ code: 'OIL-5', name, quantity: '20', unit: 'C62', price, vat: '6' }];
  await importFiles(page, ws, [
    invoice('OV-1', '2026-01-10', { lines: line('10.00') }),
    invoice('OV-2', '2026-02-10', { lines: line('10.00') }),
    invoice('OV-3', '2026-03-10', { lines: line('11.00'), charges: [{ reason: 'Energy surcharge', amount: '9.00', vat: '6' }] }),
    invoice('OV-4', '2026-04-10', { lines: line('11.00'), account: 'LT601010012345678901' }),
    invoice('P-1', '2026-01-08', { from: PAPER }),
    invoice('P-2', '2026-02-08', { from: PAPER, price: '12.00' }),
    invoice('P-3', '2026-03-08', { from: PAPER, price: '12.00', lines: [{ code: 'X', name: 'Paper bags', quantity: '10', unit: 'C62', price: '5.00', vat: '21', statedNet: '55.00' }] }),
  ]);
  await page.goto(`/app/w/${ws}/marks`);
  const rows = page.locator('.queue li');
  const detail = page.locator('.detail');
  await expect(rows.first()).toBeVisible();
  const total = await rows.count();
  expect(total).toBeGreaterThanOrEqual(5);
  const pick = (text: string | RegExp) => page.locator('.mark-row', { hasText: text }).first().click();

  // Filters
  const show = page.getByRole('group', { name: 'Show' });
  await show.getByRole('button', { name: /^Alerts/ }).click();
  await expect(detail).toContainText('account');
  await show.getByRole('button', { name: /^To claim/ }).click();
  await expect(rows.first()).toContainText('Papier & Co');
  await show.getByRole('button', { name: /^To ask/ }).click();
  await page.getByLabel('Supplier').selectOption({ label: 'Papier & Co' });
  await expect(rows).toHaveCount(1);
  await show.getByRole('button', { name: /^Alerts/ }).click();
  await expect(page.getByRole('heading', { name: 'No marks with this filter' })).toBeVisible();
  await page.getByRole('button', { name: 'Show all open marks' }).click();
  await expect(rows).toHaveCount(total);

  // A changed bank account: confirmed after a call
  await pick(/account/i);
  await page.getByRole('button', { name: 'I called them, the account is right' }).click();
  await toast(page, 'Account confirmed.');

  // A surcharge: allowed up to a limit
  await pick('Energy surcharge');
  await page.getByRole('button', { name: 'Allow this surcharge' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('At most per invoice')).toHaveValue('9');
  await dialog.getByLabel('At most per invoice').fill('9.50');
  await dialog.getByLabel('Or share of the goods').fill('lots');
  await dialog.getByRole('button', { name: 'Allow' }).click();
  await expect(dialog.getByLabel('Or share of the goods')).toHaveAttribute('aria-invalid', 'true');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Allow this surcharge' }).click();
  await dialog.getByRole('button', { name: 'Allow' }).click();
  await toast(page, 'Surcharge allowed.');

  // An increase: the old price holds, so the later invoice becomes a claim too
  await pick('Olio Verde');
  await expect(detail).toContainText('Price up 10%');
  await page.getByRole('button', { name: 'Hold €10.00' }).click();
  await toast(page, 'Old price kept.');
  await checked(page, ws);
  await expect(page.locator('.mark-row', { hasText: 'above the agreed price' })).toHaveCount(2);

  // Two marks for the same problem are decided together, with a reason
  await pick('above the agreed price');
  await expect(page.getByLabel(/Decide on the other one like this too/)).toBeChecked();
  await page.getByLabel(/Decide on the other one like this too/).uncheck();
  await expect(page.getByRole('button', { name: 'Add to claim' })).toBeVisible();
  await page.getByLabel(/Decide on the other one like this too/).check();
  await page.getByRole('button', { name: 'Let them stand' }).click();
  await dialog.getByLabel('Reason').fill('Agreed on the phone');
  await dialog.getByRole('button', { name: 'Let them stand' }).click();
  await toast(page, '2 marks left as they are.');

  // They can be opened again
  await show.getByRole('button', { name: 'Let stand' }).click();
  await expect(detail).toContainText('Agreed on the phone. Mia Lang');
  await page.getByRole('button', { name: 'Open again' }).click();
  await toast(page, 'Open again.');
  await show.getByRole('button', { name: /^Open/ }).click();
  await expect(page.locator('.mark-row', { hasText: 'above the agreed price' })).toHaveCount(1);

  // The other increase is accepted
  await pick('Price up 20%');
  await page.getByRole('button', { name: 'Accept €12.00' }).click();
  await toast(page, 'New price accepted.');

  // One mark alone, with the links around it
  await pick('Papier & Co');
  await page.getByRole('button', { name: 'Let it stand' }).click();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Let it stand' }).click();
  await dialog.getByLabel('Reason').fill('A one-off');
  await dialog.getByRole('button', { name: 'Let it stand' }).click();
  await toast(page, 'Left as it is.');
  await detail.getByRole('link', { name: 'Olio Verde' }).click();
  await expect(page.getByRole('heading', { name: 'Olio Verde', level: 1 })).toBeVisible();
  await page.goBack();
  await detail.getByRole('link', { name: /^invoice/ }).click();
  await expect(page.locator('.note-card.active')).toBeVisible();
  await page.goBack();
  await detail.getByRole('link', { name: 'Open invoice' }).click();
  await expect(page.locator('.note-card.active')).toBeVisible();
});

test('marks: several at once, market prices and dismissed alerts', async ({ page }) => {
  const { ws } = await withCompany(page);
  await importFiles(page, ws, [...OIL_INVOICES, invoice('OV-104', '2026-04-10', { account: 'LT601010012345678901', price: '11.50' }), invoice('P-1', '2026-01-08', { from: PAPER }), invoice('P-2', '2026-03-08', { from: PAPER, price: '13.00' })]);
  await page.goto(`/app/w/${ws}/marks`);
  await page.locator('.mark-row', { hasText: /account/i }).click();
  await page.getByRole('button', { name: 'Dismiss' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Dismiss' }).click();
  await expect(page.getByRole('dialog')).toContainText('Dismissing does not confirm anything.');
  await page.getByRole('dialog').getByLabel('Reason').fill('Seen');
  await page.getByRole('dialog').getByRole('button', { name: 'Dismiss' }).click();
  await toast(page, 'Left as it is.');
  await page.locator('.mark-row', { hasText: 'Papier & Co' }).click();
  await page.getByRole('button', { name: 'Market price' }).click();
  await toast(page, 'This product is no longer watched.');
  await checked(page, ws);
  await expect(page.locator('.queue li')).toHaveCount(1);
  await page.locator('.queue .check input').check();
  await page.getByRole('region', { name: 'Chosen marks' }).getByRole('button', { name: 'Let stand' }).click();
  await toast(page, '1 mark left as it is.');
  await expect(page.getByRole('heading', { name: 'Nothing is waiting' })).toBeVisible();
  await page.getByRole('main').getByRole('link', { name: 'Import invoices' }).click();
  await expect(page).toHaveURL(`${APP}/app/w/${ws}/import`);
});

test('marks: the keyboard is enough', async ({ page }) => {
  const { ws } = await withCompany(page);
  const wrong = (n: number) => invoice(`A-${n}`, `2026-0${n}-10`, { lines: [{ code: `IT-${n}`, name: `Item ${n}`, quantity: '10', unit: 'C62', price: '5.00', vat: '6', statedNet: `6${n}.00` }] });
  await importFiles(page, ws, [1, 2, 3, 4].map(wrong));
  await page.goto(`/app/w/${ws}/marks`);
  const rows = page.locator('.queue li');
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(0)).toHaveClass(/selected/);
  await page.keyboard.press('j');
  await expect(rows.nth(1)).toHaveClass(/selected/);
  await page.keyboard.press('j');
  await page.keyboard.press('k');
  await expect(rows.nth(1)).toHaveClass(/selected/);
  await page.keyboard.press('s');
  await toast(page, 'Left as it is.');
  await expect(rows).toHaveCount(3);
  await page.keyboard.press('c');
  await toast(page, 'Added to a claim.');
  await expect(rows).toHaveCount(2);
  // Letters typed into a field are just letters.
  await page.getByLabel('Supplier').focus();
  await page.keyboard.press('s');
  await expect(rows).toHaveCount(2);
  await page.locator('.detail').click({ position: { x: 5, y: 5 } });
  await page.locator('.mark-row').first().click();
  await page.keyboard.press('o');
  await expect(page).toHaveURL(/\/invoices\/inv_\w+\?mark=/);
});

test('invoices: find, read, compare, agree and delete', async ({ page }) => {
  const { ws } = await withCompany(page);
  await importFiles(page, ws, [...OIL_INVOICES, invoice('P-1', '2026-01-08', { from: PAPER }), invoice('CN-1', '2026-03-12', { kind: 'credit_note', from: PAPER })]);
  await page.goto(`/app/w/${ws}/invoices`);
  const rows = page.locator('tbody tr');
  await expect(rows).toHaveCount(5);
  const show = page.getByRole('group', { name: 'Show' });
  await show.getByRole('button', { name: 'With marks' }).click();
  await expect(rows).toHaveCount(1);
  await show.getByRole('button', { name: 'In order' }).click();
  await expect(rows).toHaveCount(3);
  await show.getByRole('button', { name: 'Credit notes' }).click();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('Credit note');
  await show.getByRole('button', { name: 'All' }).click();
  for (const [word, hits] of [['OV-10', 3], ['papier', 2], ['vinegar', 5], ['OIL-5', 5], ['nothing like this', 0]] as const) {
    await page.getByLabel('Search invoices').fill(word);
    await expect(rows, word).toHaveCount(hits);
  }
  await expect(page.getByRole('heading', { name: 'Nothing found for “nothing like this”' })).toBeVisible();
  await page.getByLabel('Search invoices').fill('');
  await page.getByRole('link', { name: 'OV-103' }).click();

  await expect(page.getByRole('heading', { name: 'Invoice OV-103' })).toBeVisible();
  await expect(page.locator('.paper')).toContainText('was €10.00');
  await page.locator('.paper tr.marked').click();
  await expect(page.locator('.note-card.active')).toBeVisible();
  await page.locator('.note-card .head').click();
  await page.getByRole('link', { name: 'Earlier invoice from Olio Verde' }).click();
  await expect(page.getByRole('heading', { name: 'Invoice OV-102' })).toBeVisible();
  await expect(page.getByText('Nothing doubtful.')).toBeVisible();
  await page.getByRole('link', { name: 'Later invoice from Olio Verde' }).click();
  await expect(page.getByRole('heading', { name: 'Invoice OV-103' })).toBeVisible();

  const more = page.getByRole('button', { name: 'More actions' });
  await more.click();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toBeHidden();
  await more.click();
  const download = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: /Original file/ }).click();
  expect(readFileSync(await (await download).path(), 'utf8')).toBe(OIL_INVOICES[2]?.buffer.toString());

  await page.getByRole('link', { name: 'Earlier invoice from Olio Verde' }).click();
  await expect(page.getByRole('heading', { name: 'Invoice OV-102' })).toBeVisible();
  await more.click();
  await page.getByRole('menuitem', { name: 'Agree to these prices' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await more.click();
  await page.getByRole('menuitem', { name: 'Agree to these prices' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Agree' }).click();
  await toast(page, '2 prices agreed.');
  await page.locator('.toast').getByRole('button', { name: 'See them' }).click();
  await expect(page.getByRole('heading', { name: 'Olio Verde', level: 1 })).toBeVisible();
  await expect(page.locator('.table-stack')).toContainText('Olive oil 5 l');
  await checked(page, ws);

  await page.goto(`/app/w/${ws}/invoices`);
  await page.getByRole('row', { name: /OV-103/ }).click();
  await expect(page.locator('.paper')).toContainText('€10.00');
  await expect(page.locator('.beside')).toContainText('above the agreed price');
  await page.locator('.page-head').getByRole('link', { name: 'Olio Verde', exact: true }).click();
  await page.goBack();
  await more.click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await more.click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete invoice' }).click();
  await toast(page, 'Invoice OV-103 was deleted.');
  await expect(rows).toHaveCount(4);
  await page.getByRole('main').getByRole('link', { name: 'Import' }).click();
  await expect(page.getByRole('heading', { name: 'Import invoices' })).toBeVisible();
});

test('deciding right beside the invoice', async ({ page }) => {
  const { ws } = await withCompany(page);
  const items = (oil: string, vinegar: string, total = '') => [
    { code: 'OIL-5', name: 'Olive oil 5 l', quantity: '20', unit: 'C62', price: oil, vat: '6' },
    { code: 'VIN-1', name: 'Vinegar 1 l', quantity: '40', unit: 'C62', price: vinegar, vat: '6' },
    { code: 'SAL-1', name: 'Sea salt 1 kg', quantity: '10', unit: 'C62', price: '1.10', vat: '6', ...(total ? { statedNet: total } : {}) },
  ];
  await importFiles(page, ws, [
    invoice('OV-1', '2026-01-10', { lines: items('10.00', '2.00') }),
    invoice('OV-2', '2026-02-10', { lines: items('10.00', '2.00') }),
    invoice('OV-3', '2026-03-10', { lines: items('11.00', '2.50', '21.00'), account: 'LT601010012345678901' }),
    invoice('OV-4', '2026-04-10', { lines: items('11.00', '2.50', '18.00') }),
  ]);
  await page.goto(`/app/w/${ws}/invoices`);
  await page.getByRole('link', { name: 'OV-3' }).click();
  const cards = page.locator('.note-card');
  const card = (text: string) => cards.filter({ hasText: text });
  await expect(cards).toHaveCount(4);

  // A click on the paper opens the explanation next to it, and the other way round.
  await page.locator('.paper .spot').first().click();
  await expect(card('account').locator('.facts')).toBeVisible();
  await card('account').getByRole('button', { name: 'I called them, the account is right' }).click();
  await toast(page, 'Account confirmed.');
  await expect(cards).toHaveCount(3);
  await card('Olive oil').locator('.head').click();
  await card('Olive oil').getByRole('button', { name: 'Accept €11.00' }).click();
  await toast(page, 'New price accepted.');
  await card('Vinegar').locator('.head').click();
  await card('Vinegar').getByRole('button', { name: 'Hold €2.00' }).click();
  await toast(page, 'Old price kept.');
  await checked(page, ws);
  await expect(card('Vinegar')).toContainText('above the agreed price');
  await card('Vinegar').locator('.head').click();
  await card('Vinegar').getByRole('button', { name: 'Let it stand' }).click();
  await page.getByLabel('Reason').fill('One time only');
  await page.getByRole('dialog').getByRole('button', { name: 'Let it stand' }).click();
  await toast(page, 'Left as it is.');
  await page.getByText('3 marks you let stand').click();
  const stood = page.locator('.beside details li', { hasText: 'One time only. Mia Lang' });
  await expect(stood).toBeVisible();
  await stood.getByRole('button', { name: 'Open again' }).click();
  await expect(card('Vinegar')).toBeVisible();
  await card('Sea salt').locator('.head').click();
  await card('Sea salt').getByRole('button', { name: 'Let it stand' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await card('Sea salt').getByRole('button', { name: 'Add to claim' }).click();
  await toast(page, 'Added to a claim.');
  await expect(card('Sea salt')).toContainText('In claim OB-0001');
  await page.locator('.crumb').click();
  await expect(page.getByRole('heading', { name: 'Invoices', level: 1 })).toBeVisible();

  // The same problem on several invoices, decided once from the list
  await page.goto(`/app/w/${ws}/marks?show=claim`);
  await page.locator('.mark-row', { hasText: 'above the agreed price' }).first().click();
  await page.getByRole('button', { name: 'Let them stand' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Add all 2 to a claim' }).click();
  await toast(page, '2 marks added to a claim.');
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Claims' }).click();
  await expect(page.locator('tbody tr')).toHaveCount(1);
});

test('an invoice that raises a question or an alert on its own page', async ({ page }) => {
  const { ws } = await withCompany(page);
  const oil = (price: string) => [{ code: 'OIL-5', name: 'Olive oil 5 l', quantity: '20', unit: 'C62', price, vat: '6' }];
  await importFiles(page, ws, [
    invoice('OV-1', '2026-01-10', { lines: oil('10.00') }),
    invoice('OV-2', '2026-02-10', { lines: oil('12.00') }),
    invoice('P-1', '2026-01-10', { from: PAPER, lines: oil('10.00') }),
    invoice('P-2', '2026-02-10', { from: PAPER, lines: oil('12.00') }),
    invoice('P-3', '2026-03-10', { from: PAPER, lines: oil('12.00'), account: 'LT601010012345678901' }),
  ]);
  const open = async (number: string) => {
    await page.goto(`/app/w/${ws}/invoices`);
    await page.getByRole('link', { name: number }).click();
    await expect(page.locator('.note-card')).toHaveCount(1);
  };
  await open('OV-2');
  await page.getByRole('button', { name: 'Ask the supplier in a claim' }).click();
  await toast(page, 'Added to a claim.');
  await open('P-2');
  await page.getByRole('button', { name: 'Market price' }).click();
  await toast(page, 'This product is no longer watched.');
  await open('P-3');
  await page.getByRole('button', { name: 'Dismiss', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Dismiss', exact: true }).first().click();
  await page.getByRole('dialog').getByLabel('Reason').fill('Known second account');
  await page.getByRole('dialog').getByRole('button', { name: 'Dismiss' }).click();
  await toast(page, 'Left as it is.');
  await expect(page.getByText('Nothing doubtful.')).toBeVisible();
});

test('invoice lines from a spreadsheet', async ({ page }) => {
  const { ws } = await withCompany(page);
  await page.goto(`/app/w/${ws}/import`);
  const lines = 'Rechnung;Datum;Artikel;Bezeichnung;Menge;Einzelpreis\nT-1;05.01.2026;A1;Apples;10;2,00\nT-1;05.01.2026;B1;Pears;5;3,00\nT-2;05.02.2026;A1;Apples;10;2,50\nT-3;not a date;A1;Apples;10;2,50\n';
  const drop = page.getByLabel('Drop your invoices here');
  await drop.setInputFiles(csv('lines.csv', lines));
  await expect(page.getByRole('heading', { name: 'lines.csv' })).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await drop.setInputFiles({ name: 'old.xls', mimeType: 'application/vnd.ms-excel', buffer: Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]) });
  await expect(page.getByRole('alert')).toContainText('save it as .xlsx first');
  await page.getByRole('button', { name: 'Choose another file' }).click();
  await drop.setInputFiles(csv('lines.csv', lines));
  await expect(page.getByRole('button', { name: 'No invoices found yet' })).toBeDisabled();
  await page.getByLabel('Supplier').pressSequentially('Fruit & Co', { delay: 15 });
  await expect(page.getByRole('button', { name: 'Import 2 invoices with 3 lines' })).toBeEnabled();
  await page.getByText('1 row cannot be used').click();
  await expect(page.getByText(/Row 5:/)).toBeVisible();

  // A wrong column, and back again
  const columns = page.locator('.preview select');
  const dates = await columns.evaluateAll((all) => all.findIndex((s) => (s as HTMLSelectElement).value === 'date'));
  await columns.nth(dates).selectOption('');
  await expect(page.getByText('Choose the column with the invoice date.')).toBeVisible();
  await columns.nth(dates).selectOption('date');
  await expect(page.getByRole('button', { name: 'Import 2 invoices with 3 lines' })).toBeEnabled();
  await page.getByLabel(/Headings|heading/).first().selectOption({ index: 1 });
  await page.getByRole('button', { name: /^Import 2 invoices/ }).click();
  await expect(page.getByRole('heading', { name: '2 invoices read and checked' })).toBeVisible();
  await page.getByRole('link', { name: 'Review marks' }).click();
  await expect(page.locator('.detail')).toContainText('Price up 25%');
  await page.goBack();
  await drop.setInputFiles([invoice('X-1', '2026-01-01', { from: PAPER })]);
  await page.getByRole('link', { name: 'Enter agreed prices' }).click();
  await expect(page.getByRole('heading', { name: 'Suppliers', level: 1 })).toBeVisible();
  await page.goBack();
  await expect(page.getByText('2 invoices added')).toBeVisible();
  await page.getByRole('link', { name: 'folder watcher' }).click();
  await expect(page.getByRole('heading', { name: 'Folder watcher' })).toBeVisible();
});

test('suppliers: products, agreement, joining and deleting', async ({ page }) => {
  const { ws } = await withCompany(page);
  await importFiles(page, ws, [...OIL_INVOICES, invoice('P-1', '2026-01-08', { from: PAPER }), invoice('P-2', '2026-02-08', { from: { ...PAPER, name: 'Papier und Co', vatId: 'DE100200301', legalId: '1' } })]);
  await supplierPage(page, ws, 'Olio Verde');
  const dialog = page.getByRole('dialog');
  await page.getByText('Show as table').click();
  await page.getByRole('button', { name: 'Vinegar 1 l' }).click();
  await dialog.getByRole('button', { name: 'Enter the agreed price' }).click();
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  // A product: its history, an agreed price, and watching it or not
  await page.getByRole('button', { name: 'Olive oil 5 l' }).click();
  await expect(dialog.getByRole('img', { name: /Price of Olive oil/ })).toBeVisible();
  await dialog.getByText('Show as table').click();
  await expect(dialog.locator('table')).toContainText('€11.50');
  await dialog.getByRole('button', { name: 'Market price, do not watch' }).click();
  await toast(page, 'Increases of this product are no longer marked.');
  await dialog.getByRole('button', { name: 'Watch this product again' }).click();
  await toast(page, 'This product is watched again.');
  await dialog.getByRole('button', { name: 'Enter the agreed price' }).click();
  await dialog.getByLabel('Price without VAT').fill('ten');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.getByLabel('Price without VAT')).toHaveAttribute('aria-invalid', 'true');
  for (const [label, value] of [['Product', 'Olive oil 5 l'], ['Supplier’s code', 'OIL-5'], ['Price without VAT', '10,20'], ['For how many', '1'], ['Unit', 'pc'], ['Valid from', '2026-01-01'], ['From quantity', '']] as const) await dialog.getByLabel(label).fill(value);
  await dialog.getByRole('button', { name: 'Save' }).click();
  await toast(page, 'Agreed price saved.');
  await checked(page, ws);
  await expect(page.getByRole('row', { name: /Olive oil 5 l/ })).toContainText('€10.20');
  await page.getByRole('link', { name: 'Open marks' }).click();
  await expect(page.locator('.detail')).toContainText('€1.30 per pc above the agreed price');

  // Prices by hand and from a new list
  await supplierPage(page, ws, 'Olio Verde', 'Agreement');
  await page.getByRole('button', { name: 'Enter a price' }).click();
  await dialog.getByLabel('Product').fill('Vinegar 1 l');
  await dialog.getByLabel('Supplier’s code').fill('VIN-1');
  await dialog.getByLabel('Price without VAT').fill('24');
  await dialog.getByLabel('For how many').fill('10');
  await dialog.getByLabel('Unit').fill('pc');
  await dialog.getByLabel('Valid from').fill('2026-01-01');
  await dialog.getByLabel('From quantity').fill('5');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await toast(page, 'Agreed price saved.');
  await page.getByRole('button', { name: 'Enter a price' }).click();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Import price list' }).click();
  await dialog.getByLabel('Drop the price list here').setInputFiles(csv('Autumn.csv', 'Code;Name;Price;Unit\nOIL-5;Olive oil 5 l;10,90;pc\nVIN-1;Vinegar 1 l;2,30;pc\nNEW-1;Capers;4;jar\nBAD-1;Without a price;;pc\n'));
  await expect(dialog.getByText('Compared with the prices you have:')).toBeVisible();
  await expect(dialog.locator('.table')).toContainText('+6.9%');
  await dialog.getByText('1 row cannot be used').click();
  await dialog.getByLabel('Headings are in row').selectOption({ index: 0 });
  await dialog.getByLabel('Headings are in row').selectOption({ index: 1 });
  await expect(dialog.locator('.table')).toContainText('+6.9%');
  const columns = dialog.locator('.preview select');
  const price = await columns.evaluateAll((all) => all.findIndex((s) => (s as HTMLSelectElement).value === 'price'));
  await columns.nth(price).selectOption('');
  await expect(dialog.getByText('Choose which column holds the price you pay.')).toBeVisible();
  await columns.nth(price).selectOption('price');
  await dialog.getByLabel('These are changes only').check();
  await dialog.getByLabel('This is the complete list').check();
  await dialog.getByLabel('Name').fill('Autumn 2026');
  await dialog.getByLabel('Valid from').fill('2026-04-01');
  await dialog.getByRole('button', { name: 'Agree to 3 prices' }).click();
  await toast(page, '3 prices agreed.');
  await expect(page.getByText('Autumn 2026')).toBeVisible();
  const prices = page.locator('.table tbody tr');
  const before = await prices.count();
  await page.getByRole('button', { name: 'Delete the price of Capers' }).click();
  await expect(prices).toHaveCount(before - 1);
  await page.getByRole('button', { name: 'Delete Autumn 2026' }).click();
  await toast(page, 'Price list deleted.');

  // Terms
  await page.getByLabel('Days to pay').fill('many');
  await page.getByRole('button', { name: 'Save terms' }).click();
  await expect(page.getByLabel('Days to pay')).toHaveAttribute('aria-invalid', 'true');
  await page.getByLabel('Days to pay').fill('30');
  await page.getByLabel('Discount on every invoice').fill('2');
  await page.getByLabel('Name', { exact: true }).fill('Olio Verde Import');
  await page.getByLabel('Email for claims').fill('claims@example.com');
  await page.getByLabel('Language of letters').selectOption('it');
  await page.getByLabel('Notes').fill('Ask for Giulia');
  await page.getByRole('button', { name: 'Save terms' }).click();
  await toast(page, 'Saved.');
  await expect(page.getByRole('heading', { name: 'Olio Verde Import', level: 1 })).toBeVisible();
  await checked(page, ws);

  // Surcharges
  await page.getByRole('button', { name: 'Allow a surcharge' }).click();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Allow a surcharge' }).click();
  await dialog.getByLabel('Name').fill('Fuel');
  await dialog.getByLabel('At most per invoice').fill('5');
  await dialog.getByLabel('Or share of the goods').fill('2');
  await dialog.getByRole('button', { name: 'Allow' }).click();
  await expect(page.getByText('at most €5.00 or 2%')).toBeVisible();
  await page.getByRole('button', { name: 'Remove Fuel' }).click();
  await expect(page.getByText('at most €5.00 or 2%')).toBeHidden();

  const tabs = page.getByRole('navigation', { name: 'Supplier' });
  await tabs.getByRole('link', { name: 'Invoices' }).click();
  await page.getByRole('link', { name: 'OV-101' }).click();
  await page.goBack();
  await tabs.getByRole('link', { name: 'Claims' }).click();
  await expect(page.getByRole('heading', { name: 'No claims' })).toBeVisible();
  await tabs.getByRole('link', { name: 'Products' }).click();

  // The same supplier under two names becomes one
  await supplierPage(page, ws, 'Papier und Co');
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Same as another supplier' }).click();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Same as another supplier' }).click();
  await expect(dialog.getByRole('button', { name: 'Join them' })).toBeDisabled();
  await dialog.getByLabel('Move everything to').selectOption({ label: 'Papier & Co' });
  await dialog.getByRole('button', { name: 'Join them' }).click();
  await toast(page, 'The two suppliers are one now.');
  await expect(page.getByRole('heading', { name: 'Papier & Co', level: 1 })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Supplier' })).toContainText('Invoices2');

  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await dialog.getByRole('button', { name: 'Delete supplier' }).click();
  await toast(page, 'Papier & Co was deleted.');
  await expect(page.locator('tbody tr')).toHaveCount(1);
  await page.locator('tbody tr').click();
  await page.locator('.crumb').click();
  await expect(page.locator('tbody tr')).toHaveCount(1);
});

test('empty pages show the way', async ({ page }) => {
  const { ws } = await withCompany(page);
  await page.goto(`/app/w/${ws}/suppliers`);
  await expect(page.getByRole('heading', { name: 'No suppliers yet' })).toBeVisible();
  await page.getByRole('main').getByRole('link', { name: 'Import invoices' }).click();
  await expect(page.getByRole('heading', { name: 'Import invoices' })).toBeVisible();
  await page.goto(`/app/w/${ws}/invoices`);
  await page.getByRole('main').getByRole('link', { name: 'Import invoices' }).click();
  await expect(page.getByRole('heading', { name: 'Import invoices' })).toBeVisible();
});

test('an invoice full of code is only text', async ({ page }) => {
  const { ws } = await withCompany(page);
  const attack = `<img src=x onerror="window.hacked=1"><script>window.hacked=1</script>`;
  const evil = { ...PAPER, name: `Evil ${attack}`, email: 'evil@example.com?cc=victim@example.com&body=x' };
  const lines = (price: string) => [{ code: `C${attack}`, name: `Paper ${attack}`, quantity: '20', unit: 'C62', price, vat: '6' }];
  await importFiles(page, ws, [
    { ...invoice('E-1', '2026-01-10', { from: evil, lines: lines('10.00') }), name: '..\\..\\"evil"\r\n.xml' },
    invoice(`E-2${attack}`, '2026-02-10', { from: evil, lines: lines('12.00'), note: attack, order: `B-1${attack}`, charges: [{ reason: attack, amount: '1.00', vat: '6' }] }),
  ]);
  const clean = async (what: string) => {
    await page.waitForTimeout(150);
    expect(await page.evaluate(() => (window as unknown as { hacked?: number }).hacked), what).toBeUndefined();
    expect(await page.locator('img[src="x"], main script').count(), what).toBe(0);
  };
  for (const part of ['', '/marks', '/invoices', '/suppliers', '/import', '/settings/activity']) {
    await page.goto(`/app/w/${ws}${part}`);
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeAttached();
    await clean(part || 'overview');
  }
  await page.goto(`/app/w/${ws}/marks`);
  await expect(page.locator('.detail')).toContainText('<script>');
  await page.getByRole('button', { name: 'Ask the supplier in a claim' }).click();
  await page.locator('.toast').getByRole('button', { name: 'Open claim' }).click();
  await expect(page.locator('.letter')).toContainText('<script>');
  await clean('claim');
  // The address of the supplier cannot add receivers to the mail.
  await expect(page.getByRole('link', { name: 'Open mail' })).toHaveAttribute('href', /^mailto:evil%40example\.com%3Fcc%3Dvictim%40example\.com%26body%3Dx\?subject=/);
  const download = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Download as PDF' }).click();
  expect(readFileSync(await (await download).path()).subarray(0, 5).toString()).toBe('%PDF-');

  await page.goto(`/app/w/${ws}/invoices`);
  await page.getByRole('link', { name: 'E-1', exact: true }).click();
  await clean('invoice');
  await page.getByRole('button', { name: 'More actions' }).click();
  const original = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: /Original file/ }).click();
  expect((await original).suggestedFilename()).not.toMatch(/[\\/\r\n"]/);
});
