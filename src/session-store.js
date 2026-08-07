'use strict';

const session = require('express-session');

/**
 * Minimal SQLite-backed session store so that admin logins survive a restart
 * and the app does not rely on the in-memory store express-session warns about.
 */
function createSessionStore(db, ttlMs) {
  const Store = session.Store;

  class SqliteStore extends Store {
    constructor() {
      super();
      this.get_ = db.prepare('SELECT data FROM sessions WHERE sid = ? AND expires_at > ?');
      this.set_ = db.prepare(
        `INSERT INTO sessions (sid, data, expires_at) VALUES (?, ?, ?)
         ON CONFLICT(sid) DO UPDATE SET data = excluded.data, expires_at = excluded.expires_at`
      );
      this.destroy_ = db.prepare('DELETE FROM sessions WHERE sid = ?');
      this.clear_ = db.prepare('DELETE FROM sessions');
      this.sweep_ = db.prepare('DELETE FROM sessions WHERE expires_at <= ?');
      this.count_ = db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE expires_at > ?');
      this.sweep();
    }

    expiryFor(sess) {
      const cookieExpires = sess && sess.cookie && sess.cookie.expires;
      if (cookieExpires) return new Date(cookieExpires).getTime();
      return Date.now() + ttlMs;
    }

    sweep() {
      this.sweep_.run(Date.now());
    }

    get(sid, cb) {
      try {
        const row = this.get_.get(sid, Date.now());
        cb(null, row ? JSON.parse(row.data) : null);
      } catch (err) {
        cb(err);
      }
    }

    set(sid, sess, cb = () => {}) {
      try {
        this.set_.run(sid, JSON.stringify(sess), this.expiryFor(sess));
        cb(null);
      } catch (err) {
        cb(err);
      }
    }

    touch(sid, sess, cb = () => {}) {
      this.set(sid, sess, cb);
    }

    destroy(sid, cb = () => {}) {
      try {
        this.destroy_.run(sid);
        cb(null);
      } catch (err) {
        cb(err);
      }
    }

    clear(cb = () => {}) {
      try {
        this.clear_.run();
        cb(null);
      } catch (err) {
        cb(err);
      }
    }

    length(cb = () => {}) {
      try {
        cb(null, this.count_.get(Date.now()).n);
      } catch (err) {
        cb(err);
      }
    }
  }

  return new SqliteStore();
}

module.exports = { createSessionStore };
