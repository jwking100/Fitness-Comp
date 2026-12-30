'use strict';

const express = require('express');
const auth = require('../auth');
const { getLifts, getSettings, setSetting, DEFAULT_SETTINGS } = require('../db');
const invitations = require('../invitations');
const store = require('../store');
const { standingsFor, formatWeight } = require('../scoring');
const involvedRoutes = require('./admin-involved');

const router = express.Router();

/* ------------------------------------------------------------------ setup */

// Before any admin exists, every admin page funnels into first-run setup.
router.use(async (req, res, next) => {
  const { db } = req.app.locals;
  const needsSetup = (await auth.countAdmins(db)) === 0;
  res.locals.needsSetup = needsSetup;
  if (needsSetup && !req.path.startsWith('/setup')) return res.redirect('/admin/setup');
  if (!needsSetup && req.path.startsWith('/setup')) return res.redirect('/admin/login');
  next();
});

router.get('/setup', (req, res) => {
  res.render('admin/setup', {
    title: 'Create your admin account',
    error: null,
    username: '',
    setupOpen: auth.setupTokenConfigured(),
  });
});

router.post('/setup', async (req, res) => {
  const { db } = req.app.locals;
  const username = String(req.body.username || '').trim();
  const password = String(req.body.password || '');
  const confirm = String(req.body.confirm_password || '');

  const render = (error) =>
    res.status(400).render('admin/setup', {
      title: 'Create your admin account',
      error,
      username,
      setupOpen: auth.setupTokenConfigured(),
    });

  if (!auth.verifySetupToken(req.body.setup_token)) return render('That setup token is not right.');
  if (password !== confirm) return render('The two passwords do not match.');

  let id;
  try {
    id = await auth.createAdmin(db, username, password);
  } catch (err) {
    return render(err.message);
  }

  req.session.regenerate((err) => {
    if (err) throw err;
    req.session.adminId = Number(id);
    req.session.adminUsername = username;
    req.session.save(() => res.redirect('/admin'));
  });
});

/* ------------------------------------------------------------------ login */

router.get('/login', (req, res) => {
  if (req.session.adminId) return res.redirect('/admin');
  res.render('admin/login', {
    title: 'Sign in',
    error: null,
    username: '',
    next: String(req.query.next || '/admin'),
  });
});

router.post('/login', async (req, res) => {
  const { db } = req.app.locals;
  const username = String(req.body.username || '').trim();
  const password = String(req.body.password || '');
  const safeNext = auth.safeRedirect(req.body.next || '/admin');

  const fail = (message) =>
    res.status(401).render('admin/login', {
      title: 'Sign in',
      error: message,
      username,
      next: safeNext,
    });

  if (await auth.isLockedOut(db, req.ip, username)) {
    return fail('Too many failed sign-in attempts. Please wait 15 minutes and try again.');
  }

  const admin = await auth.verifyAdmin(db, username, password);
  if (!admin) {
    await auth.recordFailure(db, req.ip, username);
    return fail('Incorrect username or password.');
  }

  await auth.clearFailures(db, req.ip, username);
  req.session.regenerate((err) => {
    if (err) throw err;
    req.session.adminId = admin.id;
    req.session.adminUsername = admin.username;
    req.session.save(() => res.redirect(safeNext));
  });
});

router.post('/logout', (req, res) => {
  req.session.destroy(() => res.redirect('/admin/login'));
});

/* --------------------------------------------------- authenticated pages */

router.use(auth.requireAdmin);

router.use('/involved', involvedRoutes);

router.get('/', async (req, res) => {
  const { db } = req.app.locals;
  const rows = await store.allScorecards(db);
  const active = rows.filter((r) => r.active);

  const categories = [
    { key: 'male', label: 'Men', ...standingsFor(active, 'male') },
    { key: 'female', label: 'Women', ...standingsFor(active, 'female') },
  ];

  const pendingRes = await db.execute(
    'SELECT COUNT(*) AS n FROM invitations WHERE completed_at IS NULL AND revoked_at IS NULL'
  );

  res.render('admin/dashboard', {
    title: 'Dashboard',
    lifts: await getLifts(db),
    rows,
    categories,
    stats: {
      participants: rows.length,
      active: active.length,
      scored: rows.filter((r) => r.hasScore).length,
      complete: rows.filter((r) => r.complete).length,
      pendingInvites: pendingRes.rows[0].n,
    },
  });
});

/* ----------------------------------------------------------- invitations */

router.get('/invitations', async (req, res) => {
  const { db, mailer, baseUrl } = req.app.locals;
  res.render('admin/invitations', {
    title: 'Invitations',
    invitations: await invitations.listInvitations(db),
    mailerConfigured: mailer.configured,
    baseUrl,
    lastLink: req.session.lastInviteLink || null,
  });
  delete req.session.lastInviteLink;
});

router.post('/invitations', async (req, res, next) => {
  const { db, mailer, baseUrl } = req.app.locals;
  const emails = String(req.body.email || '')
    .split(/[,;\n]/)
    .map((e) => e.trim())
    .filter(Boolean);
  const name = String(req.body.name || '').trim();

  if (emails.length === 0) {
    res.flash('error', 'Enter at least one email address.');
    return res.redirect('/admin/invitations');
  }
  // A shared name only makes sense when inviting one person.
  const useName = emails.length === 1 ? name : '';

  const results = [];
  try {
    for (const email of emails) {
      if (await store.findParticipantByEmail(db, email)) {
        results.push(`${email}: already registered — skipped.`);
        continue;
      }
      const invite = await invitations.createInvitation(db, { email, name: useName });
      const outcome = await invitations.sendInvitation(db, mailer, {
        invitationId: invite.id,
        token: invite.token,
        baseUrl,
      });
      if (outcome.sent) {
        results.push(`${email}: invitation sent.`);
      } else {
        results.push(`${email}: not emailed (${outcome.error}) — copy the link below.`);
        req.session.lastInviteLink = { email, link: outcome.link };
      }
    }
  } catch (err) {
    if (!err.userFacing) return next(err);
    res.flash('error', err.message);
    return res.redirect('/admin/invitations');
  }

  res.flash('success', results.join(' '));
  res.redirect('/admin/invitations');
});

router.post('/invitations/:id/resend', async (req, res) => {
  const { db, mailer, baseUrl } = req.app.locals;
  const invitation = await invitations.getInvitation(db, req.params.id);
  if (!invitation) {
    res.flash('error', 'Invitation not found.');
    return res.redirect('/admin/invitations');
  }
  if (invitation.completed_at) {
    res.flash('error', 'That invitation has already been completed.');
    return res.redirect('/admin/invitations');
  }

  const token = await invitations.refreshToken(db, invitation.id);
  const outcome = await invitations.sendInvitation(db, mailer, {
    invitationId: invitation.id,
    token,
    baseUrl,
  });

  if (outcome.sent) {
    res.flash('success', `A fresh invitation link was emailed to ${invitation.email}.`);
  } else {
    req.session.lastInviteLink = { email: invitation.email, link: outcome.link };
    res.flash('error', `Could not email ${invitation.email} (${outcome.error}). Copy the link below.`);
  }
  res.redirect('/admin/invitations');
});

router.post('/invitations/:id/revoke', async (req, res) => {
  const { db } = req.app.locals;
  await invitations.revokeInvitation(db, req.params.id);
  res.flash('success', 'Invitation cancelled.');
  res.redirect('/admin/invitations');
});

/* ---------------------------------------------------------- participants */

router.get('/participants/:id', async (req, res) => {
  const { db } = req.app.locals;
  const participant = await store.scorecardFor(db, req.params.id);
  if (!participant) {
    res.flash('error', 'Participant not found.');
    return res.redirect('/admin');
  }
  res.render('admin/participant', { title: participant.name, participant });
});

router.post('/participants/:id/attempts', async (req, res, next) => {
  const { db } = req.app.locals;
  const participant = await store.getParticipant(db, req.params.id);
  if (!participant) {
    res.flash('error', 'Participant not found.');
    return res.redirect('/admin');
  }

  try {
    await store.saveAttempt(db, {
      participantId: participant.id,
      liftId: Number(req.body.lift_id),
      attemptNo: Number(req.body.attempt_no),
      weight: Number(req.body.weight),
      successful: req.body.result === 'success',
    });
    res.flash('success', 'Attempt saved.');
  } catch (err) {
    if (!err.userFacing) return next(err);
    res.flash('error', err.message);
  }
  res.redirect(`/admin/participants/${participant.id}`);
});

router.post('/participants/:id/attempts/delete', async (req, res) => {
  const { db } = req.app.locals;
  await store.deleteAttempt(db, {
    participantId: Number(req.params.id),
    liftId: Number(req.body.lift_id),
    attemptNo: Number(req.body.attempt_no),
  });
  res.flash('success', 'Attempt removed, along with any attempts that followed it.');
  res.redirect(`/admin/participants/${Number(req.params.id)}`);
});

router.post('/participants/:id/details', async (req, res) => {
  const { db } = req.app.locals;
  const participant = await store.getParticipant(db, req.params.id);
  if (!participant) {
    res.flash('error', 'Participant not found.');
    return res.redirect('/admin');
  }

  const gender = req.body.gender === 'female' ? 'female' : 'male';
  await db.execute({
    sql: `UPDATE participants
          SET name = ?, phone = ?, gender = ?, emergency_contact_name = ?,
              emergency_contact_phone = ?, emergency_relationship = ?, notes = ?, active = ?
          WHERE id = ?`,
    args: [
      String(req.body.name || participant.name).trim().slice(0, 120),
      String(req.body.phone || '').trim().slice(0, 40),
      gender,
      String(req.body.emergency_contact_name || '').trim().slice(0, 120),
      String(req.body.emergency_contact_phone || '').trim().slice(0, 40),
      String(req.body.emergency_relationship || '').trim().slice(0, 60),
      String(req.body.notes || '').trim().slice(0, 2000),
      req.body.active ? 1 : 0,
      participant.id,
    ],
  });

  res.flash('success', 'Details updated.');
  res.redirect(`/admin/participants/${participant.id}`);
});

router.post('/participants/:id/delete', async (req, res) => {
  const { db } = req.app.locals;
  const participant = await store.getParticipant(db, req.params.id);
  if (!participant) return res.redirect('/admin');

  if (String(req.body.confirm || '').trim().toLowerCase() !== 'delete') {
    res.flash('error', 'Type DELETE to confirm removing a participant.');
    return res.redirect(`/admin/participants/${participant.id}`);
  }

  await db.execute({ sql: 'DELETE FROM participants WHERE id = ?', args: [participant.id] });
  res.flash('success', `${participant.name} was deleted, along with their scores.`);
  res.redirect('/admin');
});

/* ---------------------------------------------------------------- export */

router.get('/export.csv', async (req, res) => {
  const { db } = req.app.locals;
  const lifts = await getLifts(db);
  const rows = await store.allScorecards(db);

  const header = [
    'Name',
    'Email',
    'Phone',
    'Category',
    'Emergency contact',
    'Emergency phone',
    'Relationship',
    'Waiver signed at',
    'Active',
    ...lifts.flatMap((l) => [
      `${l.name} attempt 1`,
      `${l.name} attempt 2`,
      `${l.name} attempt 3`,
      `${l.name} best`,
    ]),
    'Total',
  ];

  const body = rows.map((row) => [
    row.name,
    row.email,
    row.phone,
    row.gender,
    row.emergency_contact_name,
    row.emergency_contact_phone,
    row.emergency_relationship,
    row.waiver_signed_at,
    row.active ? 'yes' : 'no',
    ...row.lifts.flatMap((entry) => [
      ...entry.slots.map((slot) =>
        slot ? `${formatWeight(slot.weight)} ${slot.successful ? 'made' : 'missed'}` : ''
      ),
      entry.best === null ? '' : formatWeight(entry.best),
    ]),
    formatWeight(row.total),
  ]);

  const csv = [header, ...body]
    .map((line) => line.map(csvCell).join(','))
    .join('\r\n');

  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', 'attachment; filename="participants.csv"');
  res.send('﻿' + csv);
});

function csvCell(value) {
  const text = value === null || value === undefined ? '' : String(value);
  // Stop spreadsheets from treating a leading =, +, - or @ as a formula.
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
}

/* -------------------------------------------------------------- settings */

router.get('/settings', async (req, res) => {
  const { db, mailer, baseUrl } = req.app.locals;
  res.render('admin/settings', {
    title: 'Settings',
    values: await getSettings(db),
    mailerConfigured: mailer.configured,
    mailFrom: mailer.from,
    baseUrl,
    passwordError: null,
  });
});

router.post('/settings', async (req, res) => {
  const { db } = req.app.locals;
  const unit = String(req.body.weight_unit || 'kg').trim().slice(0, 8) || 'kg';

  await setSetting(
    db,
    'competition_name',
    String(req.body.competition_name || '').trim().slice(0, 120) || DEFAULT_SETTINGS.competition_name
  );
  await setSetting(db, 'competition_tagline', String(req.body.competition_tagline || '').trim().slice(0, 300));
  await setSetting(db, 'weight_unit', unit);
  await setSetting(db, 'rules_text', String(req.body.rules_text || '').slice(0, 8000));
  await setSetting(db, 'waiver_text', String(req.body.waiver_text || '').slice(0, 20000));
  await setSetting(db, 'scoreboard_note', String(req.body.scoreboard_note || '').trim().slice(0, 500));
  await setSetting(db, 'involvement_intro', String(req.body.involvement_intro || '').trim().slice(0, 500));
  await setSetting(db, 'involvement_open', req.body.involvement_open === 'no' ? 'no' : 'yes');

  res.flash('success', 'Settings saved.');
  res.redirect('/admin/settings');
});

router.post('/account/password', async (req, res, next) => {
  const { db, mailer, baseUrl } = req.app.locals;
  try {
    if (String(req.body.new_password || '') !== String(req.body.confirm_password || '')) {
      throw new Error('The two new passwords do not match.');
    }
    await auth.changePassword(db, req.session.adminId, req.body.current_password, req.body.new_password);
  } catch (err) {
    if (err.message.includes('incorrect') || err.message.includes('password')) {
      return res.status(400).render('admin/settings', {
        title: 'Settings',
        values: await getSettings(db),
        mailerConfigured: mailer.configured,
        mailFrom: mailer.from,
        baseUrl,
        passwordError: err.message,
      });
    }
    return next(err);
  }

  res.flash('success', 'Password changed.');
  res.redirect('/admin/settings');
});

module.exports = router;
