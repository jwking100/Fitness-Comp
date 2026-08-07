'use strict';

const crypto = require('node:crypto');

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Per-session CSRF token. `res.locals.csrfToken` is available to every view;
 * every non-safe request must echo it back as a `_csrf` field.
 */
function csrf(req, res, next) {
  if (!req.session) return next(new Error('csrf middleware requires a session'));

  if (!req.session.csrfToken) {
    req.session.csrfToken = crypto.randomBytes(32).toString('base64url');
  }
  res.locals.csrfToken = req.session.csrfToken;

  if (SAFE_METHODS.has(req.method)) return next();

  const supplied = (req.body && req.body._csrf) || req.get('x-csrf-token') || '';
  const expected = req.session.csrfToken;
  const a = Buffer.from(String(supplied));
  const b = Buffer.from(String(expected));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    res.status(403);
    return next(new Error('Your form session expired. Please go back and try again.'));
  }
  return next();
}

module.exports = { csrf };
