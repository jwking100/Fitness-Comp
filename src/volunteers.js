'use strict';

const { getActivities, toId } = require('./db');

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

async function createSignup(db, { name, email, phone, message, activityIds }) {
  const tx = await db.transaction('write');
  try {
    const info = await tx.execute({
      sql: 'INSERT INTO volunteers (name, email, phone, message) VALUES (?, ?, ?, ?)',
      args: [name, email, phone, message || ''],
    });
    const volunteerId = toId(info.lastInsertRowid);

    for (const activityId of activityIds) {
      await tx.execute({
        sql: 'INSERT INTO volunteer_activities (volunteer_id, activity_id) VALUES (?, ?)',
        args: [volunteerId, activityId],
      });
    }

    await tx.commit();
    return volunteerId;
  } finally {
    tx.close();
  }
}

/** Every sign-up with the activities they picked, newest first. */
async function listSignups(db) {
  const volunteersRes = await db.execute('SELECT * FROM volunteers ORDER BY created_at DESC, id DESC');

  const activityRes = await db.execute(
    `SELECT va.volunteer_id, a.id, a.name
     FROM volunteer_activities va JOIN activities a ON a.id = va.activity_id
     ORDER BY a.position, a.id`
  );

  const byVolunteer = new Map();
  for (const row of activityRes.rows) {
    if (!byVolunteer.has(row.volunteer_id)) byVolunteer.set(row.volunteer_id, []);
    byVolunteer.get(row.volunteer_id).push({ id: row.id, name: row.name });
  }

  return volunteersRes.rows.map((v) => ({ ...v, activities: byVolunteer.get(v.id) || [] }));
}

async function getSignup(db, id) {
  const res = await db.execute({ sql: 'SELECT * FROM volunteers WHERE id = ?', args: [Number(id)] });
  const volunteer = res.rows[0];
  if (!volunteer) return null;
  const activityRes = await db.execute({
    sql: `SELECT a.id, a.name FROM volunteer_activities va
          JOIN activities a ON a.id = va.activity_id
          WHERE va.volunteer_id = ? ORDER BY a.position, a.id`,
    args: [Number(id)],
  });
  return { ...volunteer, activities: activityRes.rows.map((r) => ({ ...r })) };
}

async function setStatus(db, id, status) {
  if (!['new', 'confirmed', 'declined'].includes(status)) {
    throw new Error('Unknown status.');
  }
  await db.execute({ sql: 'UPDATE volunteers SET status = ? WHERE id = ?', args: [status, Number(id)] });
}

async function setNotes(db, id, notes) {
  await db.execute({
    sql: 'UPDATE volunteers SET notes = ? WHERE id = ?',
    args: [String(notes || '').slice(0, 2000), Number(id)],
  });
}

async function deleteSignup(db, id) {
  await db.execute({ sql: 'DELETE FROM volunteers WHERE id = ?', args: [Number(id)] });
}

/** Counts sign-ups per activity, for a quick "who's doing what" summary. */
async function activityCounts(db) {
  const activities = await getActivities(db);
  const res = await db.execute(
    'SELECT activity_id, COUNT(*) AS n FROM volunteer_activities GROUP BY activity_id'
  );
  const byId = new Map(res.rows.map((c) => [c.activity_id, c.n]));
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
