'use strict';

// Vercel Node.js serverless entry point. Vercel provides environment variables
// directly (Project Settings -> Environment Variables) — no .env file needed here.
//
// The Express app is built once per cold start (schema migration + seeding
// included) and the resulting promise is cached, so warm invocations reuse it
// instead of re-migrating on every request.

const fs = require('node:fs');
const path = require('node:path');
const { buildApp } = require('../src/init');

const REQUIRED_ENV = ['SESSION_SECRET', 'TURSO_DATABASE_URL', 'TURSO_AUTH_TOKEN'];
const OPTIONAL_ENV = ['BASE_URL', 'SMTP_HOST', 'ADMIN_USERNAME', 'ADMIN_PASSWORD'];

let appPromise;
let lastInitError = null;

/**
 * Strips anything that looks like a credential out of text bound for a browser.
 * Auth tokens are long unbroken base64/JWT-ish runs; env values are redacted by
 * exact match in case a driver echoes one back inside an error.
 */
function redact(text) {
  let safe = String(text == null ? '' : text);
  for (const key of [...REQUIRED_ENV, ...OPTIONAL_ENV]) {
    const value = process.env[key];
    if (key !== 'BASE_URL' && value && value.length >= 8) {
      safe = safe.split(value).join(`<${key}>`);
    }
  }
  return safe.replace(/\b[A-Za-z0-9_-]{40,}\b/g, '<redacted>');
}

/**
 * Reports what the function can see about its own configuration, without
 * revealing any secret values. Served even when startup failed, because that is
 * exactly when it is needed — a crashed cold start otherwise surfaces only as an
 * opaque FUNCTION_INVOCATION_FAILED.
 */
function status() {
  const viewsDir = path.join(__dirname, '..', 'views');
  let views = { present: false, count: 0 };
  try {
    views = { present: true, count: fs.readdirSync(viewsDir).length };
  } catch {
    /* left as not present */
  }

  const env = {};
  for (const key of [...REQUIRED_ENV, ...OPTIONAL_ENV]) env[key] = Boolean(process.env[key]);

  return {
    ok: !lastInitError && REQUIRED_ENV.every((k) => process.env[k]),
    node: process.version,
    env_set: env,
    missing_required: REQUIRED_ENV.filter((k) => !process.env[k]),
    views,
    last_startup_error: lastInitError ? redact(lastInitError.message) : null,
  };
}

module.exports = async (req, res) => {
  const pathname = (req.url || '').split('?')[0];

  if (pathname === '/__status') {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.statusCode = 200;
    return res.end(JSON.stringify(status(), null, 2));
  }

  if (!appPromise) {
    appPromise = buildApp().catch((err) => {
      // Let the next invocation retry rather than caching a permanent failure.
      appPromise = null;
      lastInitError = err;
      throw err;
    });
  }

  let app;
  try {
    app = await appPromise;
    lastInitError = null;
  } catch (err) {
    // Answer with something a human can act on instead of letting the whole
    // invocation crash into an opaque platform error page.
    console.error('Startup failed:', err);
    const missing = REQUIRED_ENV.filter((k) => !process.env[k]);
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.statusCode = 500;
    return res.end(
      'The app could not start.\n\n' +
        `Reason: ${redact(err.message)}\n\n` +
        (missing.length
          ? `Missing required environment variables: ${missing.join(', ')}\n` +
            'Set them in the Vercel project settings, make sure they apply to this\n' +
            'environment (Production / Preview / Development), then redeploy.\n\n'
          : '') +
        'See /__status for a configuration summary.\n'
    );
  }

  return app(req, res);
};
