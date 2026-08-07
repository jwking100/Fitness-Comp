'use strict';

const { getLifts } = require('./db');
const { buildScorecard, checkAttempt } = require('./scoring');

const PARTICIPANT_COLUMNS = `
  id, name, email, phone, gender, emergency_contact_name, emergency_contact_phone,
  emergency_relationship, waiver_signature, waiver_text, waiver_signed_at,
  waiver_signed_ip, active, notes, created_at
`;

function listParticipants(db, { activeOnly = false } = {}) {
  const where = activeOnly ? 'WHERE active = 1' : '';
  return db
    .prepare(`SELECT ${PARTICIPANT_COLUMNS} FROM participants ${where} ORDER BY name COLLATE NOCASE`)
    .all();
}

function getParticipant(db, id) {
  return db.prepare(`SELECT ${PARTICIPANT_COLUMNS} FROM participants WHERE id = ?`).get(id) || null;
}

function findParticipantByEmail(db, email) {
  return (
    db.prepare(`SELECT ${PARTICIPANT_COLUMNS} FROM participants WHERE email = ?`).get(String(email).trim()) ||
    null
  );
}

function attemptsFor(db, participantId) {
  return db
    .prepare(
      `SELECT participant_id, lift_id, attempt_no, weight, successful, recorded_at
       FROM attempts WHERE participant_id = ? ORDER BY lift_id, attempt_no`
    )
    .all(participantId)
    .map((a) => ({ ...a, successful: !!a.successful }));
}

/** One participant plus their scorecard. */
function scorecardFor(db, participantId) {
  const participant = getParticipant(db, participantId);
  if (!participant) return null;
  const lifts = getLifts(db);
  return { ...participant, ...buildScorecard(lifts, attemptsFor(db, participantId)) };
}

/** Every participant with their scorecard, in one pass over the attempts table. */
function allScorecards(db, { activeOnly = false } = {}) {
  const lifts = getLifts(db);
  const participants = listParticipants(db, { activeOnly });
  const attempts = db
    .prepare(
      `SELECT participant_id, lift_id, attempt_no, weight, successful, recorded_at FROM attempts`
    )
    .all();

  const byParticipant = new Map();
  for (const attempt of attempts) {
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
function saveAttempt(db, { participantId, liftId, attemptNo, weight, successful }) {
  const existing = attemptsFor(db, participantId).filter((a) => a.lift_id === Number(liftId));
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

  db.prepare(
    `INSERT INTO attempts (participant_id, lift_id, attempt_no, weight, successful, recorded_at)
     VALUES (?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(participant_id, lift_id, attempt_no)
     DO UPDATE SET weight = excluded.weight,
                   successful = excluded.successful,
                   recorded_at = excluded.recorded_at`
  ).run(participantId, liftId, proposed.attempt_no, proposed.weight, proposed.successful ? 1 : 0);
}

/**
 * Deletes an attempt. Later attempts for the same lift go too, because an
 * attempt only makes sense on top of the one before it.
 */
function deleteAttempt(db, { participantId, liftId, attemptNo }) {
  db.prepare(
    'DELETE FROM attempts WHERE participant_id = ? AND lift_id = ? AND attempt_no >= ?'
  ).run(participantId, liftId, Number(attemptNo));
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
