'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { openDatabase, migrate, getLifts, toId } = require('../src/db');
const store = require('../src/store');

async function freshDb() {
  const db = openDatabase(':memory:');
  await migrate(db);
  return db;
}

async function seedParticipant(db) {
  const res = await db.execute(
    `INSERT INTO participants
       (name, email, phone, gender, emergency_contact_name, emergency_contact_phone,
        emergency_relationship, waiver_signature, waiver_text, waiver_signed_at, waiver_signed_ip)
     VALUES ('Test Person', 'test@example.com', '555-0100', 'male', 'EC Name', '555-0101',
             'Friend', 'Test Person', 'waiver', datetime('now'), '127.0.0.1')`
  );
  return toId(res.lastInsertRowid);
}

test('saveAttempt persists a valid attempt and rejects a rule-breaking one', async () => {
  const db = await freshDb();
  const participantId = await seedParticipant(db);
  const [lift] = await getLifts(db);

  await store.saveAttempt(db, { participantId, liftId: lift.id, attemptNo: 1, weight: 100, successful: true });

  await assert.rejects(
    store.saveAttempt(db, { participantId, liftId: lift.id, attemptNo: 2, weight: 90, successful: true }),
    /increase/
  );

  await store.saveAttempt(db, { participantId, liftId: lift.id, attemptNo: 2, weight: 105, successful: true });

  const card = await store.scorecardFor(db, participantId);
  const entry = card.lifts.find((l) => l.lift.id === lift.id);
  assert.equal(entry.best, 105);

  db.close();
});

test('deleteAttempt removes the attempt and any that followed it', async () => {
  const db = await freshDb();
  const participantId = await seedParticipant(db);
  const [lift] = await getLifts(db);

  await store.saveAttempt(db, { participantId, liftId: lift.id, attemptNo: 1, weight: 100, successful: true });
  await store.saveAttempt(db, { participantId, liftId: lift.id, attemptNo: 2, weight: 110, successful: true });
  await store.saveAttempt(db, { participantId, liftId: lift.id, attemptNo: 3, weight: 120, successful: true });

  await store.deleteAttempt(db, { participantId, liftId: lift.id, attemptNo: 2 });

  const attempts = (await store.attemptsFor(db, participantId)).filter((a) => a.lift_id === lift.id);
  assert.equal(attempts.length, 1);
  assert.equal(attempts[0].attempt_no, 1);

  db.close();
});

test('findParticipantByEmail is case-insensitive', async () => {
  const db = await freshDb();
  await seedParticipant(db);
  const found = await store.findParticipantByEmail(db, 'TEST@EXAMPLE.COM');
  assert.ok(found);
  assert.equal(found.name, 'Test Person');
  db.close();
});
