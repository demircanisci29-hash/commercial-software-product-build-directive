import type { Page } from '@playwright/test';
import axe, { type AxeResults } from 'axe-core';
import { call, checked, expect, test, withSample } from './support/test.ts';

/** Checks a page against the rules of WCAG 2.2, levels A and AA, that a program can judge. */
async function audit(page: Page, name: string): Promise<void> {
  // Colours are only right once nothing moves any more.
  await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity && !('ScrollTimeline' in window && a.timeline instanceof ScrollTimeline)).map((a) => a.finished.catch(() => {}))));
  await page.evaluate(axe.source);
  const { violations } = await page.evaluate<AxeResults>("axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] })");
  expect.soft(violations.map((v) => `${v.id}: ${v.help}\n${v.nodes.slice(0, 4).map((n) => `    ${n.target.join(' ')} ${n.failureSummary?.split('\n')[1]?.trim() ?? ''}`).join('\n')}`), name).toEqual([]);
}

test('the website has no barriers', async ({ page }) => {
  await page.goto('/');
  // The examples appear when someone gets near them, so go there one after the other.
  await page.locator('#creep-demo').scrollIntoViewIfNeeded();
  await expect(page.locator('.creep svg').first()).toBeVisible();
  await page.locator('#letter-demo').scrollIntoViewIfNeeded();
  await expect(page.locator('.letter-demo .letter')).toBeVisible();
  await page.locator('.questions summary').first().click();
  await audit(page, 'landing page');
  for (const path of ['/privacy', '/terms', '/imprint', '/nowhere']) {
    await page.goto(path);
    await audit(page, path);
  }
  for (const path of ['login', 'signup', 'forgot', 'reset?token=x', 'verify?token=01234567890123456789']) {
    await page.goto(`/app/${path}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await audit(page, path);
  }
  await page.goto('/app/signup');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.locator('.problem').first()).toBeVisible();
  await audit(page, 'form with mistakes');
});

test('the app has no barriers', async ({ page }) => {
  const { ws } = await withSample(page);
  await checked(page, ws);
  const visit = async (path: string, wait: string) => {
    await page.goto(`/app/w/${ws}${path}`);
    await expect(page.locator(wait).first()).toBeVisible();
    await audit(page, path || 'overview');
  };
  await visit('', '.lead-figure .amount');
  await visit('/marks', '.detail');
  await page.locator('.mark-row', { hasText: 'above the agreed price' }).first().click();
  await page.getByRole('button', { name: /Let (it|them) stand/ }).click();
  await audit(page, 'dialog');
  await visit('/invoices', 'tbody tr');
  await page.locator('tbody tr', { has: page.locator('.sign') }).first().click();
  await expect(page.locator('.paper')).toBeVisible();
  await page.getByRole('button', { name: 'More actions' }).click();
  await audit(page, 'invoice with menu');
  await visit('/claims', 'tbody tr, .empty');
  await visit('/suppliers', 'tbody tr');
  await page.locator('tbody tr').first().click();
  await expect(page.getByRole('heading', { name: 'What the same basket costs' })).toBeVisible();
  await audit(page, 'supplier');
  await page.getByRole('link', { name: 'Agreement' }).click();
  await audit(page, 'agreement');
});

test('translated pages have no barriers', async ({ page }) => {
  await page.goto('/de/');
  await page.locator('.languages summary').click();
  await expect(page.locator('.languages').getByRole('link', { name: 'Türkçe' })).toBeVisible();
  await audit(page, 'landing page in German');
  await page.goto('/app/signup');
  await page.locator('select').selectOption('de');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Legen Sie Ihr Konto an');
  await audit(page, 'sign-up in German');

  const { ws } = await withSample(page);
  await checked(page, ws);
  await call(page, 'patch', '/auth/profile', { language: 'de' });
  const pages: [string, string][] = [[`/w/${ws}`, '.lead-figure .amount'], [`/w/${ws}/marks`, '.detail'], [`/w/${ws}/settings/plan`, '.plans'], ['/account', '.setting']];
  for (const [path, wait] of pages) {
    await page.goto(`/app${path}`);
    await expect(page.locator(wait).first()).toBeVisible();
    await audit(page, `${path} in German`);
  }
});

test('settings and claims have no barriers', async ({ page }) => {
  const { ws } = await withSample(page);
  await checked(page, ws);
  for (const part of ['company', 'checks', 'team', 'plan', 'keys', 'activity', 'data']) {
    await page.goto(`/app/w/${ws}/settings/${part}`);
    await expect(page.locator('.setting').first()).toBeVisible();
    await audit(page, part);
  }
  await page.goto(`/app/w/${ws}/import`);
  await expect(page.getByRole('heading', { name: 'Drop your invoices here' })).toBeVisible();
  await audit(page, 'import');
  await page.goto('/app/account');
  await expect(page.getByRole('heading', { name: 'Your account', exact: true })).toBeVisible();
  await audit(page, 'account');
  await page.goto(`/app/w/${ws}/marks?show=claim`);
  await page.getByRole('button', { name: /Add (all \d+ )?to (a )?claim/ }).click();
  await page.locator('.toast').getByRole('button', { name: 'Open claim' }).click();
  await expect(page.locator('.letter')).toBeVisible();
  await audit(page, 'claim');
});
