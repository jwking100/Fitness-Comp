'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

test('the Vercel entry point serves the app', async (t) => {
  const saved = { ...process.env };
  t.after(() => {
    process.env = saved;
  });
  // DATABASE_FILE keeps the test in memory; VERCEL would insist on a remote database.
  delete process.env.VERCEL;
  delete process.env.TURSO_DATABASE_URL;
  Object.assign(process.env, { DATABASE_FILE: ':memory:', SESSION_SECRET: 'test' });

  const server = http.createServer(require('../api/index')).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => server.close());

  const res = await fetch(`http://127.0.0.1:${server.address().port}/`, {
    signal: AbortSignal.timeout(10_000),
  });
  assert.equal(res.status, 200);
  assert.match(await res.text(), /<html/i);
});
