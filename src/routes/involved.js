'use strict';

const express = require('express');
const { getActivities, getSetting } = require('../db');
const volunteers = require('../volunteers');

const router = express.Router();

function field(body, name, max = 120) {
  return String(body[name] == null ? '' : body[name]).trim().slice(0, max);
}

/** Checkbox values arrive as a string (one box) or an array (several boxes). */
function parseActivityIds(raw) {
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  return list.map((v) => Number(v)).filter((n) => Number.isInteger(n));
}

router.get('/', (req, res) => {
  const { db } = req.app.locals;
  const open = getSetting(db, 'involvement_open') !== 'no';

  res.render('involved', {
    title: 'Getting Involved',
    activities: getActivities(db),
    intro: getSetting(db, 'involvement_intro'),
    open,
    form: { name: '', email: '', phone: '', message: '' },
    selected: [],
    errors: {},
  });
});

router.post('/', (req, res) => {
  const { db } = req.app.locals;
  const open = getSetting(db, 'involvement_open') !== 'no';
  const activities = getActivities(db);

  if (!open) {
    return res.status(410).render('involved', {
      title: 'Getting Involved',
      activities,
      intro: getSetting(db, 'involvement_intro'),
      open,
      form: { name: '', email: '', phone: '', message: '' },
      selected: [],
      errors: {},
    });
  }

  const form = {
    name: field(req.body, 'name'),
    email: field(req.body, 'email', 254),
    phone: field(req.body, 'phone', 40),
    message: field(req.body, 'message', 500),
  };
  const activityIds = parseActivityIds(req.body.activities);

  const { errors, chosen } = volunteers.validateSignup({ ...form, activityIds }, activities);

  if (Object.keys(errors).length > 0) {
    return res.status(400).render('involved', {
      title: 'Getting Involved',
      activities,
      intro: getSetting(db, 'involvement_intro'),
      open,
      form,
      selected: activityIds,
      errors,
    });
  }

  volunteers.createSignup(db, { ...form, activityIds: chosen });

  res.render('involved-done', { title: 'Thanks for getting involved', name: form.name });
});

module.exports = router;
