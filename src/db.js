'use strict';

const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');

const SCHEMA_PATH = path.join(__dirname, 'schema.sql');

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

/**
 * Opens the database, applies the schema and seeds the lifts and default settings.
 * @param {string} file path to the SQLite file, or ':memory:' for tests
 */
function openDatabase(file) {
  if (file !== ':memory:') {
    fs.mkdirSync(path.dirname(file), { recursive: true });
  }

  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(fs.readFileSync(SCHEMA_PATH, 'utf8'));

  const insertSetting = db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING'
  );
  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
    insertSetting.run(key, value);
  }

  const insertLift = db.prepare(
    `INSERT INTO lifts (slug, name, position) VALUES (@slug, @name, @position)
     ON CONFLICT(slug) DO UPDATE SET position = excluded.position`
  );
  for (const lift of LIFTS) insertLift.run(lift);

  const insertActivity = db.prepare(
    `INSERT INTO activities (slug, name, position) VALUES (@slug, @name, @position)
     ON CONFLICT(slug) DO UPDATE SET position = excluded.position`
  );
  for (const activity of ACTIVITIES) insertActivity.run(activity);

  return db;
}

function getLifts(db) {
  return db.prepare('SELECT id, slug, name, position FROM lifts ORDER BY position, id').all();
}

function getActivities(db, { includeArchived = false } = {}) {
  const where = includeArchived ? '' : 'WHERE archived = 0';
  return db
    .prepare(`SELECT id, slug, name, position, archived FROM activities ${where} ORDER BY position, id`)
    .all();
}

function getSetting(db, key) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : DEFAULT_SETTINGS[key] ?? '';
}

function getSettings(db) {
  const settings = { ...DEFAULT_SETTINGS };
  for (const row of db.prepare('SELECT key, value FROM settings').all()) {
    settings[row.key] = row.value;
  }
  return settings;
}

function setSetting(db, key, value) {
  db.prepare(
    `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now'))
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  ).run(key, value);
}

module.exports = {
  openDatabase,
  getLifts,
  getActivities,
  getSetting,
  getSettings,
  setSetting,
  LIFTS,
  ACTIVITIES,
  DEFAULT_SETTINGS,
};
