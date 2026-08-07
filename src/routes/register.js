'use strict';

const express = require('express');
const { getSetting, toId } = require('../db');
const { findByToken, isValidEmail } = require('../invitations');
const { findParticipantByEmail } = require('../store');

const router = express.Router();

const REASONS = {
  not_found: 'That registration link is not valid. Please ask the organiser for a new one.',
  expired: 'That registration link has expired. Please ask the organiser for a new one.',
  revoked: 'That registration link has been cancelled. Please ask the organiser for a new one.',
  completed: 'That registration has already been completed. Nothing more to do!',
};

function clientIp(req) {
  return String(req.ip || req.socket.remoteAddress || '').slice(0, 45);
}

/** Trims and length-caps a submitted field. */
function field(body, name, max = 120) {
  return String(body[name] == null ? '' : body[name])
    .trim()
    .slice(0, max);
}

function validate(form) {
  const errors = {};
  if (!form.name) errors.name = 'Enter your full name.';
  if (!isValidEmail(form.email)) errors.email = 'Enter a valid email address.';
  if (!form.phone) errors.phone = 'Enter a telephone number.';
  else if (!/^[+()\d\s.-]{6,}$/.test(form.phone)) errors.phone = 'Enter a valid telephone number.';
  if (form.gender !== 'male' && form.gender !== 'female') {
    errors.gender = 'Choose a category.';
  }
  if (!form.emergency_contact_name) errors.emergency_contact_name = 'Enter an emergency contact.';
  if (!form.emergency_contact_phone) {
    errors.emergency_contact_phone = 'Enter a number for your emergency contact.';
  } else if (!/^[+()\d\s.-]{6,}$/.test(form.emergency_contact_phone)) {
    errors.emergency_contact_phone = 'Enter a valid telephone number.';
  }
  if (!form.agree) errors.agree = 'You must agree to the waiver to take part.';
  if (!form.waiver_signature) {
    errors.waiver_signature = 'Type your full name to sign.';
  } else if (
    form.name &&
    form.waiver_signature.toLowerCase().replace(/\s+/g, ' ') !==
      form.name.toLowerCase().replace(/\s+/g, ' ')
  ) {
    errors.waiver_signature = 'Your signature must match the full name you entered above.';
  }
  return errors;
}

router.get('/:token', async (req, res) => {
  const { db } = req.app.locals;
  const { invitation, reason } = await findByToken(db, req.params.token);

  if (reason) {
    return res.status(reason === 'completed' ? 200 : 410).render('register-closed', {
      title: 'Registration',
      message: REASONS[reason],
      completed: reason === 'completed',
    });
  }

  res.render('register', {
    title: 'Registration',
    token: req.params.token,
    waiverText: await getSetting(db, 'waiver_text'),
    rulesText: await getSetting(db, 'rules_text'),
    form: { name: invitation.name, email: invitation.email },
    errors: {},
  });
});

router.post('/:token', async (req, res, next) => {
  const { db } = req.app.locals;
  const { invitation, reason } = await findByToken(db, req.params.token);

  if (reason) {
    return res.status(reason === 'completed' ? 200 : 410).render('register-closed', {
      title: 'Registration',
      message: REASONS[reason],
      completed: reason === 'completed',
    });
  }

  const form = {
    name: field(req.body, 'name'),
    email: field(req.body, 'email', 254),
    phone: field(req.body, 'phone', 40),
    gender: field(req.body, 'gender', 10),
    emergency_contact_name: field(req.body, 'emergency_contact_name'),
    emergency_contact_phone: field(req.body, 'emergency_contact_phone', 40),
    emergency_relationship: field(req.body, 'emergency_relationship', 60),
    waiver_signature: field(req.body, 'waiver_signature'),
    agree: !!req.body.agree,
  };

  const errors = validate(form);

  if (!errors.email && (await findParticipantByEmail(db, form.email))) {
    errors.email = 'Someone is already registered with that email address.';
  }

  const waiverText = await getSetting(db, 'waiver_text');

  if (Object.keys(errors).length > 0) {
    return res.status(400).render('register', {
      title: 'Registration',
      token: req.params.token,
      waiverText,
      rulesText: await getSetting(db, 'rules_text'),
      form,
      errors,
    });
  }

  let participantId;
  const tx = await db.transaction('write');
  try {
    const info = await tx.execute({
      sql: `INSERT INTO participants
              (name, email, phone, gender, emergency_contact_name, emergency_contact_phone,
               emergency_relationship, waiver_signature, waiver_text, waiver_signed_at, waiver_signed_ip)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), ?)`,
      args: [
        form.name,
        form.email,
        form.phone,
        form.gender,
        form.emergency_contact_name,
        form.emergency_contact_phone,
        form.emergency_relationship,
        form.waiver_signature,
        waiverText,
        clientIp(req),
      ],
    });
    participantId = toId(info.lastInsertRowid);
    await tx.execute({
      sql: "UPDATE invitations SET completed_at = datetime('now'), participant_id = ? WHERE id = ?",
      args: [participantId, invitation.id],
    });
    await tx.commit();
  } catch (err) {
    tx.close();
    if (String(err.message).includes('UNIQUE')) {
      return res.status(400).render('register', {
        title: 'Registration',
        token: req.params.token,
        waiverText,
        rulesText: await getSetting(db, 'rules_text'),
        form,
        errors: { email: 'Someone is already registered with that email address.' },
      });
    }
    return next(err);
  }
  tx.close();

  res.render('register-done', {
    title: 'You are registered',
    name: form.name,
    participantId,
  });
});

module.exports = router;
