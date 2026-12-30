'use strict';

const bcrypt = require('bcryptjs');
const crypto = require('node:crypto');
const { toId } = require('./db');

const BCRYPT_ROUNDS = 12;
const MAX_ATTEMPTS = 8;
const LOCKOUT_MS = 15 * 60 * 1000;

function throttleKey(ip, username) {
  return `${ip}|${String(username).toLowerCase()}`;
}

/**
 * DB-backed login throttle, keyed by IP+username. Kept in the database (not
 * memory) so the limit holds even when several serverless instances are
 * running concurrently and share no process memory.
 */
async function isLockedOut(db, ip, username) {
  const key = throttleKey(ip, username);
  const res = await db.execute({
    sql: 'SELECT count, first_at FROM login_attempts WHERE throttle_key = ?',
    args: [key],
  });
  if (res.rows.length === 0) return false;
  const { count, first_at: firstAt } = res.rows[0];
  if (Date.now() - firstAt > LOCKOUT_MS) {
    await db.execute({ sql: 'DELETE FROM login_attempts WHERE throttle_key = ?', args: [key] });
    return false;
  }
  return count >= MAX_ATTEMPTS;
}

async function recordFailure(db, ip, username) {
  const key = throttleKey(ip, username);
  const res = await db.execute({
    sql: 'SELECT count, first_at FROM login_attempts WHERE throttle_key = ?',
    args: [key],
  });
  const existing = res.rows[0];
  if (!existing || Date.now() - existing.first_at > LOCKOUT_MS) {
    await db.execute({
      sql: `INSERT INTO login_attempts (throttle_key, count, first_at) VALUES (?, 1, ?)
            ON CONFLICT(throttle_key) DO UPDATE SET count = 1, first_at = excluded.first_at`,
      args: [key, Date.now()],
    });
  } else {
    await db.execute({
      sql: 'UPDATE login_attempts SET count = count + 1 WHERE throttle_key = ?',
      args: [key],
    });
  }
}

async function clearFailures(db, ip, username) {
  await db.execute({
    sql: 'DELETE FROM login_attempts WHERE throttle_key = ?',
    args: [throttleKey(ip, username)],
  });
}

async function countAdmins(db) {
  const res = await db.execute('SELECT COUNT(*) AS n FROM admins');
  return res.rows[0].n;
}

async function createAdmin(db, username, password) {
  const clean = String(username || '').trim();
  if (clean.length < 3) throw new Error('Username must be at least 3 characters.');
  if (String(password || '').length < 10) {
    throw new Error('Password must be at least 10 characters.');
  }
  const hash = bcrypt.hashSync(password, BCRYPT_ROUNDS);
  const res = await db.execute({
    sql: 'INSERT INTO admins (username, password_hash) VALUES (?, ?)',
    args: [clean, hash],
  });
  return toId(res.lastInsertRowid);
}

const MIN_SETUP_TOKEN_LENGTH = 16;

/** Whether first-run setup is open at all: it needs a SETUP_TOKEN to check against. */
function setupTokenConfigured(env = process.env) {
  return String(env.SETUP_TOKEN || '').length >= MIN_SETUP_TOKEN_LENGTH;
}

/** Proves the person creating the first admin also controls the server's settings. */
function verifySetupToken(supplied, env = process.env) {
  if (!setupTokenConfigured(env)) return false;
  const digest = (value) => crypto.createHash('sha256').update(String(value || '')).digest();
  return crypto.timingSafeEqual(digest(supplied), digest(env.SETUP_TOKEN));
}

/** Returns `target` if it stays on this site, otherwise the dashboard. */
function safeRedirect(target) {
  const base = 'http://site.invalid';
  try {
    // Browsers read "/\host" as "//host", so compare what the URL parses to.
    const url = new URL(String(target), base);
    const local = url.pathname + url.search + url.hash;
    if (url.origin === base && !local.startsWith('//')) return local;
  } catch {
    /* not a URL */
  }
  return '/admin';
}

async function verifyAdmin(db, username, password) {
  const res = await db.execute({
    sql: 'SELECT id, username, password_hash FROM admins WHERE username = ?',
    args: [String(username || '').trim()],
  });
  const row = res.rows[0];
  // Always run a hash comparison so a missing user and a wrong password take
  // roughly the same amount of time.
  const hash = row ? row.password_hash : '$2b$12$' + 'x'.repeat(53);
  const ok = bcrypt.compareSync(String(password || ''), hash);
  return ok && row ? { id: row.id, username: row.username } : null;
}

async function changePassword(db, adminId, currentPassword, newPassword) {
  const res = await db.execute({
    sql: 'SELECT password_hash FROM admins WHERE id = ?',
    args: [adminId],
  });
  const row = res.rows[0];
  if (!row || !bcrypt.compareSync(String(currentPassword || ''), row.password_hash)) {
    throw new Error('Current password is incorrect.');
  }
  if (String(newPassword || '').length < 10) {
    throw new Error('New password must be at least 10 characters.');
  }
  await db.execute({
    sql: 'UPDATE admins SET password_hash = ? WHERE id = ?',
    args: [bcrypt.hashSync(newPassword, BCRYPT_ROUNDS), adminId],
  });
}

/** Seeds the first admin from environment variables, if one is configured. */
async function seedAdminFromEnv(db, env = process.env) {
  const username = env.ADMIN_USERNAME;
  const password = env.ADMIN_PASSWORD;
  if (!username || !password) return null;
  const res = await db.execute({
    sql: 'SELECT id FROM admins WHERE username = ?',
    args: [username.trim()],
  });
  if (res.rows.length > 0) return null;
  return createAdmin(db, username, password);
}

/** Express middleware: require a logged-in admin. */
function requireAdmin(req, res, next) {
  if (req.session && req.session.adminId) return next();
  const target = req.originalUrl && req.method === 'GET' ? req.originalUrl : '/admin';
  return res.redirect('/admin/login?next=' + encodeURIComponent(target));
}

function newToken() {
  return crypto.randomBytes(32).toString('base64url');
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

module.exports = {
  countAdmins,
  createAdmin,
  setupTokenConfigured,
  verifySetupToken,
  safeRedirect,
  verifyAdmin,
  changePassword,
  seedAdminFromEnv,
  requireAdmin,
  isLockedOut,
  recordFailure,
  clearFailures,
  newToken,
  hashToken,
  MAX_ATTEMPTS,
};
