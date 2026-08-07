'use strict';

const bcrypt = require('bcryptjs');
const crypto = require('node:crypto');

const BCRYPT_ROUNDS = 12;
const MAX_ATTEMPTS = 8;
const LOCKOUT_MS = 15 * 60 * 1000;

/** In-memory login throttle, keyed by "ip|username". */
const attempts = new Map();

function throttleKey(ip, username) {
  return `${ip}|${String(username).toLowerCase()}`;
}

function isLockedOut(ip, username) {
  const entry = attempts.get(throttleKey(ip, username));
  if (!entry) return false;
  if (Date.now() - entry.first > LOCKOUT_MS) {
    attempts.delete(throttleKey(ip, username));
    return false;
  }
  return entry.count >= MAX_ATTEMPTS;
}

function recordFailure(ip, username) {
  const key = throttleKey(ip, username);
  const entry = attempts.get(key);
  if (!entry || Date.now() - entry.first > LOCKOUT_MS) {
    attempts.set(key, { count: 1, first: Date.now() });
  } else {
    entry.count += 1;
  }
}

function clearFailures(ip, username) {
  attempts.delete(throttleKey(ip, username));
}

function countAdmins(db) {
  return db.prepare('SELECT COUNT(*) AS n FROM admins').get().n;
}

function createAdmin(db, username, password) {
  const clean = String(username || '').trim();
  if (clean.length < 3) throw new Error('Username must be at least 3 characters.');
  if (String(password || '').length < 10) {
    throw new Error('Password must be at least 10 characters.');
  }
  const hash = bcrypt.hashSync(password, BCRYPT_ROUNDS);
  const info = db
    .prepare('INSERT INTO admins (username, password_hash) VALUES (?, ?)')
    .run(clean, hash);
  return info.lastInsertRowid;
}

function verifyAdmin(db, username, password) {
  const row = db
    .prepare('SELECT id, username, password_hash FROM admins WHERE username = ?')
    .get(String(username || '').trim());
  // Always run a hash comparison so a missing user and a wrong password take
  // roughly the same amount of time.
  const hash = row ? row.password_hash : '$2b$12$' + 'x'.repeat(53);
  const ok = bcrypt.compareSync(String(password || ''), hash);
  return ok && row ? { id: row.id, username: row.username } : null;
}

function changePassword(db, adminId, currentPassword, newPassword) {
  const row = db.prepare('SELECT password_hash FROM admins WHERE id = ?').get(adminId);
  if (!row || !bcrypt.compareSync(String(currentPassword || ''), row.password_hash)) {
    throw new Error('Current password is incorrect.');
  }
  if (String(newPassword || '').length < 10) {
    throw new Error('New password must be at least 10 characters.');
  }
  db.prepare('UPDATE admins SET password_hash = ? WHERE id = ?').run(
    bcrypt.hashSync(newPassword, BCRYPT_ROUNDS),
    adminId
  );
}

/** Seeds the first admin from environment variables, if one is configured. */
function seedAdminFromEnv(db, env = process.env) {
  const username = env.ADMIN_USERNAME;
  const password = env.ADMIN_PASSWORD;
  if (!username || !password) return null;
  const existing = db.prepare('SELECT id FROM admins WHERE username = ?').get(username.trim());
  if (existing) return null;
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
