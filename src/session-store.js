'use strict';

const session = require('express-session');

/**
 * Minimal libsql-backed session store so that admin logins survive a restart
 * (and a redeploy, on Vercel) instead of relying on the in-memory store
 * express-session warns about. The Store API is callback-based; each method
 * runs its async libsql call and reports the outcome through the callback.
 */
function createSessionStore(db, ttlMs) {
  const Store = session.Store;

  class LibsqlStore extends Store {
    constructor() {
      super();
      // Best-effort cleanup of expired rows; failures here are not fatal.
      this.sweep().catch(() => {});
    }

    expiryFor(sess) {
      const cookieExpires = sess && sess.cookie && sess.cookie.expires;
      if (cookieExpires) return new Date(cookieExpires).getTime();
      return Date.now() + ttlMs;
    }

    async sweep() {
      await db.execute({ sql: 'DELETE FROM sessions WHERE expires_at <= ?', args: [Date.now()] });
    }

    get(sid, cb) {
      db.execute({
        sql: 'SELECT data FROM sessions WHERE sid = ? AND expires_at > ?',
        args: [sid, Date.now()],
      })
        .then((res) => cb(null, res.rows[0] ? JSON.parse(res.rows[0].data) : null))
        .catch((err) => cb(err));
    }

    set(sid, sess, cb = () => {}) {
      db.execute({
        sql: `INSERT INTO sessions (sid, data, expires_at) VALUES (?, ?, ?)
              ON CONFLICT(sid) DO UPDATE SET data = excluded.data, expires_at = excluded.expires_at`,
        args: [sid, JSON.stringify(sess), this.expiryFor(sess)],
      })
        .then(() => cb(null))
        .catch((err) => cb(err));
    }

    touch(sid, sess, cb = () => {}) {
      this.set(sid, sess, cb);
    }

    destroy(sid, cb = () => {}) {
      db.execute({ sql: 'DELETE FROM sessions WHERE sid = ?', args: [sid] })
        .then(() => cb(null))
        .catch((err) => cb(err));
    }

    clear(cb = () => {}) {
      db.execute('DELETE FROM sessions')
        .then(() => cb(null))
        .catch((err) => cb(err));
    }

    length(cb = () => {}) {
      db.execute({ sql: 'SELECT COUNT(*) AS n FROM sessions WHERE expires_at > ?', args: [Date.now()] })
        .then((res) => cb(null, res.rows[0].n))
        .catch((err) => cb(err));
    }
  }

  return new LibsqlStore();
}

module.exports = { createSessionStore };
