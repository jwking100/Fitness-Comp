'use strict';

const { getLifts } = require('./db');
const { buildScorecard, checkAttempt } = require('./scoring');

const PARTICIPANT_COLUMNS = `
  id, name, email, phone, gender, emergency_contact_name, emergency_contact_phone,
  emergency_relationship, waiver_signature, waiver_text, waiver_signed_at,
  waiver_signed_ip, active, notes, created_at
`;

async function listParticipants(db, { activeOnly = false } = {}) {
  const where = activeOnly ? 'WHERE active = 1' : '';
  const res = await db.execute(
    `SELECT ${PARTICIPANT_COLUMNS} FROM participants ${where} ORDER BY name COLLATE NOCASE`
  );
  return res.rows.map((r) => ({ ...r }));
}

async function getParticipant(db, id) {
  const res = await db.execute({
    sql: `SELECT ${PARTICIPANT_COLUMNS} FROM participants WHERE id = ?`,
    args: [Number(id)],
  });
  return res.rows[0] ? { ...res.rows[0] } : null;
}

async function findParticipantByEmail(db, email) {
  const res = await db.execute({
    sql: `SELECT ${PARTICIPANT_COLUMNS} FROM participants WHERE email = ?`,
    args: [String(email).trim()],
  });
  return res.rows[0] ? { ...res.rows[0] } : null;
}

async function attemptsFor(db, participantId) {
  const res = await db.execute({
    sql: `SELECT participant_id, lift_id, attempt_no, weight, successful, recorded_at
          FROM attempts WHERE participant_id = ? ORDER BY lift_id, attempt_no`,
    args: [Number(participantId)],
  });
  return res.rows.map((a) => ({ ...a, successful: !!a.successful }));
}

/** One participant plus their scorecard. */
async function scorecardFor(db, participantId) {
  const participant = await getParticipant(db, participantId);
  if (!participant) return null;
  const lifts = await getLifts(db);
  const attempts = await attemptsFor(db, participantId);
  return { ...participant, ...buildScorecard(lifts, attempts) };
}

/** Every participant with their scorecard, in one pass over the attempts table. */
async function allScorecards(db, { activeOnly = false } = {}) {
  const lifts = await getLifts(db);
  const participants = await listParticipants(db, { activeOnly });
  const res = await db.execute(
    `SELECT participant_id, lift_id, attempt_no, weight, successful, recorded_at FROM attempts`
  );

  const byParticipant = new Map();
  for (const attempt of res.rows) {
    if (!byParticipant.has(attempt.participant_id)) byParticipant.set(attempt.participant_id, []);
    byParticipant.get(attempt.participant_id).push({ ...attempt, successful: !!attempt.successful });
  }

  return participants.map((p) => ({
    ...p,
    ...buildScorecard(lifts, byParticipant.get(p.id) || []),
  }));
}

/**
 * Records or edits one attempt after checking it against the competition rules.
 * @throws {Error} when the attempt breaks a rule
 */
async function saveAttempt(db, { participantId, liftId, attemptNo, weight, successful }) {
  const allAttempts = await attemptsFor(db, participantId);
  const existing = allAttempts.filter((a) => a.lift_id === Number(liftId));
  const proposed = {
    attempt_no: Number(attemptNo),
    weight: Number(weight),
    successful: !!successful,
  };

  const check = checkAttempt(existing, proposed);
  if (!check.ok) {
    const err = new Error(check.error);
    err.userFacing = true;
    throw err;
  }

  await db.execute({
    sql: `INSERT INTO attempts (participant_id, lift_id, attempt_no, weight, successful, recorded_at)
          VALUES (?, ?, ?, ?, ?, datetime('now'))
          ON CONFLICT(participant_id, lift_id, attempt_no)
          DO UPDATE SET weight = excluded.weight,
                        successful = excluded.successful,
                        recorded_at = excluded.recorded_at`,
    args: [
      Number(participantId),
      Number(liftId),
      proposed.attempt_no,
      proposed.weight,
      proposed.successful ? 1 : 0,
    ],
  });
}

/**
 * Deletes an attempt. Later attempts for the same lift go too, because an
 * attempt only makes sense on top of the one before it.
 */
async function deleteAttempt(db, { participantId, liftId, attemptNo }) {
  await db.execute({
    sql: 'DELETE FROM attempts WHERE participant_id = ? AND lift_id = ? AND attempt_no >= ?',
    args: [Number(participantId), Number(liftId), Number(attemptNo)],
  });
}

module.exports = {
  listParticipants,
  getParticipant,
  findParticipantByEmail,
  attemptsFor,
  scorecardFor,
  allScorecards,
  saveAttempt,
  deleteAttempt,
};
