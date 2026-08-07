'use strict';

/**
 * CrossFit Total scoring.
 *
 * Score is the sum of the heaviest successful attempt at each of the three
 * lifts (Back Squat, Shoulder Press, Deadlift), with three attempts per lift.
 *
 * Attempt rules enforced here:
 *   - attempts are taken in order, 1 then 2 then 3;
 *   - the weight may not be decreased after the first attempt;
 *   - the weight must increase after each *successful* attempt;
 *   - a failed rep still counts as an attempt (so it occupies its slot, and a
 *     failed attempt may be repeated at the same weight).
 */

const MAX_ATTEMPTS_PER_LIFT = 3;

/** The heaviest successful attempt for one lift, or null if none succeeded. */
function bestLiftWeight(attempts) {
  const made = attempts.filter((a) => a.successful);
  if (made.length === 0) return null;
  return made.reduce((best, a) => (a.weight > best ? a.weight : best), 0);
}

/** Attempts for one lift, sorted by attempt number. */
function sortAttempts(attempts) {
  return [...attempts].sort((a, b) => a.attempt_no - b.attempt_no);
}

/**
 * Checks a proposed attempt against the ruleset.
 * @param {Array} existing other attempts already recorded for this lift
 * @param {{attempt_no:number, weight:number, successful:boolean}} proposed
 * @returns {{ok: boolean, error?: string}}
 */
function checkAttempt(existing, proposed) {
  const attemptNo = Number(proposed.attempt_no);
  const weight = Number(proposed.weight);

  if (!Number.isInteger(attemptNo) || attemptNo < 1 || attemptNo > MAX_ATTEMPTS_PER_LIFT) {
    return { ok: false, error: `Attempt number must be 1, 2 or ${MAX_ATTEMPTS_PER_LIFT}.` };
  }
  if (!Number.isFinite(weight) || weight <= 0) {
    return { ok: false, error: 'Weight must be a number greater than zero.' };
  }

  // Ignore any existing record of the same attempt: this may be an edit.
  const others = sortAttempts(existing.filter((a) => a.attempt_no !== attemptNo));

  const previous = others.find((a) => a.attempt_no === attemptNo - 1);
  if (attemptNo > 1 && !previous) {
    return { ok: false, error: `Record attempt ${attemptNo - 1} before attempt ${attemptNo}.` };
  }

  if (previous) {
    if (previous.successful && weight <= previous.weight) {
      return {
        ok: false,
        error:
          `The weight must increase after a successful attempt: attempt ${attemptNo} must be ` +
          `heavier than attempt ${attemptNo - 1} (${formatWeight(previous.weight)}).`,
      };
    }
    if (!previous.successful && weight < previous.weight) {
      return {
        ok: false,
        error:
          `The weight may not be decreased after the first attempt: attempt ${attemptNo} must ` +
          `be at least attempt ${attemptNo - 1} (${formatWeight(previous.weight)}).`,
      };
    }
  }

  // Editing an earlier attempt must not break the attempt that follows it.
  const next = others.find((a) => a.attempt_no === attemptNo + 1);
  if (next) {
    if (proposed.successful && next.weight <= weight) {
      return {
        ok: false,
        error:
          `Attempt ${attemptNo + 1} (${formatWeight(next.weight)}) is already recorded and would ` +
          `no longer be heavier than a successful attempt ${attemptNo}. Change attempt ` +
          `${attemptNo + 1} first.`,
      };
    }
    if (!proposed.successful && next.weight < weight) {
      return {
        ok: false,
        error:
          `Attempt ${attemptNo + 1} (${formatWeight(next.weight)}) is already recorded and would ` +
          `be lighter than attempt ${attemptNo}. Change attempt ${attemptNo + 1} first.`,
      };
    }
  }

  return { ok: true };
}

/** Formats a weight without a pointless trailing ".0". */
function formatWeight(weight) {
  if (weight === null || weight === undefined || weight === '') return '—';
  const n = Number(weight);
  if (!Number.isFinite(n)) return '—';
  return Number.isInteger(n) ? String(n) : String(Number(n.toFixed(2)));
}

/**
 * Builds one participant's card: attempts and best per lift, plus the total.
 * @param {Array} lifts ordered lifts
 * @param {Array} attempts every attempt row for this participant
 */
function buildScorecard(lifts, attempts) {
  const byLift = new Map();
  for (const lift of lifts) byLift.set(lift.id, []);
  for (const attempt of attempts) {
    if (byLift.has(attempt.lift_id)) byLift.get(attempt.lift_id).push(attempt);
  }

  let total = 0;
  let liftsCompleted = 0;
  let lastRecordedAt = '';

  const perLift = lifts.map((lift) => {
    const liftAttempts = sortAttempts(byLift.get(lift.id) || []);
    const best = bestLiftWeight(liftAttempts);
    if (best !== null) {
      total += best;
      liftsCompleted += 1;
    }
    for (const a of liftAttempts) {
      if (a.recorded_at && a.recorded_at > lastRecordedAt) lastRecordedAt = a.recorded_at;
    }
    // Pad to three slots so the admin form always renders 3 rows.
    const slots = [];
    for (let n = 1; n <= MAX_ATTEMPTS_PER_LIFT; n += 1) {
      slots.push(liftAttempts.find((a) => a.attempt_no === n) || null);
    }
    return { lift, attempts: liftAttempts, slots, best };
  });

  return {
    lifts: perLift,
    total,
    liftsCompleted,
    complete: liftsCompleted === lifts.length,
    lastRecordedAt,
    hasScore: total > 0,
  };
}

/**
 * Ranks scorecards: highest total first, ties broken by whoever got there
 * first. Equal totals share a rank (1, 2, 2, 4).
 */
function rank(rows) {
  const sorted = [...rows].sort((a, b) => {
    if (b.total !== a.total) return b.total - a.total;
    const aTime = a.lastRecordedAt || '9999';
    const bTime = b.lastRecordedAt || '9999';
    if (aTime !== bTime) return aTime < bTime ? -1 : 1;
    return String(a.name).localeCompare(String(b.name));
  });

  let lastTotal = null;
  let lastRank = 0;
  return sorted.map((row, index) => {
    const position = row.total === lastTotal ? lastRank : index + 1;
    lastTotal = row.total;
    lastRank = position;
    return { ...row, rank: position, tied: false };
  });
}

/** Marks rows that share their rank with another row. */
function markTies(ranked) {
  const counts = new Map();
  for (const row of ranked) counts.set(row.rank, (counts.get(row.rank) || 0) + 1);
  return ranked.map((row) => ({ ...row, tied: counts.get(row.rank) > 1 }));
}

/**
 * Full standings for a gender category, ranked. Participants with no
 * successful lift yet are returned separately so they do not clutter the board.
 */
function standingsFor(rows, gender) {
  const inCategory = rows.filter((r) => r.gender === gender);
  const scored = inCategory.filter((r) => r.hasScore);
  const pending = inCategory.filter((r) => !r.hasScore);
  return { ranked: markTies(rank(scored)), pending };
}

module.exports = {
  MAX_ATTEMPTS_PER_LIFT,
  bestLiftWeight,
  checkAttempt,
  formatWeight,
  buildScorecard,
  rank,
  markTies,
  standingsFor,
  sortAttempts,
};
