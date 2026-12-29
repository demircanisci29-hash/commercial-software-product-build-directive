import type { Page } from '@playwright/test';
import { checked, expect, importFiles, invoice, test, withCompany, withSample } from './support/test.ts';

const wide = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

test('the whole app works on a phone', async ({ page }) => {
  const { ws } = await withSample(page);
  await checked(page, ws);
  await page.goto('/app');
  const tabs = page.getByRole('navigation', { name: 'Main' });
  await expect(page.locator('.side')).toBeHidden();
  await expect(page.locator('.lead-figure .amount')).toBeVisible();
  expect(await wide(page), 'overview').toBeLessThanOrEqual(0);

  // A mark opens on top of the list, and the list is there again after the decision.
  await tabs.getByRole('link', { name: /Marks/ }).click();
  const rows = page.locator('.queue li');
  await expect(rows.first()).toBeVisible();
  const before = await rows.count();
  await page.locator('.mark-row', { hasText: 'above the agreed price' }).first().click();
  const sheet = page.getByRole('dialog');
  await expect(sheet).toBeVisible();
  expect(await wide(page), 'mark').toBeLessThanOrEqual(0);
  await sheet.getByLabel(/^Decide on/).uncheck();
  await sheet.getByLabel(/^Decide on/).check();
  await sheet.getByRole('button', { name: 'Close' }).click();
  await expect(sheet).toBeHidden();
  await page.locator('.mark-row', { hasText: /^Price up|Price up/ }).first().click();
  await sheet.getByRole('button', { name: /^Hold/ }).click();
  await expect(sheet).toBeHidden();
  await checked(page, ws);
  await page.locator('.mark-row', { hasText: 'above the agreed price' }).first().click();
  await sheet.getByRole('button', { name: /Add (all \d+ )?to (a )?claim/ }).click();
  await expect(sheet).toBeHidden();
  await expect.poll(() => rows.count()).toBeLessThan(before);

  await tabs.getByRole('link', { name: 'Claims' }).click();
  await page.locator('tbody tr').first().click();
  await expect(page.locator('.letter')).toBeVisible();
  expect(await wide(page), 'claim').toBeLessThanOrEqual(0);
  // The difference of every line is in view without scrolling sideways.
  const last = page.locator('.letter tbody tr').first().locator('td').last();
  const box = await last.boundingBox();
  expect((box?.x ?? 999) + (box?.width ?? 0)).toBeLessThanOrEqual(page.viewportSize()?.width ?? 0);

  await tabs.getByRole('link', { name: 'Invoices' }).click();
  await page.locator('tbody tr').first().click();
  await expect(page.locator('.paper')).toBeVisible();
  expect(await wide(page), 'invoice').toBeLessThanOrEqual(0);

  await tabs.getByRole('link', { name: 'Suppliers' }).click();
  await page.locator('tbody tr').first().click();
  await expect(page.getByRole('heading', { name: 'What the same basket costs' })).toBeVisible();
  expect(await wide(page), 'supplier').toBeLessThanOrEqual(0);
  for (const tab of ['Agreement', 'Invoices', 'Claims', 'Products']) {
    await page.getByRole('navigation', { name: 'Supplier' }).getByRole('link', { name: tab }).click();
    expect(await wide(page), tab).toBeLessThanOrEqual(0);
  }
  await page.locator('tr.go').first().click();
  await expect(sheet.getByRole('img', { name: /^Price of/ })).toBeVisible();
  await sheet.getByRole('button', { name: 'Close' }).click();
  await tabs.getByRole('link', { name: 'Overview' }).click();
  await page.locator('.top').getByRole('link', { name: 'Obelus, overview' }).click();

  const more = page.getByRole('button', { name: 'More', exact: true });
  await more.click();
  await page.getByRole('menuitem', { name: 'Import invoices' }).click();
  await expect(page.getByRole('heading', { name: 'Import invoices' })).toBeVisible();
  expect(await wide(page), 'import').toBeLessThanOrEqual(0);
  await more.click();
  await page.getByRole('menuitem', { name: 'Settings' }).click();
  for (const part of ['Checks', 'Team', 'Plan', 'Automatic import', 'Activity', 'Your data', 'Company']) {
    await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('link', { name: part }).click();
    await expect(page.locator('.setting').first()).toBeVisible();
    expect(await wide(page), part).toBeLessThanOrEqual(0);
  }
  await page.locator('.top .company-switch').click();
  await page.getByRole('menuitem', { name: 'Fennel & Rye Bakery' }).click();
  await page.locator('.top .company-switch').click();
  await page.getByRole('menuitem', { name: 'Add a company' }).click();
  await expect(page.getByRole('heading', { name: 'Your company' })).toBeVisible();
  await page.goto('/app');
  await more.click();
  await page.getByRole('menuitem', { name: 'Your account' }).click();
  await expect(page.getByRole('heading', { name: 'Your account', exact: true })).toBeVisible();
  expect(await wide(page), 'account').toBeLessThanOrEqual(0);
  await page.getByRole('link', { name: 'Back' }).click();
  await more.click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  expect(await wide(page), 'sign in').toBeLessThanOrEqual(0);
});

test('the website works on a phone', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.demo .paper')).toBeVisible();
  expect(await wide(page)).toBeLessThanOrEqual(0);
  await page.locator('.languages summary').click();
  await page.locator('.languages').getByRole('link', { name: 'Türkçe' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Her tedarikçi faturası, satır satır kontrol edilir.');
  expect(await wide(page)).toBeLessThanOrEqual(0);
  await page.goBack();
  await page.locator('.hero').getByRole('link', { name: 'Check 300 invoices free' }).click();
  await expect(page.getByRole('heading', { name: 'Create your account' })).toBeVisible();
  for (const path of ['/privacy', '/terms', '/imprint', '/nowhere']) {
    await page.goto(path);
    expect(await wide(page), path).toBeLessThanOrEqual(0);
  }
});

test('files can be chosen from the phone', async ({ page }) => {
  const { ws } = await withCompany(page);
  await importFiles(page, ws, [invoice('OV-1', '2026-01-10')]);
  await page.goto(`/app/w/${ws}/import`);
  await page.getByLabel('Drop your invoices here').setInputFiles([invoice('OV-2', '2026-02-10', { price: '12.00' })]);
  await expect(page.getByRole('heading', { name: '1 invoice read and checked' })).toBeVisible();
  await page.getByRole('link', { name: 'Review marks' }).click();
  await page.locator('.mark-row').click();
  await page.getByRole('dialog').getByRole('button', { name: /^Accept/ }).click();
  await expect(page.getByRole('heading', { name: 'Nothing is waiting' })).toBeVisible();
});

test('every decision fits on a phone', async ({ page }) => {
  const { ws } = await withCompany(page);
  const line = (code: string, price: string) => ({ code, name: `Product ${code}`, quantity: '20', unit: 'C62', price, vat: '6' });
  const lines = (more: number) => ['A', 'B', 'C'].map((code) => line(code, (10 + more).toFixed(2)));
  await importFiles(page, ws, [invoice('OV-1', '2026-01-10', { lines: lines(0) }), invoice('OV-2', '2026-02-10', { lines: [...lines(2), { ...line('D', '5.00'), statedNet: '130.00' }] })]);
  const sheet = page.getByRole('dialog');
  const open = async (text: string) => {
    await page.goto(`/app/w/${ws}/marks`);
    await page.locator('.mark-row', { hasText: text }).click();
    await expect(sheet).toBeVisible();
  };
  await open('Product A');
  await sheet.getByRole('link', { name: 'Open invoice' }).click();
  await expect(page.locator('.note-card.active')).toBeVisible();
  await open('Product D');
  await sheet.getByRole('link', { name: 'Olio Verde' }).click();
  await expect(page.getByRole('heading', { name: 'Olio Verde', level: 1 })).toBeVisible();
  await open('Product A');
  await sheet.getByRole('button', { name: 'Ask the supplier in a claim' }).click();
  await expect(page.locator('.toast', { hasText: 'Added to a claim.' })).toBeVisible();
  await open('Product B');
  await sheet.getByRole('button', { name: 'Market price' }).click();
  await expect(page.locator('.toast', { hasText: 'no longer watched' })).toBeVisible();
  await open('Product D');
  await sheet.getByRole('button', { name: 'Let it stand' }).click();
  // The question lies on top of the mark.
  await page.getByRole('dialog', { name: 'Let it stand' }).getByRole('button', { name: 'Let it stand' }).click();
  await expect(page.locator('.toast', { hasText: 'Left as it is.' })).toBeVisible();
  await expect(sheet).toHaveCount(0);
});
