import { expect, invoice, openPage, test } from './support/test.ts';

test('the landing page checks real invoices in the browser', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Every supplier invoice, checked line by line.');
  const demo = page.locator('.demo');
  await expect(demo.getByRole('heading', { name: '€0.052 per kg above the agreed price' })).toBeVisible();
  await expect(demo.locator('.facts')).toContainText('€52.00');

  // Another mark on the same invoice, then the other two examples.
  await demo.getByRole('button', { name: /27 |\d+ \w{3} \d{4}/ }).first().click();
  await expect(demo.locator('.demo-note h2')).toContainText(/days? to pay|due/i);
  await demo.getByRole('button', { name: 'Milk and cream' }).click();
  await expect(demo.locator('.demo-note h2')).toContainText('Pack went from');
  await demo.getByRole('button', { name: 'Boxes' }).click();
  await expect(demo.locator('.demo-note h2')).toContainText('Looks like invoice');
  await demo.getByRole('button', { name: 'Flour' }).click();
});

test('own invoices are checked without leaving the browser', async ({ page }) => {
  await page.goto('/');
  const sent: string[] = [];
  page.on('request', (request) => request.method() !== 'GET' && sent.push(request.url()));
  const input = page.getByLabel('Check one of yours');
  await input.setInputFiles([invoice('A-1', '2026-01-05'), invoice('A-2', '2026-02-05', { price: '12.50' })]);
  await expect(page.locator('.demo-caption').first()).toHaveText(/2 invoices read, 1 mark found\. Your files stayed on this computer\./);
  await expect(page.locator('.demo-note h2')).toContainText('Price up 25%');
  await page.getByLabel('Your invoices').selectOption({ label: 'Olio Verde, A-1' });
  await expect(page.locator('.demo-note h2')).toHaveText('This invoice adds up');
  await page.getByRole('button', { name: 'Boxes' }).click();
  await page.getByRole('button', { name: 'Yours', exact: true }).click();
  await expect(page.locator('.demo .paper')).toContainText('Olio Verde');

  // Dropping works like choosing, and an ordinary PDF gets an explanation.
  const file = await page.evaluateHandle(() => {
    const data = new DataTransfer();
    data.items.add(new File(['%PDF-1.7 just a picture'], 'scan.pdf', { type: 'application/pdf' }));
    return data;
  });
  await page.locator('.demo').dispatchEvent('drop', { dataTransfer: file });
  await expect(page.locator('.demo-problem')).toContainText('scan.pdf');
  expect(sent).toEqual([]);
});

test('the letter follows the chosen language', async ({ page }) => {
  await page.goto('/');
  // Examples further down appear when someone gets near them.
  await expect(page.locator('.letter-demo')).toHaveCount(0);
  await page.locator('#letter-demo').scrollIntoViewIfNeeded();
  const letter = page.locator('.letter-demo');
  await expect(letter.locator('.letter')).toContainText('Bitte um Gutschrift');
  for (const [name, words] of [['English', 'Request for a credit note'], ['Français', 'avoir'], ['Nederlands', 'creditnota'], ['Italiano', 'nota di credito'], ['Español', 'abono'], ['Polski', 'korekt'], ['Türkçe', 'düzeltme'], ['Deutsch', 'Gutschrift']] as const) {
    await letter.getByRole('button', { name }).click();
    await expect(letter.locator('.letter'), name).toContainText(new RegExp(words, 'i'));
  }
});

test('prices, questions and links work', async ({ page }) => {
  await page.goto('/');
  const plans = page.locator('#pricing');
  await expect(plans.getByText('€790')).toBeVisible();
  await plans.getByRole('button', { name: 'Monthly' }).click();
  await expect(plans.getByText('€79', { exact: false }).first()).toBeVisible();
  await expect(plans.getByText('€790')).toBeHidden();
  await plans.getByRole('button', { name: /Yearly/ }).click();
  await expect(plans.getByText('€790')).toBeVisible();

  for (const question of await page.locator('.questions summary').all()) {
    await question.click();
    await expect(question.locator('xpath=following-sibling::p')).toBeVisible();
  }
  await page.locator('#creep-demo').scrollIntoViewIfNeeded();
  await page.locator('.creep summary').click();
  await expect(page.locator('.creep table')).toBeVisible();
  const chart = page.locator('.creep svg').first();
  await chart.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('.creep')).toContainText('€10.42');

  const menu = page.getByRole('navigation', { name: 'Main' });
  for (const [name, id] of [['How it works', 'how'], ['What it checks', 'checks'], ['Pricing', 'pricing'], ['Questions', 'questions']] as const) {
    await menu.getByRole('link', { name }).click();
    await expect(page).toHaveURL(new RegExp(`#${id}$`));
    await expect(page.locator(`#${id}`)).toBeInViewport();
  }
  await page.locator('.hero').getByRole('link', { name: 'How it works' }).click();
  await expect(page.locator('#how')).toBeInViewport();
  await page.keyboard.press('Home');

  // Every date names an official source.
  const sources = page.locator('.dates a');
  await expect(sources).toHaveCount(6);
  for (const source of await sources.all()) await expect(source).toHaveAttribute('href', /^https:\/\/[\w.]*(bundesfinanzministerium\.de|belgium\.be|gouv\.fr|europa\.eu)\//);

  // Every way in leads to the sign-up page.
  for (let i = 0; i < 7; i++) {
    await page.goto('/');
    await page.getByRole('link', { name: /Start free|Check 300 invoices free/ }).nth(i).click();
    await expect(page.getByRole('heading', { name: 'Create your account' })).toBeVisible();
  }
  for (let i = 0; i < 2; i++) {
    await page.goto('/');
    await page.getByRole('link', { name: 'Sign in' }).nth(i).click();
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  }
});

test('legal pages name the operator, and unknown pages say so', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('contentinfo').getByRole('link', { name: 'Privacy' }).click();
  await expect(page.getByRole('heading', { name: 'Privacy', level: 1 })).toBeVisible();
  await expect(page.locator('.operator')).toContainText('Example Operator Ltd');
  await expect(page.getByRole('link', { name: 'help@obelus.example' })).toHaveAttribute('href', 'mailto:help@obelus.example');
  await page.getByRole('contentinfo').getByRole('link', { name: 'Terms' }).click();
  await expect(page.getByRole('heading', { name: 'Terms', level: 1 })).toBeVisible();
  await expect(page.locator('.operator')).toContainText('1 Example Street');
  await page.getByRole('contentinfo').getByRole('link', { name: 'Legal notice' }).click();
  await expect(page.getByRole('heading', { name: 'Legal notice', level: 1 })).toBeVisible();
  await expect(page.locator('.operator')).toContainText('1000 Example City');
  await page.getByRole('navigation').getByRole('link', { name: 'Pricing' }).click();
  await expect(page).toHaveURL(/\/#pricing$/);

  await page.goto('/');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#content$/);

  const missing = await page.goto('/no/such/page');
  expect(missing?.status()).toBe(404);
  await page.getByRole('link', { name: 'Go to the home page' }).click();
  await expect(page).toHaveURL(/\/$/);
  await page.locator('.site-head .logo').click();
});

test('without JavaScript, everything can still be read', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await openPage(context);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Fourteen questions for every invoice' })).toBeVisible();
  await expect(page.locator('#pricing')).toContainText('€290');
  await expect(page.locator('.questions details').first()).toContainText('What do I need to start?');
  await context.close();
});

test('the page announces itself to search engines and chats', async ({ page, request }) => {
  await page.goto('/');
  await expect(page).toHaveTitle('Obelus: checks every line of your supplier invoices');
  const image = await page.locator('meta[property="og:image"]').getAttribute('content');
  expect((await request.get(image ?? '')).headers()['content-type']).toBe('image/png');
  expect(await (await request.get('/robots.txt')).text()).toContain('Disallow: /app');
  const manifest = (await (await request.get('/site.webmanifest')).json()) as { icons: { src: string }[] };
  for (const { src } of manifest.icons) expect((await request.get(src)).status()).toBe(200);
  for (const icon of ['/favicon.svg', '/apple-touch-icon.png']) expect((await request.get(icon)).status()).toBe(200);
  // The folder watcher is a script that Node.js can read.
  const watcher = await (await request.get('/api/courier')).text();
  expect(watcher.startsWith('#!/usr/bin/env node')).toBe(true);
});
