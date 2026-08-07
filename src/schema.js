'use strict';

/**
 * The database schema, inlined as a string rather than read from a .sql file
 * at runtime.
 *
 * Serverless bundlers (Vercel's included) trace `require` graphs statically, so
 * a .js module is always bundled, while a data file loaded via
 * fs.readFileSync(path.join(__dirname, ...)) is invisible to them and goes
 * missing in the deployed function. Keeping the schema here means migrate()
 * works identically locally and on a serverless host.
 */

const SCHEMA_SQL = `-- Fitness Competition Manager schema (CrossFit Total scoring)

CREATE TABLE IF NOT EXISTS admins (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  username      TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- People who have completed the registration form.
CREATE TABLE IF NOT EXISTS participants (
  id                      INTEGER PRIMARY KEY AUTOINCREMENT,
  name                    TEXT NOT NULL,
  email                   TEXT NOT NULL UNIQUE COLLATE NOCASE,
  phone                   TEXT NOT NULL,
  gender                  TEXT NOT NULL CHECK (gender IN ('male', 'female')),
  emergency_contact_name  TEXT NOT NULL,
  emergency_contact_phone TEXT NOT NULL,
  emergency_relationship  TEXT NOT NULL DEFAULT '',
  waiver_signature        TEXT NOT NULL,
  waiver_text             TEXT NOT NULL,
  waiver_signed_at        TEXT NOT NULL,
  waiver_signed_ip        TEXT NOT NULL DEFAULT '',
  active                  INTEGER NOT NULL DEFAULT 1,
  notes                   TEXT NOT NULL DEFAULT '',
  created_at              TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Emailed one-time links to the registration form.
CREATE TABLE IF NOT EXISTS invitations (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  email          TEXT NOT NULL COLLATE NOCASE,
  name           TEXT NOT NULL DEFAULT '',
  token_hash     TEXT NOT NULL UNIQUE,
  expires_at     TEXT NOT NULL,
  created_at     TEXT NOT NULL DEFAULT (datetime('now')),
  sent_at        TEXT,
  send_error     TEXT,
  completed_at   TEXT,
  participant_id INTEGER REFERENCES participants(id) ON DELETE SET NULL,
  revoked_at     TEXT
);

CREATE INDEX IF NOT EXISTS idx_invitations_email ON invitations(email);

-- The three lifts of the CrossFit Total, in the order they are performed.
CREATE TABLE IF NOT EXISTS lifts (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  slug     TEXT NOT NULL UNIQUE,
  name     TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0
);

-- Three attempts per participant per lift. A failed rep still counts as an
-- attempt, so failures are stored rather than discarded.
CREATE TABLE IF NOT EXISTS attempts (
  participant_id INTEGER NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
  lift_id        INTEGER NOT NULL REFERENCES lifts(id) ON DELETE CASCADE,
  attempt_no     INTEGER NOT NULL CHECK (attempt_no BETWEEN 1 AND 3),
  weight         REAL NOT NULL CHECK (weight > 0),
  successful     INTEGER NOT NULL CHECK (successful IN (0, 1)),
  recorded_at    TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (participant_id, lift_id, attempt_no)
);

CREATE INDEX IF NOT EXISTS idx_attempts_participant ON attempts(participant_id);

-- "Getting involved" is kept entirely separate from the competition: these are
-- people helping with or taking part in the wider day, not scored entrants.
CREATE TABLE IF NOT EXISTS activities (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  slug     TEXT NOT NULL UNIQUE,
  name     TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS volunteers (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL,
  email      TEXT NOT NULL COLLATE NOCASE,
  phone      TEXT NOT NULL,
  message    TEXT NOT NULL DEFAULT '',
  status     TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'confirmed', 'declined')),
  notes      TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_volunteers_email ON volunteers(email);

CREATE TABLE IF NOT EXISTS volunteer_activities (
  volunteer_id INTEGER NOT NULL REFERENCES volunteers(id) ON DELETE CASCADE,
  activity_id  INTEGER NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
  PRIMARY KEY (volunteer_id, activity_id)
);

CREATE INDEX IF NOT EXISTS idx_volunteer_activities_activity
  ON volunteer_activities(activity_id);

-- Session storage, so logins survive a restart.
CREATE TABLE IF NOT EXISTS sessions (
  sid        TEXT PRIMARY KEY,
  data       TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

-- Login throttle, keyed by IP+username. Kept in the database (rather than in
-- memory) because a serverless deployment may run several instances that
-- share no memory with each other.
CREATE TABLE IF NOT EXISTS login_attempts (
  throttle_key TEXT PRIMARY KEY,
  count        INTEGER NOT NULL DEFAULT 1,
  first_at     INTEGER NOT NULL
);
`;

module.exports = { SCHEMA_SQL };
