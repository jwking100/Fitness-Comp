'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { openDatabase, migrate } = require('../src/db');
const { createApp } = require('../src/app');
const auth = require('../src/auth');

const TOKEN = 'a-long-setup-token';

async function serve(t) {
  const db = openDatabase(':memory:');
  await migrate(db);
  const app = createApp({ db, mailer: { configured: false }, sessionSecret: 'test' });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => server.close());
  return { db, base: `http://127.0.0.1:${server.address().port}` };
}

/** Loads the setup form, then submits it with its session and CSRF token. */
async function submitSetup(base, setupToken) {
  const form = await fetch(`${base}/admin/setup`);
  const cookie = (form.headers.get('set-cookie') || '').split(';')[0];
  const csrf = (await form.text()).match(/name="_csrf" value="([^"]+)"/)?.[1] || '';
  return fetch(`${base}/admin/setup`, {
    method: 'POST',
    redirect: 'manual',
    headers: { cookie },
    body: new URLSearchParams({
      _csrf: csrf,
      setup_token: setupToken,
      username: 'organiser',
      password: 'long enough password',
      confirm_password: 'long enough password',
    }),
  });
}

test('the first admin can only be created with the setup token', async (t) => {
  t.after(() => delete process.env.SETUP_TOKEN);
  process.env.SETUP_TOKEN = TOKEN;
  const { db, base } = await serve(t);

  assert.equal((await submitSetup(base, '')).status, 400);
  assert.equal((await submitSetup(base, 'a-wrong-setup-token')).status, 400);
  assert.equal(await auth.countAdmins(db), 0);

  assert.equal((await submitSetup(base, TOKEN)).headers.get('location'), '/admin');
  assert.equal(await auth.countAdmins(db), 1);
});

test('setup stays closed while the token is missing or short', () => {
  assert.equal(auth.verifySetupToken('', {}), false);
  assert.equal(auth.verifySetupToken('short', { SETUP_TOKEN: 'short' }), false);
});

test('safeRedirect only allows pages on this site', () => {
  assert.equal(auth.safeRedirect('/admin/participants/3?tab=a#b'), '/admin/participants/3?tab=a#b');
  for (const bad of ['//evil.example', '/\\evil.example', '\\\\evil.example', '/\t/evil.example',
    '/..//evil.example', 'https://evil.example', 'javascript:alert(1)', 'http://']) {
    assert.equal(auth.safeRedirect(bad), '/admin', bad);
  }
});
