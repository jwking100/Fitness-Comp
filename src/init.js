'use strict';

const crypto = require('node:crypto');
const path = require('node:path');
const { openDatabase, migrate } = require('./db');
const { createMailer } = require('./mailer');
const { seedAdminFromEnv } = require('./auth');
const { createApp } = require('./app');

/**
 * Resolves database config from the environment.
 *
 * - TURSO_DATABASE_URL set: a remote Turso/libSQL database (production, e.g. Vercel).
 *   TURSO_AUTH_TOKEN is required alongside it.
 * - Otherwise: a local SQLite file (DATABASE_FILE, default ./data/competition.db) —
 *   zero-config local development, no Turso account needed.
 */
function resolveDbConfig(env = process.env) {
  if (env.TURSO_DATABASE_URL) {
    return { url: env.TURSO_DATABASE_URL, authToken: env.TURSO_AUTH_TOKEN };
  }
  if (env.VERCEL) {
    throw new Error(
      'TURSO_DATABASE_URL is not set. Vercel functions have no persistent local disk, so a ' +
        'local SQLite file will not survive between requests — create a Turso database and set ' +
        'TURSO_DATABASE_URL (and TURSO_AUTH_TOKEN) in the Vercel project settings.'
    );
  }
  const file = env.DATABASE_FILE || path.join(__dirname, '..', 'data', 'competition.db');
  return { url: `file:${file}` };
}

function resolveSessionSecret(env = process.env) {
  if (env.SESSION_SECRET) return env.SESSION_SECRET;
  if (env.NODE_ENV === 'production') {
    throw new Error(
      'SESSION_SECRET is not set. Set it to a long random string, ' +
        'otherwise every restart/redeploy signs everyone out.'
    );
  }
  console.warn('SESSION_SECRET is not set — using a temporary one for this run.');
  return crypto.randomBytes(32).toString('hex');
}

/** Builds a fully-migrated, ready-to-serve app. Safe to call once per process. */
async function buildApp(env = process.env) {
  const baseUrl = (env.BASE_URL || `http://localhost:${env.PORT || 3000}`).replace(/\/+$/, '');
  const db = openDatabase(resolveDbConfig(env));
  await migrate(db);

  const mailer = createMailer(env);
  await seedAdminFromEnv(db, env);

  const onVercel = !!env.VERCEL;
  const app = createApp({
    db,
    mailer,
    sessionSecret: resolveSessionSecret(env),
    baseUrl,
    secureCookies: env.SECURE_COOKIES ? env.SECURE_COOKIES === 'true' : onVercel || baseUrl.startsWith('https://'),
    trustProxy: env.TRUST_PROXY || (onVercel ? 1 : false),
  });

  return { app, db, mailer, baseUrl };
}

module.exports = { buildApp, resolveDbConfig };
