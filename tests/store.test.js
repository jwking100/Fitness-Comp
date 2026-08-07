'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { openDatabase, getLifts } = require('../src/db');
const store = require('../src/store');

function seedParticipant(db) {
  const info = db
    .prepare(
      `INSERT INTO participants
         (name, email, phone, gender, emergency_contact_name, emergency_contact_phone,
          emergency_relationship, waiver_signature, waiver_text, waiver_signed_at, waiver_signed_ip)
       VALUES ('Test Person', 'test@example.com', '555-0100', 'male', 'EC Name', '555-0101',
               'Friend', 'Test Person', 'waiver', datetime('now'), '127.0.0.1')`
    )
    .run();
  return Number(info.lastInsertRowid);
}

test('saveAttempt persists a valid attempt and rejects a rule-breaking one', () => {
  const db = openDatabase(':memory:');
  const participantId = seedParticipant(db);
  const [lift] = getLifts(db);

  store.saveAttempt(db, { participantId, liftId: lift.id, attemptNo: 1, weight: 100, successful: true });

  assert.throws(() => {
    store.saveAttempt(db, { participantId, liftId: lift.id, attemptNo: 2, weight: 90, successful: true });
  }, /increase/);

  store.saveAttempt(db, { participantId, liftId: lift.id, attemptNo: 2, weight: 105, successful: true });

  const card = store.scorecardFor(db, participantId);
  const entry = card.lifts.find((l) => l.lift.id === lift.id);
  assert.equal(entry.best, 105);

  db.close();
});

test('deleteAttempt removes the attempt and any that followed it', () => {
  const db = openDatabase(':memory:');
  const participantId = seedParticipant(db);
  const [lift] = getLifts(db);

  store.saveAttempt(db, { participantId, liftId: lift.id, attemptNo: 1, weight: 100, successful: true });
  store.saveAttempt(db, { participantId, liftId: lift.id, attemptNo: 2, weight: 110, successful: true });
  store.saveAttempt(db, { participantId, liftId: lift.id, attemptNo: 3, weight: 120, successful: true });

  store.deleteAttempt(db, { participantId, liftId: lift.id, attemptNo: 2 });

  const attempts = store.attemptsFor(db, participantId).filter((a) => a.lift_id === lift.id);
  assert.equal(attempts.length, 1);
  assert.equal(attempts[0].attempt_no, 1);

  db.close();
});

test('findParticipantByEmail is case-insensitive', () => {
  const db = openDatabase(':memory:');
  seedParticipant(db);
  const found = store.findParticipantByEmail(db, 'TEST@EXAMPLE.COM');
  assert.ok(found);
  assert.equal(found.name, 'Test Person');
  db.close();
});
