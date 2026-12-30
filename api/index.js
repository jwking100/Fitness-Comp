'use strict';

// Vercel Node.js serverless entry point. Vercel provides environment variables
// directly (Project Settings -> Environment Variables) — no .env file needed here.
//
// The Express app is built once per cold start (schema migration + seeding
// included) and the resulting promise is cached, so warm invocations reuse it
// instead of re-migrating on every request.

const { buildApp } = require('../src/init');

let appPromise;

module.exports = async (req, res) => {
  if (!appPromise) {
    appPromise = buildApp().catch((err) => {
      // Let the next invocation retry rather than caching a permanent failure.
      appPromise = null;
      throw err;
    });
  }

  let app;
  try {
    ({ app } = await appPromise);
  } catch (err) {
    // The cause goes to the logs only: visitors shouldn't learn how this is set up.
    console.error('Startup failed:', err);
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.statusCode = 500;
    return res.end('The app could not start. The reason is in the server logs.\n');
  }

  return app(req, res);
};
