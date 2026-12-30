'use strict';

const path = require('node:path');
const express = require('express');
const session = require('express-session');

const { getSettings } = require('./db');
const { createSessionStore } = require('./session-store');
const { csrf } = require('./csrf');
const { formatWeight } = require('./scoring');
const publicRoutes = require('./routes/public');
const registerRoutes = require('./routes/register');
const involvedRoutes = require('./routes/involved');
const adminRoutes = require('./routes/admin');

const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

/**
 * Builds the Express application.
 * @param {object} options
 * @param {import('@libsql/client').Client} options.db
 * @param {object} options.mailer
 * @param {string} options.sessionSecret
 * @param {string} options.baseUrl used to build invitation links
 * @param {boolean} options.secureCookies
 * @param {boolean|number|string} options.trustProxy
 */
function createApp({
  db,
  mailer,
  sessionSecret,
  baseUrl = 'http://localhost:3000',
  secureCookies = false,
  trustProxy = false,
}) {
  const app = express();

  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, '..', 'views'));
  app.set('x-powered-by', false);
  if (trustProxy !== false) app.set('trust proxy', trustProxy);

  app.locals.db = db;
  app.locals.mailer = mailer;
  app.locals.baseUrl = baseUrl;
  app.locals.formatWeight = formatWeight;

  app.use((req, res, next) => {
    res.set('Strict-Transport-Security', 'max-age=63072000');
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('X-Frame-Options', 'DENY');
    res.set('Referrer-Policy', 'same-origin');
    res.set(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; " +
        "form-action 'self'; frame-ancestors 'none'; base-uri 'self'"
    );
    next();
  });

  app.use(express.urlencoded({ extended: false, limit: '64kb' }));
  app.use(express.static(path.join(__dirname, '..', 'public'), { maxAge: '1h' }));

  app.use(
    session({
      name: 'fitcomp.sid',
      secret: sessionSecret,
      store: createSessionStore(db, SESSION_TTL_MS),
      resave: false,
      saveUninitialized: false,
      rolling: true,
      cookie: {
        httpOnly: true,
        sameSite: 'lax',
        secure: secureCookies,
        maxAge: SESSION_TTL_MS,
      },
    })
  );

  // Everything a view might need: branding, the logged-in admin, flash messages.
  // Runs before csrf (and everything after) so that res.locals is populated even
  // when csrf rejects a request and jumps straight to the error handler below.
  app.use(async (req, res, next) => {
    const settings = await getSettings(db);
    res.locals.settings = settings;
    res.locals.competitionName = settings.competition_name;
    res.locals.unit = settings.weight_unit;
    res.locals.admin = req.session.adminId
      ? { id: req.session.adminId, username: req.session.adminUsername }
      : null;
    res.locals.currentPath = req.path;
    res.locals.flash = req.session.flash || null;
    delete req.session.flash;
    next();
  });

  // Small helper used by the routes to show a message after a redirect.
  app.use((req, res, next) => {
    res.flash = (type, message) => {
      req.session.flash = { type, message };
    };
    next();
  });

  app.use(csrf);

  app.use('/', publicRoutes);
  app.use('/register', registerRoutes);
  app.use('/getting-involved', involvedRoutes);
  app.use('/admin', adminRoutes);

  app.use((req, res) => {
    res.status(404).render('error', {
      title: 'Page not found',
      message: 'That page does not exist.',
    });
  });

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    const status = res.statusCode && res.statusCode >= 400 ? res.statusCode : 500;
    if (status >= 500) console.error(err);
    res.status(status).render('error', {
      title: status === 403 ? 'Request rejected' : 'Something went wrong',
      message:
        status >= 500 && process.env.NODE_ENV === 'production'
          ? 'Something went wrong. Please try again.'
          : err.message,
    });
  });

  return app;
}

module.exports = { createApp, SESSION_TTL_MS };
