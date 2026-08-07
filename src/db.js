'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { SCHEMA_SQL } = require('./schema');

/** The three lifts of the CrossFit Total, in the order they are performed. */
const LIFTS = [
  { slug: 'back_squat', name: 'Back Squat', position: 1 },
  { slug: 'shoulder_press', name: 'Shoulder Press', position: 2 },
  { slug: 'deadlift', name: 'Deadlift', position: 3 },
];

/** The ways someone can get involved in the day, aside from the competition. */
const ACTIVITIES = [
  { slug: 'bike_170km', name: '170KM Bike', position: 1 },
  { slug: 'row_100km', name: '100KM Row', position: 2 },
  { slug: 'kettlebell_relay', name: 'Kettle Bell Relay', position: 3 },
  { slug: 'help_out', name: 'Help out', position: 4 },
];

const DEFAULT_RULES = [
  'Sum of the best of 3 attempts at each lift: Back Squat, Shoulder Press, Deadlift.',
  '',
  'Attempt each lift 3 times. The weight must increase after each successful attempt at each',
  'movement. The weight may not be decreased after the first attempt. A failed rep counts as',
  'an attempt. Take the Back Squat and Shoulder Press (aka: Strict Press) from the weight rack.',
  '',
  'Score is the sum of the heaviest successful attempt for each lift. Once you start the next',
  'lift your previous lift is classed as complete.',
].join('\n');

const DEFAULT_WAIVER = [
  'I understand that taking part in this weightlifting competition involves strenuous physical',
  'activity and carries an inherent risk of injury. I confirm that I am physically able to take',
  'part and that I have consulted a doctor if I had any doubt about my fitness to do so.',
  '',
  'I take part entirely at my own risk. I release the organisers, staff, volunteers and venue',
  'from any liability for injury, illness, loss or damage arising from my participation, except',
  'where caused by their negligence.',
  '',
  'I agree to follow the safety instructions and lifting standards given by the organisers and',
  'judges, and I consent to the organisers contacting my emergency contact and arranging first',
  'aid or medical treatment if needed.',
  '',
  'I agree that my name, gender category and scores may be shown on the public scoreboard.',
].join('\n');

const DEFAULT_SETTINGS = {
  competition_name: 'The CrossFit Total',
  competition_tagline: "Let's test our head-to-toe strength with this classic weightlifting benchmark.",
  weight_unit: 'kg',
  rules_text: DEFAULT_RULES,
  waiver_text: DEFAULT_WAIVER,
  scoreboard_note: '',
  involvement_intro:
    'Not lifting? There is still plenty to get stuck into on the day. Tell us what you fancy ' +
    'and we will be in touch with the details.',
  involvement_open: 'yes',
};

/** A local SQLite database (dev/tests) rather than a remote libSQL server. */
function isLocalUrl(url) {
  return url.startsWith('file:') || url === ':memory:';
}

/**
 * Opens the database. `config.url` is either a local file (`file:./data/db.sqlite`,
 * the default for local dev) or a remote Turso database (`libsql://...`, with
 * `config.authToken` set) for production/Vercel.
 *
 * The client is required lazily, and which entry point we use matters: the
 * default `@libsql/client` export eagerly loads a native `.node` binary for its
 * local-file support — even when the target is a remote server that never needs
 * it. Native binaries frequently fail to load inside a serverless bundle, which
 * crashes the function on import. `@libsql/client/web` is pure JavaScript and
 * speaks the same remote protocol, so it is the correct client anywhere the
 * database is remote.
 *
 * @param {{url: string, authToken?: string}|string} config
 */
function openDatabase(config) {
  const url = typeof config === 'string' ? config : config.url;
  const authToken = typeof config === 'string' ? undefined : config.authToken;

  if (isLocalUrl(url)) {
    if (url.startsWith('file:')) {
      const filePath = url.slice('file:'.length);
      if (filePath !== ':memory:') fs.mkdirSync(path.dirname(filePath), { recursive: true });
    }
    // eslint-disable-next-line global-require
    const { createClient } = require('@libsql/client');
    return createClient({ url });
  }

  // eslint-disable-next-line global-require
  const { createClient } = require('@libsql/client/web');
  return createClient(authToken ? { url, authToken } : { url });
}

/** Applies the schema and seeds the lifts, activities and default settings. Safe to call every cold start. */
async function migrate(db) {
  await db.execute('PRAGMA foreign_keys = ON');
  await db.executeMultiple(SCHEMA_SQL);

  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
    await db.execute({
      sql: 'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING',
      args: [key, value],
    });
  }

  for (const lift of LIFTS) {
    await db.execute({
      sql: `INSERT INTO lifts (slug, name, position) VALUES (?, ?, ?)
            ON CONFLICT(slug) DO UPDATE SET position = excluded.position`,
      args: [lift.slug, lift.name, lift.position],
    });
  }

  for (const activity of ACTIVITIES) {
    await db.execute({
      sql: `INSERT INTO activities (slug, name, position) VALUES (?, ?, ?)
            ON CONFLICT(slug) DO UPDATE SET position = excluded.position`,
      args: [activity.slug, activity.name, activity.position],
    });
  }
}

async function getLifts(db) {
  const res = await db.execute('SELECT id, slug, name, position FROM lifts ORDER BY position, id');
  return res.rows.map(toPlain);
}

async function getActivities(db, { includeArchived = false } = {}) {
  const where = includeArchived ? '' : 'WHERE archived = 0';
  const res = await db.execute(
    `SELECT id, slug, name, position, archived FROM activities ${where} ORDER BY position, id`
  );
  return res.rows.map(toPlain);
}

async function getSetting(db, key) {
  const res = await db.execute({ sql: 'SELECT value FROM settings WHERE key = ?', args: [key] });
  return res.rows.length ? res.rows[0].value : DEFAULT_SETTINGS[key] ?? '';
}

async function getSettings(db) {
  const settings = { ...DEFAULT_SETTINGS };
  const res = await db.execute('SELECT key, value FROM settings');
  for (const row of res.rows) settings[row.key] = row.value;
  return settings;
}

async function setSetting(db, key, value) {
  await db.execute({
    sql: `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now'))
          ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    args: [key, value],
  });
}

/** libsql rows are array-like with named getters; plain objects are easier to pass to views/JSON. */
function toPlain(row) {
  return { ...row };
}

/** libsql returns INTEGER columns as BigInt when they don't fit in a JS number; normalise ids to Number. */
function toId(lastInsertRowid) {
  return Number(lastInsertRowid);
}

module.exports = {
  openDatabase,
  migrate,
  getLifts,
  getActivities,
  getSetting,
  getSettings,
  setSetting,
  toPlain,
  toId,
  LIFTS,
  ACTIVITIES,
  DEFAULT_SETTINGS,
};
