'use strict';

// Vercel Node.js serverless entry point. Vercel provides environment variables
// directly (Project Settings → Environment Variables) — no .env file needed here.
//
// The Express app is built once per cold start (schema migration + seeding
// included) and the resulting promise is cached, so warm invocations reuse it
// instead of re-migrating on every request.

const { buildApp } = require('../src/init');

let appPromise;

module.exports = async (req, res) => {
  if (!appPromise) {
    appPromise = buildApp().catch((err) => {
      // Let the next invocation retry instead of caching a permanent failure.
      appPromise = null;
      throw err;
    });
  }

  const { app } = await appPromise;
  return app(req, res);
};
