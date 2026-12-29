import type { Page } from '@playwright/test';
import jsQR from 'jsqr';
import { PNG } from 'pngjs';
import { totpCode, totpStep } from '../apps/server/src/lib/crypto.ts';
import { APP, PASSWORD, expect, mailTo, newAddress, signUp, test, withCompany } from './support/test.ts';

async function signIn(page: Page, email: string, password = PASSWORD): Promise<void> {
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

test('signing up explains mistakes, then leads to a first company', async ({ page }) => {
  const email = newAddress('mia');
  await page.goto('/app');
  await expect(page).toHaveURL(/\/app\/login$/);
  await page.getByRole('link', { name: 'Obelus, home page' }).click();
  await expect(page).toHaveURL(`${APP}/`);
  await page.goBack();
  await page.getByRole('link', { name: 'Create an account' }).click();
  await page.getByRole('link', { name: 'Sign in' }).click();
  await page.getByRole('button', { name: 'Show password' }).click();
  await page.getByRole('link', { name: 'Create an account' }).click();
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByText('Enter your name', { exact: false }).or(page.locator('.problem').first())).toBeVisible();
  await expect(page.getByLabel('Your name')).toHaveAttribute('aria-invalid', 'true');

  await page.getByLabel('Your name').fill('Mia Lang');
  await page.getByLabel('Email address').fill(email);
  const password = page.getByLabel('Password', { exact: true });
  await password.fill('short');
  await expect(page.getByLabel('Password strength 1 of 4')).toBeVisible();
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(password).toHaveAttribute('aria-invalid', 'true');
  await password.fill('correct horse battery staple 9');
  await expect(page.getByLabel('Password strength 4 of 4')).toBeVisible();
  await page.getByRole('button', { name: 'Show password' }).click();
  await expect(password).toHaveAttribute('type', 'text');
  await page.getByRole('button', { name: 'Hide password' }).click();
  await expect(password).toHaveAttribute('type', 'password');
  await page.getByRole('link', { name: 'terms' }).click();
  await expect(page.getByRole('heading', { name: 'Terms', level: 1 })).toBeVisible();
  await page.goBack();
  await page.getByRole('link', { name: 'privacy policy' }).click();
  await expect(page.getByRole('heading', { name: 'Privacy', level: 1 })).toBeVisible();
  await page.goBack();
  await page.getByLabel('Your name').fill('Mia Lang');
  await page.getByLabel('Email address').fill(email);
  await password.fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();

  await expect(page.getByRole('heading', { name: 'Welcome, Mia' })).toBeVisible();
  await page.getByRole('button', { name: /Check my own invoices/ }).click();
  await page.getByRole('link', { name: 'Go back' }).click();
  await page.getByRole('button', { name: /Check my own invoices/ }).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.locator('.problem').first()).toBeVisible();
  await page.getByLabel('Name').fill('Bakery One');
  await page.getByLabel('Country').selectOption('PL');
  await expect(page.getByLabel('Currency')).toHaveValue('PLN');
  await page.getByLabel('Country').selectOption('BE');
  await page.getByLabel('Currency').selectOption('EUR');
  await page.getByLabel('VAT number').fill('BE 0100.200.301');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: 'Drop your invoices here' })).toBeVisible();

  // The address still has to be confirmed.
  await expect(page.getByText('Confirm your email address')).toBeVisible();
  await page.getByRole('button', { name: 'Send again' }).click();
  await expect(page.getByText(`A new link is on its way to ${email}.`)).toBeVisible();
  const { link } = await mailTo(email, /Confirm your email address/);
  await page.goto(link);
  await expect(page.getByRole('heading', { name: 'Address confirmed' })).toBeVisible();
  await page.getByRole('link', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: 'No invoices yet' })).toBeVisible();
  await expect(page.getByText('Confirm your email address')).toBeHidden();
  await page.goto(link);
  await expect(page.getByRole('heading', { name: 'This link no longer works' })).toBeVisible();
  await page.getByRole('link', { name: 'Go to Obelus' }).click();
  await expect(page.getByRole('heading', { name: 'No invoices yet' })).toBeVisible();
});

test('signing in: wrong password, the page asked for, and signing out', async ({ page }) => {
  const { email, ws } = await withCompany(page);
  await page.context().clearCookies();
  await page.goto(`/app/w/${ws}/suppliers`);
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await signIn(page, email, 'wrong password');
  await expect(page.getByRole('alert')).toContainText('not correct');
  await signIn(page, email);
  await expect(page).toHaveURL(`${APP}/app/w/${ws}/suppliers`);
  await expect(page.getByRole('heading', { name: 'Suppliers', exact: true })).toBeVisible();

  // The session ends while the page is open.
  await page.context().clearCookies();
  await page.getByRole('link', { name: 'Claims' }).click();
  await expect(page.getByText('You were signed out.')).toBeVisible();
  await signIn(page, email);
  await expect(page).toHaveURL(`${APP}/app/w/${ws}/claims`);

  // Signing out without a connection must not look as if it had worked.
  await page.getByRole('link', { name: 'Mia Lang' }).click();
  await page.route('**/api/auth/signout', (route) => route.abort());
  await page.getByRole('button', { name: 'Sign out' }).first().click();
  await expect(page.getByText('You are still signed in.')).toBeVisible();
  await page.unroute('**/api/auth/signout');
  await page.getByRole('button', { name: 'Sign out' }).first().click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await page.goto(`/app/w/${ws}`);
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
});

test('a forgotten password can be replaced', async ({ page }) => {
  const { email } = await withCompany(page);
  await page.context().clearCookies();
  await page.goto('/app/login');
  await page.getByRole('link', { name: 'Forgot your password?' }).click();
  await page.getByRole('link', { name: 'Back to sign in' }).click();
  await page.getByRole('link', { name: 'Forgot your password?' }).click();
  await page.getByLabel('Email address').fill('not an address');
  await page.getByRole('button', { name: 'Send the link' }).click();
  await expect(page.getByLabel('Email address')).toHaveAttribute('aria-invalid', 'true');
  await page.getByLabel('Email address').fill('nobody@example.com');
  await page.getByRole('button', { name: 'Send the link' }).click();
  await expect(page.getByRole('heading', { name: 'Look in your inbox' })).toBeVisible();
  await page.getByRole('button', { name: 'try another address' }).click();
  await page.getByLabel('Email address').fill(email);
  await page.getByRole('button', { name: 'Send the link' }).click();

  const { link } = await mailTo(email, /Choose a new password/);
  await page.goto(link);
  await page.getByLabel('New password').fill('1234567890');
  await page.getByRole('button', { name: 'Save and sign in' }).click();
  await expect(page.getByLabel('New password')).toHaveAttribute('aria-invalid', 'true');
  await page.getByRole('button', { name: 'Show password' }).click();
  await page.getByLabel('New password').fill('a brand new passphrase');
  await page.getByRole('button', { name: 'Save and sign in' }).click();
  await expect(page.getByRole('heading', { name: 'No invoices yet' })).toBeVisible();
  await mailTo(email, /Your password was changed/);
  await page.goto(link);
  await page.getByLabel('New password').fill('a brand new passphrase');
  await page.getByRole('button', { name: 'Save and sign in' }).click();
  await expect(page.getByRole('heading', { name: 'This link no longer works' })).toBeVisible();
  await page.getByRole('link', { name: 'Ask for a new link' }).click();
  await expect(page.getByRole('heading', { name: 'Forgot your password?' })).toBeVisible();
});

test('two-factor sign-in: scan the code, use it, lose the phone', async ({ page, copied }) => {
  const { email } = await withCompany(page);
  await page.goto('/app/account');
  await page.getByRole('button', { name: 'Set up' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('First, confirm your password').fill('wrong password');
  await dialog.getByRole('button', { name: 'Continue' }).click();
  await expect(dialog.getByText('Not correct.')).toBeVisible();
  await dialog.getByLabel('First, confirm your password').fill(PASSWORD);
  await dialog.getByRole('button', { name: 'Show password' }).click();
  await dialog.getByRole('button', { name: 'Continue' }).click();

  // Read the picture the way a phone does.
  const picture = PNG.sync.read(await dialog.locator('svg[role="img"], .qr').first().screenshot());
  const scanned = jsQR(new Uint8ClampedArray(picture.data), picture.width, picture.height);
  const uri = new URL(scanned?.data ?? 'missing:');
  expect(uri.protocol).toBe('otpauth:');
  expect(uri.searchParams.get('issuer')).toBe('Obelus');
  const secret = uri.searchParams.get('secret') ?? '';
  await dialog.getByText('Enter the key by hand').click();
  await expect(dialog.locator('.secret code')).toHaveText(secret.replace(/(.{4})(?=.)/g, '$1 '));
  await dialog.getByRole('button', { name: 'Copy' }).click();
  expect(await copied(page)).toBe(secret);

  await dialog.getByLabel('Code from the app').fill('000000');
  await dialog.getByRole('button', { name: 'Switch on' }).click();
  await expect(dialog.getByText('Not correct.')).toBeVisible();
  const now = () => totpStep(new Date());
  const used = now();
  await dialog.getByLabel('Code from the app').fill(totpCode(secret, used));
  await dialog.getByRole('button', { name: 'Switch on' }).click();
  await expect(dialog.getByRole('heading', { name: 'Save your recovery codes' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Copy codes' }).click();
  const codes = (await copied(page)).split('\n');
  expect(codes.length).toBeGreaterThanOrEqual(8);
  await dialog.getByRole('button', { name: 'I have saved them' }).click();
  await expect(page.getByText('Two-factor sign-in is on.')).toBeVisible();

  // Next time: password, then a code. A code that was used before does not work, and the clock may be a little off.
  await page.getByRole('button', { name: 'Sign out' }).first().click();
  await signIn(page, email);
  await expect(page.getByRole('heading', { name: 'One more step' })).toBeVisible();
  await page.getByRole('button', { name: 'go back' }).click();
  await signIn(page, email);
  await page.getByLabel('Code').fill('123');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.locator('.problem')).toBeVisible();
  await page.getByLabel('Code').fill(totpCode(secret, used + 1));
  await expect(page.getByRole('heading', { name: 'No invoices yet' })).toBeVisible();

  await page.goto('/app/account');
  await page.getByRole('button', { name: 'Sign out' }).first().click();
  await signIn(page, email);
  await page.getByRole('button', { name: 'Use a recovery code' }).click();
  await page.getByRole('button', { name: 'Use the app instead' }).click();
  await page.getByRole('button', { name: 'Use a recovery code' }).click();
  await page.getByLabel('Recovery code').fill(codes[0] ?? '');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: 'No invoices yet' })).toBeVisible();

  await page.goto('/app/account');
  await page.getByRole('button', { name: 'Switch off' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Switch off' }).click();
  await page.getByRole('dialog').getByLabel('Your password').fill(PASSWORD);
  await page.getByRole('dialog').getByRole('button', { name: 'Show password' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Switch off' }).click();
  await expect(page.getByText('Two-factor sign-in is off.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Set up' })).toBeVisible();
});

test('name, address, password and other devices', async ({ page, stranger }) => {
  const { email } = await withCompany(page);
  await stranger.goto('/app/login');
  await signIn(stranger, email);
  await expect(stranger.getByRole('heading', { name: 'No invoices yet' })).toBeVisible();

  await page.goto('/app/account');
  await page.getByLabel('Your name').fill('  ');
  await page.getByRole('button', { name: 'Save name' }).click();
  await expect(page.getByLabel('Your name')).toHaveAttribute('aria-invalid', 'true');
  await page.getByLabel('Your name').fill('Mia Berger');
  await page.getByRole('button', { name: 'Save name' }).click();
  await expect(page.getByText('Saved.')).toBeVisible();

  const devices = page.locator('.setting', { hasText: 'Where you are signed in' });
  await expect(devices.locator('.facts > div')).toHaveCount(2);
  await devices.getByRole('button', { name: 'Sign out' }).click();
  await expect(devices.locator('.facts > div')).toHaveCount(1);
  await stranger.reload();
  await expect(stranger.getByRole('heading', { name: 'Sign in' })).toBeVisible();

  const password = page.locator('.setting', { has: page.getByRole('heading', { name: 'Password' }) });
  await password.getByLabel('Current password').fill('wrong password');
  await password.getByLabel('New password').fill('a brand new passphrase');
  await password.getByRole('button', { name: 'Show password' }).first().click();
  await password.getByRole('button', { name: 'Change password' }).click();
  await expect(password.getByLabel('Current password')).toHaveAttribute('aria-invalid', 'true');
  await password.getByLabel('Current password').fill(PASSWORD);
  await password.getByRole('button', { name: 'Change password' }).click();
  await expect(page.getByText('Password changed.')).toBeVisible();

  const next = newAddress('berger');
  const address = page.locator('.setting', { has: page.getByRole('heading', { name: 'Email address' }) });
  await address.getByLabel('New email address').fill(next);
  await address.getByLabel('Your password').fill('a brand new passphrase');
  await address.getByRole('button', { name: 'Change address' }).click();
  await expect(address.getByText(`We sent a link to ${next}.`)).toBeVisible();
  await page.goto((await mailTo(next, /Confirm your new email address/)).link);
  await expect(page.getByText(`${next} now belongs to your account.`)).toBeVisible();
  await mailTo(email, /Your email address was changed/);
  await page.goto('/app/account');
  await expect(page.locator('.page-head')).toContainText(next);
  await page.getByRole('link', { name: 'Back' }).click();
  await expect(page.getByRole('link', { name: 'Mia Berger' })).toBeVisible();
});

test('leaving for good: first the company, then the account', async ({ page }) => {
  const { email, ws } = await withCompany(page);
  await page.goto('/app/account');
  await expect(page.getByRole('button', { name: 'Delete account' })).toBeHidden();
  await page.locator('.setting', { hasText: 'Delete your account' }).getByRole('link', { name: 'Bakery One' }).click();
  await expect(page).toHaveURL(`${APP}/app/w/${ws}/settings/data`);
  await page.getByRole('button', { name: 'Delete Bakery One' }).click();
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Delete for good' })).toBeDisabled();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Delete Bakery One' }).click();
  await page.getByLabel('Type the name of the company to confirm').fill('Bakery One');
  await page.getByRole('dialog').getByRole('button', { name: 'Delete for good' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome, Mia' })).toBeVisible();

  await page.goto('/app/account');
  await page.getByRole('button', { name: 'Delete account' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Delete account' }).click();
  await page.getByRole('dialog').getByLabel('Your password').fill('wrong password');
  await page.getByRole('dialog').getByRole('button', { name: 'Delete for good' }).click();
  await expect(page.getByText('Not correct.')).toBeVisible();
  await page.getByRole('dialog').getByLabel('Your password').fill(PASSWORD);
  await page.getByRole('dialog').getByRole('button', { name: 'Delete for good' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await signIn(page, email);
  await expect(page.getByRole('alert')).toContainText('not correct');
});

test('the first page offers a sample company and a way out', async ({ page }) => {
  await signUp(page, 'Noor Example');
  await page.goto('/app');
  await expect(page.getByRole('heading', { name: 'Welcome, Noor' })).toBeVisible();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await signUp(page, 'Noor Example');
  await page.goto('/app');
  await page.getByRole('button', { name: /Look around with sample invoices/ }).click();
  await expect(page.getByRole('link', { name: /Review \d+ marks/ })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('Sample invoices.')).toBeVisible();
  await page.getByRole('link', { name: 'Check my own' }).click();
  await expect(page).toHaveURL(/\/app\/welcome\/company$/);
  await page.getByRole('link', { name: 'Go back' }).click();
  await page.goto('/app/nowhere');
  await expect(page.getByRole('heading', { name: 'This page does not exist' })).toBeVisible();
  await page.getByRole('link', { name: 'Go to the overview' }).click();
  await expect(page.getByText('Sample invoices.')).toBeVisible();
});
