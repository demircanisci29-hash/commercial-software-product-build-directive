import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { Page } from '@playwright/test';
import { strFromU8, unzipSync } from 'fflate';
import { APP, PAPER, PASSWORD, checked, expect, importFiles, invoice, mailTo, newAddress, test, withCompany, withSample } from './support/test.ts';

const toast = (page: Page, text: string | RegExp) => expect(page.locator('.toast', { hasText: text }).first()).toBeVisible();
const section = (page: Page, name: string) => page.getByRole('navigation', { name: 'Settings sections' }).getByRole('link', { name });
const setting = (page: Page, title: string) => page.locator('.setting', { has: page.getByRole('heading', { name: title, exact: true }) });

test('company details and the weekly summary', async ({ page }) => {
  const { ws } = await withCompany(page);
  await page.goto(`/app/w/${ws}`);
  await page.getByRole('navigation', { name: 'Settings' }).getByRole('link', { name: 'Settings' }).click();
  await page.getByLabel('Name').fill('');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByLabel('Name')).toHaveAttribute('aria-invalid', 'true');
  await page.getByLabel('Name').fill('Bakery Two');
  await page.getByLabel('Country').selectOption('DE');
  await page.getByLabel('Main currency').selectOption('CHF');
  await page.getByLabel('VAT number').fill('DE 123456789');
  await page.getByRole('button', { name: 'Save' }).click();
  await toast(page, 'Saved.');
  await expect(page.locator('.side .company-switch')).toContainText('Bakery Two');
  const weekly = page.getByRole('switch', { name: /Weekly summary/ });
  const before = await weekly.isChecked();
  await weekly.click();
  await expect(weekly).toBeChecked({ checked: !before });
  await page.reload();
  await expect(page.getByLabel('VAT number')).toHaveValue('DE123456789');
  await expect(page.getByLabel('Main currency')).toHaveValue('CHF');
  await expect(weekly).toBeChecked({ checked: !before });
});

test('checks can be stricter, looser or off, and earlier decisions are kept', async ({ page }) => {
  const { ws } = await withCompany(page);
  await importFiles(page, ws, [invoice('OV-1', '2026-01-10'), invoice('OV-2', '2026-02-10', { price: '10.15' }), invoice('P-1', '2026-01-10', { from: PAPER }), invoice('P-2', '2026-02-10', { from: PAPER, price: '12.00' })]);
  await page.goto(`/app/w/${ws}/settings/checks`);
  await page.getByLabel('Mark increases from').fill('a bit');
  await page.getByRole('button', { name: 'Save and check again' }).click();
  await expect(page.getByLabel('Mark increases from')).toHaveAttribute('aria-invalid', 'true');
  await page.getByLabel('Mark increases from').fill('1');
  await page.getByLabel('Ignore overcharges up to').fill('0,2');
  await page.getByLabel('Ignore anything worth less than').fill('0.5');
  await page.getByRole('button', { name: 'Save and check again' }).click();
  await toast(page, 'Saved. All invoices are checked again.');
  await checked(page, ws);
  const main = page.getByRole('navigation', { name: 'Main' });
  await main.getByRole('link', { name: /Marks/ }).click();
  await expect(page.locator('.queue li')).toHaveCount(2);

  await page.goto(`/app/w/${ws}/settings/checks`);
  await expect(page.getByRole('switch')).toHaveCount(14);
  for (const box of await page.getByRole('switch').all()) await box.click();
  await page.getByRole('button', { name: 'Save and check again' }).click();
  await toast(page, 'Saved. All invoices are checked again.');
  await checked(page, ws);
  await main.getByRole('link', { name: /Marks/ }).click();
  await expect(page.getByRole('heading', { name: 'Nothing is waiting' })).toBeVisible();
  await page.goto(`/app/w/${ws}/settings/checks`);
  await expect(page.getByRole('switch', { name: /Price increase/ })).not.toBeChecked();
});

test('a team: invite, limit, change and remove', async ({ page, stranger }) => {
  const { email, ws } = await withCompany(page);
  await importFiles(page, ws, [invoice('OV-1', '2026-01-10'), invoice('OV-2', '2026-02-10', { price: '12.00' })]);
  await page.goto(`/app/w/${ws}/settings/team`);
  const dialog = page.getByRole('dialog');
  await page.getByRole('button', { name: 'Invite someone' }).click();
  await dialog.getByLabel('Email address').fill('tom@example.com');
  await dialog.getByRole('button', { name: 'Send invitation' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Confirm your own email address first.');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await page.goto((await mailTo(email, /Confirm your email address/)).link);
  await expect(page.getByRole('heading', { name: 'Address confirmed' })).toBeVisible();

  await page.goto(`/app/w/${ws}/settings/team`);
  const tom = newAddress('tom');
  await page.getByRole('button', { name: 'Invite someone' }).click();
  await dialog.getByRole('radio', { name: /^Admin/ }).check();
  await dialog.getByRole('radio', { name: /^Reviewer/ }).check();
  await dialog.getByRole('radio', { name: /^Viewer/ }).check();
  await dialog.getByLabel('Email address').fill(tom);
  await dialog.getByRole('button', { name: 'Send invitation' }).click();
  await toast(page, `Invitation sent to ${tom}.`);
  await page.getByRole('row', { name: new RegExp(tom) }).getByRole('button', { name: 'Withdraw' }).click();
  await toast(page, 'Invitation withdrawn.');
  const { link: withdrawn } = await mailTo(tom, /invited you/);
  await stranger.goto(withdrawn);
  await expect(stranger.getByRole('heading', { name: 'This link no longer works' })).toBeVisible();
  await stranger.getByRole('link', { name: 'Go to sign in' }).click();
  await page.getByRole('button', { name: 'Invite someone' }).click();
  await dialog.getByRole('radio', { name: /^Viewer/ }).check();
  await dialog.getByLabel('Email address').fill(tom);
  await dialog.getByRole('button', { name: 'Send invitation' }).click();
  await toast(page, `Invitation sent to ${tom}.`);

  // Tom creates an account from the mail and can look, but not touch.
  await expect.poll(async () => (await mailTo(tom, /invited you/)).link).not.toBe(withdrawn);
  const { link } = await mailTo(tom, /invited you/);
  await stranger.goto(link);
  await expect(stranger.getByRole('heading', { name: 'Join Bakery One' })).toBeVisible();
  await stranger.getByRole('link', { name: 'Create an account' }).click();
  await expect(stranger.getByLabel('Email address')).toHaveValue(tom);
  await stranger.getByLabel('Your name').fill('Tom Reed');
  await stranger.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await stranger.getByRole('button', { name: 'Create account' }).click();
  await expect(stranger.getByRole('link', { name: 'Review 1 mark' })).toBeVisible();
  await expect(stranger.getByRole('link', { name: 'Import invoices' })).toBeHidden();
  await stranger.getByRole('link', { name: 'Review 1 mark' }).click();
  await expect(stranger.locator('.detail').getByRole('link', { name: 'Open invoice' })).toBeVisible();
  await expect(stranger.locator('.detail').getByRole('button')).toHaveCount(0);
  await expect(stranger.locator('.queue .check')).toHaveCount(0);
  await stranger.goto(`/app/w/${ws}/import`);
  await expect(stranger.getByText('Your role lets you look at invoices, not import them.')).toBeVisible();
  for (const [part, text] of [['company', 'Only admins can change this.'], ['checks', 'Only admins can change this.'], ['keys', 'Only admins can set up automatic import.'], ['data', 'Only admins can export.'], ['plan', 'Only the owner of the account can change the plan.']] as const) {
    await stranger.goto(`/app/w/${ws}/settings/${part}`);
    await expect(stranger.getByText(text), part).toBeVisible();
  }

  // Now Tom may review.
  await page.reload();
  await page.getByLabel('Role of Tom Reed').selectOption('reviewer');
  await toast(page, 'Role changed.');
  await stranger.goto(`/app/w/${ws}/marks`);
  await expect(stranger.getByRole('button', { name: /^Hold/ })).toBeVisible();

  // Tom leaves and is invited again, this time with an account.
  await stranger.goto(`/app/w/${ws}/settings/team`);
  await stranger.getByRole('button', { name: 'Leave' }).click();
  await expect(stranger.getByRole('heading', { name: 'Welcome, Tom' })).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'Invite someone' }).click();
  await dialog.getByLabel('Email address').fill(tom);
  await dialog.getByRole('button', { name: 'Send invitation' }).click();
  await toast(page, `Invitation sent to ${tom}.`);
  await expect.poll(async () => (await mailTo(tom, /invited you/)).link).not.toBe(link);
  const again = (await mailTo(tom, /invited you/)).link;
  // Mia opens the link by accident.
  await page.goto(again);
  await expect(page.getByText(`You are signed in as ${email}.`)).toBeVisible();
  await page.getByRole('button', { name: 'Sign in as someone else' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await page.goto(again);
  await page.getByRole('link', { name: 'Sign in to accept' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await stranger.goto(again);
  await stranger.getByRole('button', { name: 'Accept the invitation' }).click();
  await expect(stranger.getByRole('link', { name: 'Review 1 mark' })).toBeVisible();

  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText(`You are signed in as ${email}.`)).toBeVisible();
  await page.goto(`/app/w/${ws}/settings/team`);
  await page.getByRole('row', { name: /Tom Reed/ }).getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByRole('row', { name: /Tom Reed/ })).toBeHidden();
  await stranger.reload();
  await expect(stranger.getByText('This company was not found.')).toBeVisible();

  // Everything that happened can be looked up.
  await section(page, 'Activity').click();
  await expect(page.locator('.timeline')).toContainText('removed Tom Reed');
  await expect(page.locator('.timeline')).toContainText(`invited ${tom} as Viewer`);
});

test('buying, switching and cancelling a plan', async ({ page }) => {
  const { ws } = await withCompany(page);
  await page.goto(`/app/w/${ws}`);
  await page.goto(`/app/w/${ws}/settings/company`);
  await section(page, 'Plan').click();
  await expect(page.getByText('You are on the free plan.')).toBeVisible();
  await expect(page.getByText('300 of 300 left')).toBeVisible();
  const plans = page.locator('.plans > section');
  await expect(plans.nth(1)).toContainText('€290');
  await page.getByRole('button', { name: 'Monthly' }).click();
  await expect(plans.nth(1)).toContainText('€29');
  await page.getByRole('button', { name: /Yearly/ }).click();
  await page.getByRole('button', { name: 'Monthly' }).click();

  // The payment page belongs to Stripe. Here a stand-in plays its part.
  await plans.nth(2).getByRole('button', { name: 'Choose' }).click();
  await expect(page.getByRole('heading', { name: 'Test payment' })).toBeVisible();
  await expect(page.getByText('price_business_month')).toBeVisible();
  await page.getByRole('link', { name: 'Back' }).click();
  await expect(page.getByText('You are on the free plan.')).toBeVisible();
  for (const [index, price] of [[1, 'price_shop_year'], [3, 'price_practice_year'], [2, 'price_business_year']] as const) {
    await page.goto(`/app/w/${ws}/settings/plan`);
    await plans.nth(index).getByRole('button', { name: 'Choose' }).click();
    await expect(page.getByText(price)).toBeVisible();
  }
  await page.getByRole('button', { name: 'Pay' }).click();
  await expect(page.getByText('You are on the Business plan now.')).toBeVisible();
  await expect(page.getByText(/Business, paid by the year\. Renews on/)).toBeVisible();
  await expect(plans.nth(2)).toContainText('Yours');

  // Now a second company is allowed.
  await page.locator('.side .company-switch').click();
  await page.getByRole('menuitem', { name: 'Add a company' }).click();
  await page.getByLabel('Name').fill('Second shop');
  await page.getByLabel('Country').selectOption('NL');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.locator('.side .company-switch')).toContainText('Second shop');
  await page.locator('.side .company-switch').click();
  await page.getByRole('menuitem', { name: 'Bakery One' }).click();
  await expect(page.locator('.side .company-switch')).toContainText('Bakery One');

  await page.goto(`/app/w/${ws}/settings/plan`);
  await plans.nth(1).getByRole('button', { name: 'Switch' }).click();
  await expect(page.getByRole('heading', { name: 'Test customer page' })).toBeVisible();
  await page.getByLabel('Plan').selectOption('price_shop_month');
  await page.getByRole('button', { name: 'Switch plan' }).click();
  await expect(page.getByText(/Shop, paid by the month/)).toBeVisible();
  await page.getByRole('button', { name: 'Manage subscription' }).click();
  await page.getByRole('button', { name: 'Cancel plan' }).click();
  await expect(page.getByText(/Shop, paid by the month\. Ends on/)).toBeVisible();
});

test('the free plan ends with a hint, not with a surprise', async ({ page }) => {
  const { ws } = await withCompany(page);
  // 300 free checks and 15 for this month
  for (let part = 0; part < 4; part++) {
    await importFiles(page, ws, Array.from({ length: 80 - (part === 3 ? 5 : 0) }, (_, i) => invoice(`N-${part}-${i}`, `2026-0${part + 1}-${String((i % 27) + 1).padStart(2, '0')}`, { order: `B-${part}-${i}` })));
  }
  await page.goto(`/app/w/${ws}`);
  await expect(page.getByText('This month’s invoices are used up.')).toBeVisible();
  await page.goto(`/app/w/${ws}/import`);
  await page.getByLabel('Drop your invoices here').setInputFiles([invoice('ONE-MORE', '2026-06-01', { order: 'B-X' })]);
  await expect(page.getByText('Your plan’s invoices for this month are used up.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'See plans' }).click();
  await expect(page.getByText('15 of 15')).toBeVisible();

  await page.goto(`/app/w/${ws}/invoices`);
  await expect(page.locator('.more')).toContainText('60 of 315');
  await page.getByRole('button', { name: 'Show more' }).click();
  await expect(page.locator('tbody tr')).toHaveCount(130);
  await page.locator('.side .company-switch').click();
  await page.getByRole('menuitem', { name: 'Add a company' }).click();
  await page.getByLabel('Name').fill('Second shop');
  await page.getByLabel('Country').selectOption('NL');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByText('The Free plan includes 1 company.')).toBeVisible();
  await page.getByRole('link', { name: 'See plans' }).click();
  await expect(page.getByRole('heading', { name: 'All plans' })).toBeVisible();
});

test('access keys, and the folder watcher that people download', async ({ page, copied }) => {
  const { ws } = await withCompany(page);
  await page.goto(`/app/w/${ws}/settings/keys`);
  await page.getByRole('button', { name: 'Create key' }).click();
  await expect(page.getByLabel('New key')).toHaveAttribute('aria-invalid', 'true');
  await page.getByLabel('New key').fill('Office PC');
  await page.getByRole('button', { name: 'Create key' }).click();
  await expect(page.getByText('Copy this key now.')).toBeVisible();
  await setting(page, 'Access keys').getByRole('button', { name: 'Copy' }).click();
  const key = await copied(page);
  expect(key).toMatch(/^obk_/);

  const watcher = setting(page, 'Folder watcher');
  await watcher.getByRole('button', { name: 'Copy' }).click();
  expect(await copied(page)).toBe(`node obelus-courier.mjs --server ${APP} --folder "C:\\Invoices"`);
  const download = page.waitForEvent('download');
  await watcher.getByRole('link', { name: 'Download the folder watcher' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('obelus-courier.mjs');

  // The downloaded file does what the page says.
  const folder = mkdtempSync(join(tmpdir(), 'obelus-watch-'));
  const program = join(folder, 'obelus-courier.mjs');
  await file.saveAs(program);
  writeFileSync(join(folder, 'OV-1.xml'), invoice('OV-1', '2026-01-10').buffer);
  const { stdout } = await promisify(execFile)(process.execPath, [program, '--server', APP, '--folder', folder, '--once'], { env: { ...process.env, OBELUS_KEY: key, OBELUS_COURIER_HOME: join(folder, 'home') } });
  expect(stdout).toContain('Connected to Bakery One.');
  expect(stdout).toContain('+ OV-1.xml: Olio Verde, OV-1');
  await page.goto(`/app/w/${ws}/import`);
  await expect(page.getByText('By an access key')).toBeVisible();

  await page.goto(`/app/w/${ws}/settings/keys`);
  await expect(page.getByText('Last used')).toBeVisible();
  await page.getByRole('button', { name: 'Delete Office PC' }).click();
  await expect(page.getByRole('button', { name: 'Delete Office PC' })).toBeHidden();
  const refused = await page.request.get('/api/v1/company', { headers: { authorization: `Bearer ${key}` } });
  expect(refused.status()).toBe(401);
});

test('everything can be taken along', async ({ page }) => {
  const { ws } = await withSample(page);
  await checked(page, ws);
  await page.goto(`/app/w/${ws}/settings/data`);
  const download = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Download everything' }).click();
  const files = unzipSync(readFileSync(await (await download).path()));
  const names = Object.keys(files);
  for (const table of ['invoices', 'marks', 'claims', 'suppliers']) expect(names.some((n) => n.includes(table) && n.endsWith('.csv')), `${table} in ${names.slice(0, 12).join(', ')}`).toBe(true);
  expect(names.filter((n) => n.endsWith('.xml')).length).toBe(87);
  const invoices = names.find((n) => n.endsWith('invoices.csv')) ?? '';
  expect(strFromU8(files[invoices] as Uint8Array)).toContain('Oststern Mühle GmbH');

  await page.getByRole('button', { name: 'Delete Fennel & Rye Bakery' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
});

test('the overview leads everywhere', async ({ page }) => {
  const { ws } = await withSample(page);
  await checked(page, ws);
  const home = () => page.goto(`/app/w/${ws}`);
  await home();
  await expect(page.locator('.lead-figure .amount')).toContainText('€');
  await page.locator('.attention').getByRole('link').or(page.locator('.attention').getByRole('button')).first().click();
  await home();
  await page.locator('.mark-list .mark-row').first().click();
  await expect(page.locator('.detail')).toBeVisible();
  await home();
  await page.getByRole('link', { name: 'See all' }).click();
  await expect(page.getByRole('heading', { name: 'Marks', level: 1 })).toBeVisible();
  await home();
  await page.locator('.drift a').first().click();
  await expect(page.getByRole('heading', { name: 'What the same basket costs' })).toBeVisible();
  const chart = page.getByRole('img', { name: /Price index/ });
  await chart.focus();
  for (const key of ['Home', 'ArrowRight', 'End', 'ArrowLeft']) await page.keyboard.press(key);
  await chart.hover();
  await page.getByText('Show as table').click();
  await home();
  const side = page.locator('.side');
  await side.getByRole('link', { name: 'Obelus, overview' }).click();
  for (const [name, title] of [['Invoices', 'Invoices'], ['Suppliers', 'Suppliers'], ['Claims', 'Claims'], ['Marks', 'Marks'], ['Import invoices', 'Import invoices'], ['Settings', 'Settings']] as const) {
    await side.getByRole('link', { name: new RegExp(`^${name}`) }).click();
    await expect(page.getByRole('heading', { name: title, level: 1 })).toBeVisible();
  }
  await side.getByRole('link', { name: 'Overview', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Look at this first' })).toBeVisible();

  // The skip link is the first stop for the keyboard.
  await home();
  await expect(page.locator('.lead-figure .amount')).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#content$/);
});

test('when something cannot be loaded, the page says so and tries again', async ({ page }) => {
  const { ws } = await withCompany(page);
  await page.route(`**/api/w/${ws}/claims`, (route) => route.abort());
  await page.goto(`/app/w/${ws}/claims`);
  await expect(page.getByRole('heading', { name: 'No connection' })).toBeVisible({ timeout: 15_000 });
  await page.unroute(`**/api/w/${ws}/claims`);
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('heading', { name: 'No claims yet' })).toBeVisible();
  await page.goto(`/app/w/${ws}/invoices/inv_doesnotexist`);
  await expect(page.getByRole('heading', { name: 'Nothing here' })).toBeVisible();
  await page.goto(`/app/w/${ws}/no/such/page`);
  await expect(page.getByRole('heading', { name: 'This page does not exist' })).toBeVisible();
  await page.getByRole('link', { name: 'Go to the overview' }).click();
  await page.goto('/app/w/ws_ofsomeoneelse');
  await expect(page.getByText('This company was not found.')).toBeVisible();
  await page.getByRole('link', { name: 'Go to Bakery One' }).click();
  await expect(page.getByRole('heading', { name: 'No invoices yet' })).toBeVisible();
});
