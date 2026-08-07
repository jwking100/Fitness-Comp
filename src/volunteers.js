'use strict';

const { getActivities } = require('./db');

/**
 * "Getting Involved" sign-ups: people helping with or taking part in the wider
 * day (bike ride, row, kettlebell relay, general help). Kept entirely separate
 * from competition participants and their scores.
 */

function isValidEmail(value) {
  const email = String(value || '').trim();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254;
}

function isValidPhone(value) {
  return /^[+()\d\s.-]{6,40}$/.test(String(value || '').trim());
}

/**
 * Validates a submitted "Getting Involved" form.
 * @param {{name:string, email:string, phone:string, activityIds:number[]}} form
 * @param {Array<{id:number}>} activities the currently open activities, for id validation
 */
function validateSignup(form, activities) {
  const errors = {};
  if (!form.name) errors.name = 'Enter your full name.';
  if (!isValidEmail(form.email)) errors.email = 'Enter a valid email address.';
  if (!isValidPhone(form.phone)) errors.phone = 'Enter a valid telephone number.';

  const validIds = new Set(activities.map((a) => a.id));
  const chosen = (form.activityIds || []).filter((id) => validIds.has(id));
  if (chosen.length === 0) {
    errors.activities = 'Choose at least one way to get involved.';
  }
  return { errors, chosen };
}

function createSignup(db, { name, email, phone, message, activityIds }) {
  const insert = db.transaction(() => {
    const info = db
      .prepare('INSERT INTO volunteers (name, email, phone, message) VALUES (?, ?, ?, ?)')
      .run(name, email, phone, message || '');
    const volunteerId = Number(info.lastInsertRowid);

    const link = db.prepare(
      'INSERT INTO volunteer_activities (volunteer_id, activity_id) VALUES (?, ?)'
    );
    for (const activityId of activityIds) link.run(volunteerId, activityId);

    return volunteerId;
  });

  return insert();
}

/** Every sign-up with the activities they picked, newest first. */
function listSignups(db) {
  const volunteers = db
    .prepare('SELECT * FROM volunteers ORDER BY created_at DESC, id DESC')
    .all();

  const activityRows = db
    .prepare(
      `SELECT va.volunteer_id, a.id, a.name
       FROM volunteer_activities va JOIN activities a ON a.id = va.activity_id
       ORDER BY a.position, a.id`
    )
    .all();

  const byVolunteer = new Map();
  for (const row of activityRows) {
    if (!byVolunteer.has(row.volunteer_id)) byVolunteer.set(row.volunteer_id, []);
    byVolunteer.get(row.volunteer_id).push({ id: row.id, name: row.name });
  }

  return volunteers.map((v) => ({ ...v, activities: byVolunteer.get(v.id) || [] }));
}

function getSignup(db, id) {
  const volunteer = db.prepare('SELECT * FROM volunteers WHERE id = ?').get(id);
  if (!volunteer) return null;
  const activities = db
    .prepare(
      `SELECT a.id, a.name FROM volunteer_activities va
       JOIN activities a ON a.id = va.activity_id
       WHERE va.volunteer_id = ? ORDER BY a.position, a.id`
    )
    .all(id);
  return { ...volunteer, activities };
}

function setStatus(db, id, status) {
  if (!['new', 'confirmed', 'declined'].includes(status)) {
    throw new Error('Unknown status.');
  }
  db.prepare('UPDATE volunteers SET status = ? WHERE id = ?').run(status, id);
}

function setNotes(db, id, notes) {
  db.prepare('UPDATE volunteers SET notes = ? WHERE id = ?').run(String(notes || '').slice(0, 2000), id);
}

function deleteSignup(db, id) {
  db.prepare('DELETE FROM volunteers WHERE id = ?').run(id);
}

/** Counts sign-ups per activity, for a quick "who's doing what" summary. */
function activityCounts(db) {
  const activities = getActivities(db);
  const counts = db
    .prepare(
      `SELECT activity_id, COUNT(*) AS n FROM volunteer_activities GROUP BY activity_id`
    )
    .all();
  const byId = new Map(counts.map((c) => [c.activity_id, c.n]));
  return activities.map((a) => ({ ...a, count: byId.get(a.id) || 0 }));
}

module.exports = {
  isValidEmail,
  isValidPhone,
  validateSignup,
  createSignup,
  listSignups,
  getSignup,
  setStatus,
  setNotes,
  deleteSignup,
  activityCounts,
};
