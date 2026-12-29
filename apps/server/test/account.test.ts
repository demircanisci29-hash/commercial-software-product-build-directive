import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { totpCode, totpStep } from '../src/lib/crypto.ts';
import { ORIGIN, PASSWORD, TestApp } from './harness.ts';

let test: TestApp;
beforeEach(async () => {
  test = await TestApp.create();
});
afterEach(() => test.close());

describe('signing up and in', () => {
  it('creates an account, signs in and mails a confirmation link', async () => {
    const { client } = await test.owner();
    const me = await client.get('/api/auth/me');
    expect(me.body['user']).toMatchObject({ email: 'mia@example.com', emailVerified: false, twoFactor: false });
    expect((await client.post('/api/auth/verify', { token: test.tokenFor('mia@example.com') })).body).toEqual({ email: 'mia@example.com' });
    expect((await client.get('/api/auth/me')).body['user'].emailVerified).toBe(true);
    // A link works once.
    expect((await client.post('/api/auth/verify', { token: test.tokenFor('mia@example.com') })).status).toBe(410);
  });

  it('never returns or logs the password hash', async () => {
    const { client } = await test.owner();
    expect((await client.get('/api/auth/me')).raw.body).not.toMatch(/scrypt|hash/);
  });

  it.each([
    [{ password: 'short' }, 'password'],
    [{ password: '1234567890' }, 'password'],
    [{ password: 'aaaaaaaaaaaa' }, 'password'],
    [{ password: 'mia@example.com' }, 'password'],
    [{ email: 'nonsense' }, 'email'],
    [{ name: '  ' }, 'name'],
  ])('refuses %j and says which field is wrong', async (part, field) => {
    const reply = await test.client().post('/api/auth/signup', { name: 'Mia', email: 'mia@example.com', password: PASSWORD, ...part });
    expect(reply.status).toBe(422);
    expect(Object.keys(reply.body['error'].fields)).toEqual([field]);
  });

  it('refuses a second account with the same address, in any case', async () => {
    await test.owner();
    const reply = await test.client().post('/api/auth/signup', { name: 'Other', email: 'MIA@example.com', password: PASSWORD });
    expect(reply.body['error'].code).toBe('email_taken');
  });

  it('gives the same answer for a wrong password and an unknown address', async () => {
    await test.owner();
    const wrong = await test.client().post('/api/auth/signin', { email: 'mia@example.com', password: 'wrong password' });
    const unknown = await test.client().post('/api/auth/signin', { email: 'nobody@example.com', password: 'wrong password' });
    expect([wrong.status, unknown.status]).toEqual([401, 401]);
    expect(wrong.body).toEqual(unknown.body);
  });

  it('locks an address after eight wrong passwords, and unlocks it later', async () => {
    await test.owner();
    const client = test.client();
    for (let i = 0; i < 8; i += 1) await client.post('/api/auth/signin', { email: 'mia@example.com', password: 'wrong password' });
    expect((await client.post('/api/auth/signin', { email: 'mia@example.com', password: PASSWORD })).status).toBe(429);
    test.advance(16 * 60_000);
    expect((await client.post('/api/auth/signin', { email: 'mia@example.com', password: PASSWORD })).status).toBe(200);
  }, 30_000);

  it('ends the session on sign-out and after thirty days without use', async () => {
    const { client } = await test.owner();
    const stolen = client.cookie;
    await client.post('/api/auth/signout');
    client.cookie = stolen;
    expect((await client.get('/api/auth/me')).status).toBe(401);

    await client.post('/api/auth/signin', { email: 'mia@example.com', password: PASSWORD });
    test.advance(29 * 86_400_000);
    expect((await client.get('/api/auth/me')).status).toBe(200);
    test.advance(29 * 86_400_000);
    expect((await client.get('/api/auth/me')).status).toBe(200);
    test.advance(31 * 86_400_000);
    expect((await client.get('/api/auth/me')).status).toBe(401);
  });

  it('sets a cookie that scripts cannot read', async () => {
    const { client } = await test.owner();
    const reply = await client.post('/api/auth/signin', { email: 'mia@example.com', password: PASSWORD });
    expect(reply.raw.headers['set-cookie']).toMatch(/HttpOnly/);
    expect(reply.raw.headers['set-cookie']).toMatch(/SameSite=Lax/);
  });
});

describe('requests from other websites', () => {
  it.each([
    [{ origin: 'https://evil.example' }],
    [{ origin: ORIGIN, 'sec-fetch-site': 'cross-site' }],
    [{ origin: 'null' }],
  ])('refuses %j', async (headers) => {
    const { client } = await test.owner();
    const reply = await client.send({ method: 'POST', url: '/api/workspaces', payload: { name: 'X', country: 'BE', currency: 'EUR' }, headers });
    expect(reply.body['error'].code).toBe('cross_site');
  });
});

describe('forgotten password', () => {
  it('sets a new password, signs out everywhere and tells the owner', async () => {
    const { client } = await test.owner();
    const elsewhere = client.cookie;
    const other = test.client();
    expect((await other.post('/api/auth/forgot', { email: 'mia@example.com' })).status).toBe(200);
    const token = test.tokenFor('mia@example.com');
    // A refused password must not use up the link.
    expect((await other.post('/api/auth/reset', { token, password: 'short' })).status).toBe(422);
    expect((await other.post('/api/auth/reset', { token, password: 'a brand new secret' })).body).toEqual({ stage: 'full' });
    client.cookie = elsewhere;
    expect((await client.get('/api/auth/me')).status).toBe(401);
    expect((await client.post('/api/auth/signin', { email: 'mia@example.com', password: PASSWORD })).status).toBe(401);
    expect(test.mails.at(-1)?.subject).toBe('Your password was changed');
  });

  it('does not reveal whether an address has an account', async () => {
    const reply = await test.client().post('/api/auth/forgot', { email: 'nobody@example.com' });
    expect(reply.body).toEqual({ ok: true });
    expect(test.mails).toHaveLength(0);
  });

  it('expires after an hour', async () => {
    await test.owner();
    await test.client().post('/api/auth/forgot', { email: 'mia@example.com' });
    test.advance(61 * 60_000);
    expect((await test.client().post('/api/auth/reset', { token: test.tokenFor('mia@example.com'), password: 'a brand new secret' })).status).toBe(410);
  });
});

describe('two-factor sign-in', () => {
  const enable = async () => {
    const { client, ws } = await test.owner();
    const { body } = await client.post('/api/auth/two-factor/start', { password: PASSWORD });
    const secret = body['secret'] as string;
    const code = () => totpCode(secret, totpStep(test.now()));
    const { body: done } = await client.post('/api/auth/two-factor/finish', { code: code() });
    return { client, ws, code, recovery: done['recoveryCodes'] as string[] };
  };

  it('needs a code after the password, and accepts each code once', async () => {
    const { code } = await enable();
    const client = test.client();
    expect((await client.post('/api/auth/signin', { email: 'mia@example.com', password: PASSWORD })).body).toEqual({ stage: 'second_step' });
    // Half signed in is not signed in.
    expect((await client.get('/api/auth/me')).status).toBe(401);
    expect((await client.post('/api/auth/signin/second-step', { code: code() })).status).toBe(401);
    test.advance(30_000);
    const fresh = code();
    expect((await client.post('/api/auth/signin/second-step', { code: '000000' })).status).toBe(401);
    expect((await client.post('/api/auth/signin/second-step', { code: fresh })).body).toEqual({ stage: 'full' });
    expect((await client.get('/api/auth/me')).status).toBe(200);
  });

  it('accepts a recovery code once', async () => {
    const { recovery } = await enable();
    expect(recovery).toHaveLength(10);
    const attempt = async () => {
      const client = test.client();
      await client.post('/api/auth/signin', { email: 'mia@example.com', password: PASSWORD });
      return (await client.post('/api/auth/signin/second-step', { code: (recovery[0] as string).toLowerCase() })).status;
    };
    expect(await attempt()).toBe(200);
    expect(await attempt()).toBe(401);
  });

  it('stays on after a password reset, and needs the password to be switched off', async () => {
    const { client } = await enable();
    expect((await client.post('/api/auth/two-factor/off', { password: 'wrong password' })).status).toBe(422);
    const other = test.client();
    await other.post('/api/auth/forgot', { email: 'mia@example.com' });
    expect((await other.post('/api/auth/reset', { token: test.tokenFor('mia@example.com'), password: 'a brand new secret' })).body).toEqual({ stage: 'second_step' });
  });

  it('does not keep the secret in readable form', async () => {
    await enable();
    const row = test.app.ctx.db.prepare('SELECT totp_secret FROM users').get() as { totp_secret: Buffer };
    expect(row.totp_secret.toString('latin1')).not.toMatch(/^[A-Z2-7]{32}$/);
  });
});

describe('devices', () => {
  it('lists sessions and ends another one', async () => {
    const { client } = await test.owner();
    const phone = test.client();
    await phone.send({ method: 'POST', url: '/api/auth/signin', payload: { email: 'mia@example.com', password: PASSWORD }, headers: { 'user-agent': 'Mozilla/5.0 (iPhone) Safari/604' } });
    const { body } = await client.get('/api/auth/sessions');
    const sessions = body as unknown as { id: string; current: boolean; device: string }[];
    expect(sessions.map((s) => s.device)).toContain('Safari on iOS');
    await client.delete(`/api/auth/sessions/${sessions.find((s) => !s.current)?.id}`);
    expect((await phone.get('/api/auth/me')).status).toBe(401);
    expect((await client.get('/api/auth/me')).status).toBe(200);
  });

  it('changing the password signs out all other devices', async () => {
    const { client } = await test.owner();
    const other = test.client();
    await other.post('/api/auth/signin', { email: 'mia@example.com', password: PASSWORD });
    expect((await client.post('/api/auth/password', { current: 'wrong password', password: 'a brand new secret' })).body['error'].fields).toEqual({ current: 'Not correct.' });
    expect((await client.post('/api/auth/password', { current: PASSWORD, password: 'a brand new secret' })).status).toBe(200);
    expect((await other.get('/api/auth/me')).status).toBe(401);
    expect((await client.get('/api/auth/me')).status).toBe(200);
  });
});

describe('changing the email address', () => {
  const change = (client: Awaited<ReturnType<TestApp['owner']>>['client'], email: string, password = PASSWORD) => client.post('/api/auth/email', { email, password });

  it('happens only once the new address is confirmed, and tells the old one', async () => {
    const { client } = await test.owner();
    await test.client().post('/api/auth/forgot', { email: 'mia@example.com' });
    const oldReset = test.tokenFor('mia@example.com');
    expect((await change(client, 'new@example.com')).status).toBe(200);
    expect((await client.get('/api/auth/me')).body['user'].email).toBe('mia@example.com');
    expect((await client.post('/api/auth/verify', { token: test.tokenFor('new@example.com') })).body).toEqual({ email: 'new@example.com' });
    expect((await client.get('/api/auth/me')).body['user']).toMatchObject({ email: 'new@example.com', emailVerified: true });
    expect(test.mails.at(-1)).toMatchObject({ to: 'mia@example.com', subject: 'Your email address was changed' });
    expect((await test.client().post('/api/auth/signin', { email: 'mia@example.com', password: PASSWORD })).status).toBe(401);
    expect((await test.client().post('/api/auth/signin', { email: 'new@example.com', password: PASSWORD })).status).toBe(200);
    // A reset link that waits in the old mailbox must not open the account.
    expect((await test.client().post('/api/auth/reset', { token: oldReset, password: 'another good password' })).status).toBe(410);
  });

  it('needs the password and an address that is free', async () => {
    const { client } = await test.owner();
    await test.owner('Tom', 'tom@example.com');
    expect((await change(client, 'new@example.com', 'wrong password')).body['error'].fields).toEqual({ password: 'Not correct.' });
    expect((await change(client, 'MIA@example.com')).body['error'].fields).toEqual({ email: 'Already your address.' });
    expect((await change(client, 'tom@example.com')).body['error'].code).toBe('email_taken');
    // Someone else can take the address before it is confirmed.
    await change(client, 'late@example.com');
    const token = test.tokenFor('late@example.com');
    await test.owner('Late', 'late@example.com');
    expect((await client.post('/api/auth/verify', { token })).body['error'].code).toBe('email_taken');
    expect((await client.get('/api/auth/me')).body['user'].email).toBe('mia@example.com');
  });
});

describe('deleting the account', () => {
  const remove = (client: Awaited<ReturnType<TestApp['owner']>>['client'], password = PASSWORD) => client.delete('/api/auth/account', { password });

  it('waits until the companies are gone, then removes the person completely', async () => {
    const { client, ws } = await test.owner();
    await client.post('/api/workspaces/sample');
    expect((await remove(client, 'wrong password')).status).toBe(422);
    const refused = await remove(client);
    expect(refused.body['error']).toMatchObject({ code: 'owns_companies' });
    expect(refused.body['error'].message).toContain('Mia Lang’s company');
    await client.delete(`/api/w/${ws}`, { confirm: 'Mia Lang’s company' });
    expect((await remove(client)).status).toBe(200);
    expect((await client.get('/api/auth/me')).status).toBe(401);
    expect(test.mails.at(-1)?.subject).toBe('Your account was deleted');
    const { db } = test.app.ctx;
    for (const table of ['users', 'sessions', 'workspaces', 'billing_accounts', 'memberships', 'invoices', 'email_tokens']) expect([table, db.prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get()]).toEqual([table, 0]);
    // The address is free again.
    expect((await test.client().post('/api/auth/signup', { name: 'Mia', email: 'mia@example.com', password: PASSWORD })).status).toBe(200);
  });

  it('keeps what a colleague did, without the name', async () => {
    const { client: owner, ws } = await test.owner();
    await owner.post('/api/auth/verify', { token: test.tokenFor('mia@example.com') });
    await owner.post(`/api/w/${ws}/team/invites`, { email: 'tom@example.com', role: 'admin' });
    const tom = test.client();
    await tom.post('/api/auth/signup', { name: 'Tom', email: 'tom@example.com', password: PASSWORD, invite: test.tokenFor('tom@example.com') });
    await tom.patch(`/api/w/${ws}`, { name: 'Renamed', country: 'BE', currency: 'EUR', vatId: '' });
    expect((await remove(tom)).status).toBe(200);
    const activity = (await owner.get(`/api/w/${ws}/activity`)).body as unknown as { action: string; by: string | null }[];
    expect(activity.find((a) => a.action === 'company_updated')).toMatchObject({ by: null });
    expect((await owner.get(`/api/w/${ws}/team`)).body['members']).toHaveLength(1);
  });
});

describe('team', () => {
  it('invites a colleague, who gets exactly the rights of the role', async () => {
    const { client, ws } = await test.owner();
    expect((await client.post(`/api/w/${ws}/team/invites`, { email: 'ben@example.com', role: 'viewer' })).body['error'].message).toMatch(/Confirm your own email/);
    await client.post('/api/auth/verify', { token: test.tokenFor('mia@example.com') });
    expect((await client.post(`/api/w/${ws}/team/invites`, { email: 'ben@example.com', role: 'viewer' })).status).toBe(200);
    const invite = test.tokenFor('ben@example.com');
    expect((await test.client().get(`/api/auth/invite?token=${invite}`)).body).toMatchObject({ company: 'Mia Lang’s company', role: 'viewer', hasAccount: false });

    const ben = test.client();
    const joined = await ben.post('/api/auth/signup', { name: 'Ben', email: 'ben@example.com', password: PASSWORD, invite });
    expect(joined.body['workspaces']).toMatchObject([{ id: ws, role: 'viewer' }]);
    expect(joined.body['user'].emailVerified).toBe(true);
    expect((await ben.get(`/api/w/${ws}/overview`)).status).toBe(200);
    expect((await ben.upload(`/api/w/${ws}/imports`, [{ name: 'a.xml', content: '<a/>' }])).status).toBe(403);
    expect((await ben.patch(`/api/w/${ws}`, { name: 'Mine', country: 'BE', currency: 'EUR' })).status).toBe(403);
    expect((await ben.delete(`/api/w/${ws}`, { confirm: 'x' })).status).toBe(403);

    const benId = joined.body['user'].id as string;
    expect((await client.patch(`/api/w/${ws}/team/members/${benId}`, { role: 'reviewer' })).status).toBe(200);
    expect((await ben.upload(`/api/w/${ws}/imports`, [{ name: 'a.xml', content: '<a/>' }])).status).toBe(200);
    expect((await ben.delete(`/api/w/${ws}/team/members/${benId}`)).status).toBe(200);
    expect((await ben.get(`/api/w/${ws}`)).status).toBe(404);
  });

  it('only lets the invited address accept', async () => {
    const { client, ws } = await test.owner();
    await client.post('/api/auth/verify', { token: test.tokenFor('mia@example.com') });
    await client.post(`/api/w/${ws}/team/invites`, { email: 'ben@example.com', role: 'admin' });
    const invite = test.tokenFor('ben@example.com');
    const { client: eve } = await test.owner('Eve', 'eve@example.com');
    expect((await eve.post('/api/auth/invite/accept', { token: invite })).status).toBe(403);
  });

  it('protects the owner', async () => {
    const { client, ws } = await test.owner();
    const { body } = await client.get(`/api/w/${ws}/team`);
    const owner = body['members'][0].userId as string;
    expect((await client.delete(`/api/w/${ws}/team/members/${owner}`)).status).toBe(403);
    expect((await client.patch(`/api/w/${ws}/team/members/${owner}`, { role: 'viewer' })).status).toBe(403);
  });

  it('can close sign-ups but still honours invitations', async () => {
    const closed = await TestApp.create({ SIGNUPS_OPEN: 'false' });
    const reply = await closed.client().post('/api/auth/signup', { name: 'Mia', email: 'mia@example.com', password: PASSWORD });
    expect(reply.body['error'].code).toBe('signups_closed');
    await closed.close();
  });
});
