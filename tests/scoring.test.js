'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { checkAttempt, buildScorecard, standingsFor } = require('../src/scoring');

test('first attempt at any weight is allowed', () => {
  const result = checkAttempt([], { attempt_no: 1, weight: 60, successful: true });
  assert.equal(result.ok, true);
});

test('attempt 2 cannot be recorded before attempt 1', () => {
  const result = checkAttempt([], { attempt_no: 2, weight: 60, successful: true });
  assert.equal(result.ok, false);
  assert.match(result.error, /attempt 1/);
});

test('weight must increase after a successful attempt', () => {
  const existing = [{ attempt_no: 1, weight: 60, successful: true }];
  const same = checkAttempt(existing, { attempt_no: 2, weight: 60, successful: true });
  assert.equal(same.ok, false);
  const lower = checkAttempt(existing, { attempt_no: 2, weight: 55, successful: true });
  assert.equal(lower.ok, false);
  const higher = checkAttempt(existing, { attempt_no: 2, weight: 65, successful: true });
  assert.equal(higher.ok, true);
});

test('weight may repeat, but not decrease, after a missed attempt', () => {
  const existing = [{ attempt_no: 1, weight: 60, successful: false }];
  const lower = checkAttempt(existing, { attempt_no: 2, weight: 55, successful: true });
  assert.equal(lower.ok, false);
  const same = checkAttempt(existing, { attempt_no: 2, weight: 60, successful: false });
  assert.equal(same.ok, true);
  const higher = checkAttempt(existing, { attempt_no: 2, weight: 62.5, successful: true });
  assert.equal(higher.ok, true);
});

test('editing an earlier attempt is blocked if it breaks the next attempt', () => {
  const existing = [
    { attempt_no: 1, weight: 60, successful: true },
    { attempt_no: 2, weight: 65, successful: true },
  ];
  // Raising attempt 1 to 65 (a successful attempt) would tie attempt 2 - not allowed.
  const result = checkAttempt(existing, { attempt_no: 1, weight: 65, successful: true });
  assert.equal(result.ok, false);
});

test('rejects non-positive or non-numeric weights', () => {
  assert.equal(checkAttempt([], { attempt_no: 1, weight: 0, successful: true }).ok, false);
  assert.equal(checkAttempt([], { attempt_no: 1, weight: -5, successful: true }).ok, false);
  assert.equal(checkAttempt([], { attempt_no: 1, weight: NaN, successful: true }).ok, false);
});

test('scorecard totals the best successful attempt per lift', () => {
  const lifts = [
    { id: 1, name: 'Back Squat' },
    { id: 2, name: 'Shoulder Press' },
    { id: 3, name: 'Deadlift' },
  ];
  const attempts = [
    { lift_id: 1, attempt_no: 1, weight: 60, successful: true, recorded_at: '2026-01-01 10:00:00' },
    { lift_id: 1, attempt_no: 2, weight: 65, successful: true, recorded_at: '2026-01-01 10:01:00' },
    { lift_id: 1, attempt_no: 3, weight: 70, successful: false, recorded_at: '2026-01-01 10:02:00' },
    { lift_id: 2, attempt_no: 1, weight: 30, successful: true, recorded_at: '2026-01-01 10:03:00' },
    { lift_id: 3, attempt_no: 1, weight: 80, successful: true, recorded_at: '2026-01-01 10:04:00' },
    { lift_id: 3, attempt_no: 2, weight: 90, successful: true, recorded_at: '2026-01-01 10:05:00' },
  ];
  const card = buildScorecard(lifts, attempts);
  assert.equal(card.total, 65 + 30 + 90);
  assert.equal(card.liftsCompleted, 3);
  assert.equal(card.complete, true);
});

test('standings rank by total, tie by earliest completion, then share rank', () => {
  const rows = [
    { gender: 'male', name: 'A', total: 300, hasScore: true, lastRecordedAt: '2026-01-01 10:00:00' },
    { gender: 'male', name: 'B', total: 320, hasScore: true, lastRecordedAt: '2026-01-01 10:05:00' },
    { gender: 'male', name: 'C', total: 300, hasScore: true, lastRecordedAt: '2026-01-01 09:00:00' },
    { gender: 'female', name: 'D', total: 0, hasScore: false, lastRecordedAt: '' },
  ];
  const { ranked, pending } = standingsFor(rows, 'male');
  assert.equal(ranked[0].name, 'B');
  assert.equal(ranked[0].rank, 1);
  // C finished earlier than A at the same total, so C outranks A.
  assert.equal(ranked[1].name, 'C');
  assert.equal(ranked[1].rank, 2);
  assert.equal(ranked[2].name, 'A');
  assert.equal(ranked[2].rank, 2);
  assert.equal(ranked[1].tied, true);
  assert.equal(ranked[2].tied, true);
  assert.equal(pending.length, 0);

  const women = standingsFor(rows, 'female');
  assert.equal(women.ranked.length, 0);
  assert.equal(women.pending.length, 1);
});
