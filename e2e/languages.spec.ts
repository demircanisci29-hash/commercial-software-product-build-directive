import type { Page } from '@playwright/test';
import { strToU8, zipSync } from 'fflate';
import type { Dictionary, Language } from '@obelus/i18n';
import { de } from '@obelus/i18n/de';
import { fr } from '@obelus/i18n/fr';
import { nl } from '@obelus/i18n/nl';
import { tr } from '@obelus/i18n/tr';
import { writeEFatura, type Company, type DraftInvoice } from '@obelus/samples';
import { APP, PASSWORD, call, checked, expect, mailTo, newAddress, openPage, signUp, test, withSample } from './support/test.ts';

const DICTIONARIES: Record<Exclude<Language, 'en'>, Dictionary> = { de, fr, nl, tr };
const LANGUAGES = Object.keys(DICTIONARIES) as Exclude<Language, 'en'>[];

/** Finds English that was left on a page, and traces of texts that were put together wrongly. */
function finder(dictionary: Dictionary): (text: string) => boolean {
  const shown = new Set(Object.values(dictionary).flatMap((text) => text.split('||')));
  const plain = new Set<string>();
  const patterns: RegExp[] = [];
  const pattern = (text: string) => new RegExp(`^${text.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{\d+(?::\w+)?\}/g, '(.+)')}$`);
  const allowed = [...shown].filter((text) => text.includes('{')).map(pattern);
  for (const [key, translation] of Object.entries(dictionary)) {
    const english = key.replace(/##.*$/, '');
    if (key.startsWith('#') || translation === english || shown.has(english)) continue;
    if (!english.includes('{')) plain.add(english);
    // "{0} of {1}" would fit almost anything. Three words are enough to be sure.
    else if ((english.replace(/\{\d+\}/g, ' ').match(/\p{L}{2,}/gu) ?? []).length >= 3) patterns.push(pattern(english));
  }
  return (text) => /\{\d|\|\||##|undefined|NaN|\[object/.test(text) || plain.has(text) || (patterns.some((p) => p.test(text)) && !allowed.some((p) => p.test(text)));
}

/** Everything a person can read or hear on the page: texts, labels, hints and placeholders. */
const textsOn = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const found = new Set<string>();
    const add = (text: string | null | undefined) => text?.trim() && found.add(text.trim().replace(/\s+/g, ' '));
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    // Blocks are read as a whole, so that sentences with links in them are seen as sentences.
    const blocks = new Set<Element>();
    while (walker.nextNode()) {
      const parent = walker.currentNode.parentElement;
      if (!parent || parent.closest('script, style, [inert], .letter, .paper .item-name')) continue;
      add(walker.currentNode.textContent);
      const block = parent.closest('p, li, h1, h2, h3, dt, dd, td, th, button, a, label, summary, small');
      if (block) blocks.add(block);
    }
    for (const block of blocks) add(block.textContent);
    for (const element of document.querySelectorAll('[aria-label], [title], [placeholder], [alt], [data-label]')) for (const name of ['aria-label', 'title', 'placeholder', 'alt', 'data-label']) add(element.getAttribute(name));
    add(document.title);
    return [...found];
  });

/** What sticks out of the page on the right, with the number of pixels. Long words do that easily. */
const tooWide = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    if (document.documentElement.scrollWidth <= width) return [];
    const over = (element: Element) => Math.round(element.getBoundingClientRect().right - width);
    const scrolls = (element: Element | null): boolean => element !== null && element !== document.body && (getComputedStyle(element).overflowX !== 'visible' || scrolls(element.parentElement));
    const guilty = [...document.querySelectorAll('body *')].filter((e) => over(e) > 0 && ![...e.children].some((child) => over(child) > 0) && !scrolls(e.parentElement));
    return guilty.slice(0, 5).map((e) => `${over(e)} pixels: ${e.tagName.toLowerCase()}.${String(e.getAttribute('class') ?? '')} “${e.textContent.trim().slice(0, 60)}”`);
  });
const COMPUTER = { width: 1366, height: 768 };
const PHONE = { width: 360, height: 780 };

interface Sample {
  ws: string;
  /** One mark for every kind of finding. */
  marks: { id: string; invoice: { id: string }; supplier: { id: string } }[];
  draft: string;
  sent: string;
}

/** Pages with something that is there once they are ready. Split up so that each part takes only some seconds. */
const PARTS: Record<string, (sample: Sample) => [path: string, ready: string][]> = {
  'overview and marks': ({ ws, marks }) => [[`/app/w/${ws}`, '.lead-figure .amount'], ...marks.map(({ id }): [string, string] => [`/app/w/${ws}/marks?mark=${id}`, '.detail h2']), [`/app/w/${ws}/marks?show=stands`, 'main h1']],
  'claims and invoices': ({ ws, marks, draft, sent }) => [
    [`/app/w/${ws}/claims`, 'tbody tr'],
    [`/app/w/${ws}/claims/${draft}`, '.letter'],
    [`/app/w/${ws}/claims/${sent}`, '.letter'],
    [`/app/w/${ws}/invoices`, 'tbody tr'],
    [`/app/w/${ws}/invoices/${marks[0]?.invoice.id}`, '.paper'],
    [`/app/w/${ws}/import`, '.drop'],
  ],
  suppliers: ({ ws, marks }) => [[`/app/w/${ws}/suppliers`, 'tbody tr'], ...['', '/agreement', '/invoices', '/claims'].map((tab): [string, string] => [`/app/w/${ws}/suppliers/${marks[0]?.supplier.id}${tab}`, '.tabs'])],
  settings: ({ ws }) => ['company', 'checks', 'team', 'plan', 'keys', 'activity', 'data'].map((part) => [`/app/w/${ws}/settings/${part}`, '.setting']),
  account: ({ ws }) => [
    [`/app/w/${ws}/nowhere`, '.empty'],
    ['/app/account', '.setting'],
    ['/app/welcome', '.choices'],
    ['/app/welcome/company', 'form'],
  ],
};

for (const language of LANGUAGES) {
  for (const [part, pages] of Object.entries(PARTS)) {
    test(`everything is in ${language}: ${part}`, async ({ page, browserName }) => {
      test.skip(browserName !== 'chromium', 'The texts are the same in every browser.');
      const { ws } = await withSample(page);
      await checked(page, ws);
      await call(page, 'patch', '/auth/profile', { language });
      const { rows } = await call<{ rows: (Sample['marks'][number] & { rule: string; impactE4: number })[] }>(page, 'get', `/w/${ws}/marks?limit=200`);
      const money = rows.filter((m) => m.impactE4 > 0);
      const claim = async (mark: { id: string } | undefined) => (await call<{ claimIds: string[] }>(page, 'post', `/w/${ws}/claims`, { ids: [mark?.id] })).claimIds[0] ?? '';
      const [draft, sent] = [await claim(money[0]), await claim(money.at(-1))];
      await call(page, 'post', `/w/${ws}/claims/${sent}/status`, { to: 'sent' });
      await call(page, 'post', `/w/${ws}/keys`, { name: 'PC' });
      const marks = [...new Map(rows.filter((m) => m !== money[0] && m !== money.at(-1)).map((m) => [m.rule, m])).values()];

      const leftover = finder(DICTIONARIES[language]);
      const problems = new Set<string>();
      const read = async (place: string) => {
        for (const text of await textsOn(page)) if (leftover(text)) problems.add(`${place}: ${text}`);
      };
      const measure = async (place: string) => {
        await page.setViewportSize(PHONE);
        for (const what of await tooWide(page)) problems.add(`${place} is too wide for a phone by ${what}`);
        await page.setViewportSize(COMPUTER);
        for (const what of await tooWide(page)) problems.add(`${place} is too wide for a computer by ${what}`);
      };

      // From here on nothing changes any more, so every button can be pressed.
      await page.route('**/api/**', (route) => (route.request().method() === 'GET' ? route.continue() : route.fulfill({ status: 409, json: { error: { code: 'no', message: '…' } } })));
      await page.setViewportSize(COMPUTER);
      const pressed = new Set<string>();
      for (const [path, ready] of pages({ ws, marks, draft, sent })) {
        const open = async () => {
          await page.goto(path);
          await expect(page.locator(ready).first()).toBeVisible();
          await expect(page.locator('.skeleton')).toHaveCount(0);
        };
        await open();
        expect(await page.evaluate(() => document.documentElement.lang)).toBe(language);
        await read(path);
        await measure(path);

        // Marks in the list have a page of their own here.
        const buttons = page.locator('main button:visible:not([disabled]):not(.mark-row), .side button:visible');
        const inMenu = page.locator('[role=menu] button:visible');
        const namesNow = () => buttons.evaluateAll((all) => all.map((b) => (b.getAttribute('aria-label') ?? b.textContent ?? '').trim()));
        const names = await namesNow();
        for (const [i, name] of names.entries()) {
          // The same button on another page shows the same things.
          const known = name.replace(/[\d.,\s€%]+/g, '0');
          if (pressed.has(known)) continue;
          pressed.add(known);
          await buttons.nth(i).click();
          await page.waitForTimeout(100);
          await read(`${path}, after “${name}”`);
          const items = await inMenu.count();
          for (let item = 0; item < items; item++) {
            if (item > 0) await buttons.nth(i).click();
            await inMenu.nth(item).click();
            await page.waitForTimeout(100);
            await read(`${path}, item ${item + 1} of “${name}”`);
            await open();
          }
          if (await page.getByRole('dialog').count()) {
            await measure(`“${name}”`);
            await page.keyboard.press('Escape');
            await expect(page.getByRole('dialog')).toHaveCount(0);
          }
          if (items === 0 && (!page.url().endsWith(path) || (await namesNow()).join() !== names.join())) await open();
        }
      }
      expect([...problems]).toEqual([]);
    });
  }
}

test('someone picks a language before they sign up, and keeps it', async ({ page }) => {
  await page.goto('/app/signup');
  await expect(page.getByRole('heading', { name: 'Create your account' })).toBeVisible();
  await page.getByLabel('Language').selectOption('tr');
  await expect(page.getByRole('heading', { name: 'Hesabınızı oluşturun' })).toBeVisible();
  expect(new URL(page.url()).search).toBe('');
  await page.getByRole('button', { name: 'Hesap oluştur' }).click();
  await expect(page.getByText('E-posta adresinizi girin.')).toBeVisible();
  const email = newAddress('ayse');
  await page.getByLabel('Adınız').fill('Ayşe Yılmaz');
  await page.getByLabel('E-posta adresi').fill(email);
  await page.getByLabel('Parola', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Hesap oluştur' }).click();
  await expect(page.getByRole('heading', { name: 'Hoş geldiniz, Ayşe' })).toBeVisible();
  expect((await mailTo(email, /Obelus hesabı açmadıysanız/)).link).toContain('/app/verify?token=');

  // The account page changes it for the app and for later emails.
  await page.goto('/app/account');
  await page.getByLabel('Dil').selectOption('de');
  await expect(page.getByRole('heading', { name: 'Ihr Konto' })).toBeVisible();
  await page.getByLabel('Sprache').selectOption('en');
  await expect(page.getByRole('heading', { name: 'Your account', exact: true })).toBeVisible();
  expect((await call<{ user: { language: string } }>(page, 'get', '/auth/me')).user.language).toBe('en');
});

test('the account brings its language to another browser, unless someone chooses a new one', async ({ page, stranger }) => {
  const email = await signUp(page);
  await call(page, 'patch', '/auth/profile', { language: 'fr' });
  const signIn = async (label: string, password: string, button: string) => {
    await stranger.getByLabel(label).fill(email);
    await stranger.getByLabel(password, { exact: true }).fill(PASSWORD);
    await stranger.getByRole('button', { name: button }).click();
  };
  await stranger.goto('/app/login');
  await signIn('Email address', 'Password', 'Sign in');
  await expect(stranger.getByRole('heading', { name: 'Bienvenue, Mia' })).toBeVisible();
  await stranger.getByRole('button', { name: 'Se déconnecter' }).click();

  await stranger.getByLabel('Langue').selectOption('nl');
  await expect(stranger.getByRole('heading', { name: 'Inloggen' })).toBeVisible();
  await signIn('E-mailadres', 'Wachtwoord', 'Inloggen');
  await expect(stranger.getByRole('heading', { name: 'Welkom, Mia' })).toBeVisible();
  await expect.poll(async () => (await call<{ user: { language: string } }>(page, 'get', '/auth/me')).user.language).toBe('nl');
});

test('amounts are typed the way of the language', async ({ page }) => {
  const { ws } = await withSample(page);
  await checked(page, ws);
  await call(page, 'patch', '/auth/profile', { language: 'de' });
  await page.goto(`/app/w/${ws}/settings/checks`);
  const smallest = page.getByLabel('Alles ignorieren unter');
  await expect(smallest).toHaveValue(/^\d+(,\d+)?$/);
  await smallest.fill('1.250,5');
  await page.getByRole('button', { name: 'Speichern und neu prüfen' }).click();
  await expect(page.locator('.toast').filter({ hasText: 'Gespeichert.' })).toBeVisible();
  expect((await call<{ settings: { minImpact: string } }>(page, 'get', `/w/${ws}`)).settings.minImpact).toBe('1250.5');
  await page.reload();
  await expect(smallest).toHaveValue('1250,5');
  await smallest.fill('viel');
  await page.getByRole('button', { name: 'Speichern und neu prüfen' }).click();
  await expect(page.getByText('Der Betrag muss eine Zahl wie 2,5 sein.')).toBeVisible();
});

test.describe('in Turkey', () => {
  test.use({ locale: 'tr-TR' });

  test('a company checks its e-Fatura files, and its own return invoice settles the claim', async ({ page }) => {
    const text = (english: string) => DICTIONARIES.tr[english] ?? english;
    const company = (vatId: string, name: string): Company => ({ name, vatId, legalId: '', street: 'Örnek Sokak 5', zip: '34000', city: 'İstanbul', country: 'TR', email: 'muhasebe@example.com' });
    const us = company('1000200030', 'Fırın Ltd. Şti.');
    const dairy = company('4000500060', 'Örnek Süt A.Ş.');
    const eFatura = (number: string, date: string, price: string, more: Partial<DraftInvoice> = {}, quantity = '1000') =>
      ({ number, date, due: '2026-12-31', account: 'TR330006100519786457841326', lines: [{ code: 'SUT-1', name: 'Süt 1 l', quantity, unit: 'C62', price, vat: '1' }], ...more }) satisfies DraftInvoice;

    await page.goto('/app/signup');
    await page.getByLabel(text('Your name')).fill('Ayşe Yılmaz');
    await page.getByLabel(text('Email address')).fill(newAddress('ayse'));
    await page.getByLabel(text('Password'), { exact: true }).fill(PASSWORD);
    await page.getByRole('button', { name: text('Create account') }).click();
    await page.getByRole('button', { name: text('Check my own invoices') }).click();
    await expect(page.getByLabel(text('Country'))).toHaveValue('TR');
    await expect(page.getByLabel(text('Currency'))).toHaveValue('TRY');
    await page.getByLabel(text('Company name')).fill(us.name);
    await page.getByLabel(text('VAT number')).fill('TR 100 020 0030');
    await page.getByRole('button', { name: text('Continue') }).click();

    // Export programs put a picture next to each file with data.
    const picture = strToU8('%PDF-1.7 a picture');
    const zip = zipSync({
      'SUT2026000000001.pdf': picture,
      'SUT2026000000001.xml': strToU8(writeEFatura(eFatura('SUT2026000000001', '2026-01-10', '30'), dairy, us)),
      'SUT2026000000002.pdf': picture,
      'SUT2026000000002.xml': strToU8(writeEFatura(eFatura('SUT2026000000002', '2026-02-10', '33.5'), dairy, us)),
    });
    const drop = page.getByLabel(text('Drop your invoices here'));
    await drop.setInputFiles({ name: 'ocak-subat.zip', mimeType: 'application/zip', buffer: Buffer.from(zip) });
    await expect(page.getByRole('heading', { name: '2 fatura okundu ve kontrol edildi' })).toBeVisible();
    await expect(page.getByText('2 PDF dosyası atlandı, çünkü veriler aynı adlı XML dosyasında.')).toBeVisible();
    // Turkish company names end with a full stop, which must not meet the one of a sentence.
    await page.locator('summary', { hasText: '2 fatura eklendi' }).click();
    await page.getByRole('link', { name: 'Örnek Süt A.Ş., SUT2026000000002' }).click();
    await expect(page.locator('.page-head')).toContainText(/Tedarikçi: Örnek Süt A\.Ş\., (az önce|\d+ \S+ önce) yüklendi, dosya: SUT2026000000002\.xml/);
    await expect(page.locator('.paper')).toContainText('₺33.500,00');
    await page.goto(`/app/w/${page.url().split('/w/')[1]?.split('/')[0]}/marks`);
    await expect(page.locator('.detail')).toContainText('₺3.500,00');
    await page.locator('.detail').getByRole('button', { name: text('Ask the supplier in a claim') }).click();
    await page.locator('.toast').getByRole('button', { name: text('Open claim') }).click();
    await expect(page.locator('.letter')).toContainText('Sayın Örnek Süt A.Ş. yetkilileri,');
    await page.getByRole('button', { name: text('I have sent it') }).click();
    await expect(page.locator('.toast').first()).toBeVisible();
    const claim = page.url();

    // The refund is an invoice that the company writes to its supplier.
    await page.goto(`${claim.split('/claims/')[0]}/import`);
    const refund = writeEFatura(eFatura('FRN2026000000001', '2026-03-01', '3.5', { kind: 'credit_note', corrects: { number: 'SUT2026000000002', date: '2026-02-10' } }), us, dairy);
    await drop.setInputFiles({ name: 'iade.xml', mimeType: 'application/xml', buffer: Buffer.from(refund) });
    await expect(page.getByRole('heading', { name: '1 fatura okundu ve kontrol edildi' })).toBeVisible();
    await page.goto(claim);
    await page.getByRole('button', { name: text('Count it towards this claim') }).click();
    await expect(page.getByText(text('Settled')).first()).toBeVisible();
  });
});

test('the website greets visitors in their language', async ({ browser, page }) => {
  const own: Record<string, string> = { de: 'Jede Lieferanten\u00adrechnung, Zeile für Zeile geprüft.', fr: 'Chaque facture fournisseur, vérifiée ligne par ligne.', nl: 'Elke leveranciers\u00adfactuur, regel voor regel gecontroleerd.', tr: 'Her tedarikçi faturası, satır satır kontrol edilir.' };
  for (const language of LANGUAGES) {
    const visitor = await browser.newContext({ baseURL: APP, locale: language });
    const arrival = await openPage(visitor);
    await arrival.goto('/?utm_source=fair');
    expect(arrival.url()).toBe(`${APP}/${language}/?utm_source=fair`);
    await visitor.close();
    await page.goto(`/${language}/`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(own[language] as string);
    await expect(page.locator('#paper-demo .paper')).toBeVisible();
    await page.locator('#creep-demo').scrollIntoViewIfNeeded();
    await expect(page.locator('.creep svg').first()).toBeVisible();
    await page.locator('#letter-demo').scrollIntoViewIfNeeded();
    await expect(page.locator('.letter-demo .letter')).toBeVisible();
    const leftover = finder(DICTIONARIES[language]);
    expect((await textsOn(page)).filter(leftover), language).toEqual([]);
    for (const width of [1366, 1000, 390, 330]) {
      await page.setViewportSize({ width, height: 800 });
      expect.soft(await tooWide(page), `/${language}/ at ${width} pixels`).toEqual([]);
    }
    await page.setViewportSize(COMPUTER);
  }

  // The menu leads to the other languages, and signing up goes on in the same one.
  await page.locator('.languages summary').click();
  await page.locator('.languages').getByRole('link', { name: 'Deutsch' }).click();
  await expect(page).toHaveURL(/\/de\/$/);
  await page.locator('.hero').getByRole('link', { name: '300 Rechnungen gratis prüfen' }).click();
  await expect(page.getByRole('heading', { name: 'Legen Sie Ihr Konto an' })).toBeVisible();
  await page.goto('/de/');
  await page.locator('.site-foot').getByRole('link', { name: 'English' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Every supplier invoice, checked line by line.');
});
