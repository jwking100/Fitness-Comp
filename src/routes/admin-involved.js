'use strict';

const express = require('express');
const volunteers = require('../volunteers');

const router = express.Router();

// Mounted under admin.js, which already enforces auth.requireAdmin before this file is reached.

router.get('/', (req, res) => {
  const { db } = req.app.locals;
  res.render('admin/involved', {
    title: 'Getting Involved',
    signups: volunteers.listSignups(db),
    counts: volunteers.activityCounts(db),
  });
});

router.get('/export.csv', (req, res) => {
  const { db } = req.app.locals;
  const signups = volunteers.listSignups(db);

  const header = ['Name', 'Email', 'Phone', 'Activities', 'Status', 'Message', 'Notes', 'Submitted'];
  const body = signups.map((s) => [
    s.name,
    s.email,
    s.phone,
    s.activities.map((a) => a.name).join('; '),
    s.status,
    s.message,
    s.notes,
    s.created_at,
  ]);

  const csv = [header, ...body].map((line) => line.map(csvCell).join(',')).join('\r\n');
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', 'attachment; filename="getting-involved.csv"');
  res.send('﻿' + csv);
});

router.get('/:id', (req, res) => {
  const { db } = req.app.locals;
  const signup = volunteers.getSignup(db, req.params.id);
  if (!signup) {
    res.flash('error', 'Sign-up not found.');
    return res.redirect('/admin/involved');
  }
  res.render('admin/involved-detail', { title: signup.name, signup });
});

router.post('/:id/status', (req, res) => {
  const { db } = req.app.locals;
  try {
    volunteers.setStatus(db, req.params.id, req.body.status);
    res.flash('success', 'Status updated.');
  } catch (err) {
    res.flash('error', err.message);
  }
  res.redirect(`/admin/involved/${req.params.id}`);
});

router.post('/:id/notes', (req, res) => {
  const { db } = req.app.locals;
  volunteers.setNotes(db, req.params.id, req.body.notes);
  res.flash('success', 'Notes saved.');
  res.redirect(`/admin/involved/${req.params.id}`);
});

router.post('/:id/delete', (req, res) => {
  const { db } = req.app.locals;
  volunteers.deleteSignup(db, req.params.id);
  res.flash('success', 'Sign-up deleted.');
  res.redirect('/admin/involved');
});

function csvCell(value) {
  const text = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
}

module.exports = router;
