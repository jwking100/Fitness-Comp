'use strict';

const express = require('express');
const { getLifts } = require('../db');
const { allScorecards } = require('../store');
const { standingsFor, formatWeight } = require('../scoring');

const router = express.Router();

const CATEGORIES = [
  { key: 'male', label: 'Men' },
  { key: 'female', label: 'Women' },
];

/** Builds the public board: podium plus full standings for each category. */
async function buildBoard(db) {
  const lifts = await getLifts(db);
  const rows = await allScorecards(db, { activeOnly: true });

  const categories = CATEGORIES.map(({ key, label }) => {
    const { ranked, pending } = standingsFor(rows, key);
    return {
      key,
      label,
      podium: ranked.slice(0, 3),
      standings: ranked,
      pendingCount: pending.length,
      entrantCount: ranked.length + pending.length,
    };
  });

  return { lifts, categories, participantCount: rows.length };
}

router.get('/', async (req, res) => {
  const { db } = req.app.locals;
  const board = await buildBoard(db);
  res.render('scoreboard', { title: res.locals.competitionName, ...board });
});

/** Machine-readable version of the same board — handy for screens and overlays. */
router.get('/scoreboard.json', async (req, res) => {
  const { db } = req.app.locals;
  const { lifts, categories } = await buildBoard(db);

  res.set('Cache-Control', 'public, max-age=15');
  res.json({
    competition: res.locals.competitionName,
    unit: res.locals.unit,
    generated_at: new Date().toISOString(),
    lifts: lifts.map((l) => ({ slug: l.slug, name: l.name })),
    categories: categories.map((category) => ({
      key: category.key,
      label: category.label,
      top3: category.podium.map(toJson),
      standings: category.standings.map(toJson),
    })),
  });
});

function toJson(row) {
  return {
    rank: row.rank,
    name: row.name,
    total: row.total,
    tied: row.tied,
    complete: row.complete,
    lifts: row.lifts.map((entry) => ({
      lift: entry.lift.slug,
      best: entry.best,
      attempts: entry.attempts.map((a) => ({
        attempt: a.attempt_no,
        weight: a.weight,
        successful: a.successful,
      })),
    })),
  };
}

router.get('/rules', async (req, res) => {
  res.render('rules', { title: 'Rules', lifts: await getLifts(req.app.locals.db) });
});

router.get('/healthz', (req, res) => {
  res.json({ ok: true });
});

module.exports = router;
module.exports.buildBoard = buildBoard;
module.exports.formatWeight = formatWeight;
