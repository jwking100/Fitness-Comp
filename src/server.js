'use strict';

require('dotenv').config();

const crypto = require('node:crypto');
const path = require('node:path');
const { openDatabase } = require('./db');
const { createMailer } = require('./mailer');
const { seedAdminFromEnv, countAdmins } = require('./auth');
const { createApp } = require('./app');

const PORT = Number(process.env.PORT || 3000);
const DB_FILE = process.env.DATABASE_FILE || path.join(__dirname, '..', 'data', 'competition.db');
const BASE_URL = (process.env.BASE_URL || `http://localhost:${PORT}`).replace(/\/+$/, '');

function sessionSecret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  if (process.env.NODE_ENV === 'production') {
    console.error(
      'SESSION_SECRET is not set. Set it to a long random string, ' +
        'otherwise every restart signs everyone out.'
    );
    process.exit(1);
  }
  console.warn('SESSION_SECRET is not set — using a temporary one for this run.');
  return crypto.randomBytes(32).toString('hex');
}

const db = openDatabase(DB_FILE);
const mailer = createMailer(process.env);

seedAdminFromEnv(db);

const app = createApp({
  db,
  mailer,
  sessionSecret: sessionSecret(),
  baseUrl: BASE_URL,
  secureCookies: process.env.SECURE_COOKIES
    ? process.env.SECURE_COOKIES === 'true'
    : BASE_URL.startsWith('https://'),
  trustProxy: process.env.TRUST_PROXY || false,
});

const server = app.listen(PORT, () => {
  console.log(`\n  ${'='.repeat(52)}`);
  console.log(`  Fitness competition manager running on port ${PORT}`);
  console.log(`  ${'='.repeat(52)}`);
  console.log(`  Public scoreboard : ${BASE_URL}/`);
  console.log(`  Admin             : ${BASE_URL}/admin`);
  console.log(`  Database          : ${DB_FILE}`);
  console.log(
    `  Email             : ${mailer.configured ? `SMTP via ${process.env.SMTP_HOST}` : 'not configured (copy invite links by hand)'}`
  );
  if (countAdmins(db) === 0) {
    console.log(`\n  No admin account yet — open ${BASE_URL}/admin/setup to create one.`);
  }
  console.log('');
});

function shutdown(signal) {
  console.log(`\n${signal} received, shutting down.`);
  server.close(() => {
    db.close();
    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
