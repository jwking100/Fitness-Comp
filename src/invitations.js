'use strict';

const { newToken, hashToken } = require('./auth');
const { getSetting } = require('./db');
const { invitationEmail } = require('./mailer');

const DEFAULT_TTL_DAYS = 30;

function isValidEmail(value) {
  const email = String(value || '').trim();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254;
}

/** Creates an invitation and returns it with the one-time token (stored hashed). */
function createInvitation(db, { email, name = '', ttlDays = DEFAULT_TTL_DAYS }) {
  const cleanEmail = String(email || '').trim();
  if (!isValidEmail(cleanEmail)) {
    const err = new Error('Enter a valid email address.');
    err.userFacing = true;
    throw err;
  }

  const token = newToken();
  const info = db
    .prepare(
      `INSERT INTO invitations (email, name, token_hash, expires_at)
       VALUES (?, ?, ?, datetime('now', ?))`
    )
    .run(cleanEmail, String(name || '').trim(), hashToken(token), `+${Number(ttlDays)} days`);

  return { id: Number(info.lastInsertRowid), email: cleanEmail, name, token };
}

function listInvitations(db) {
  return db
    .prepare(
      `SELECT i.*, p.name AS participant_name
       FROM invitations i
       LEFT JOIN participants p ON p.id = i.participant_id
       ORDER BY i.created_at DESC, i.id DESC`
    )
    .all();
}

function getInvitation(db, id) {
  return db.prepare('SELECT * FROM invitations WHERE id = ?').get(id) || null;
}

/** Looks up an invitation by its raw token and reports why it is unusable. */
function findByToken(db, token) {
  if (!token) return { invitation: null, reason: 'not_found' };
  const invitation = db
    .prepare('SELECT * FROM invitations WHERE token_hash = ?')
    .get(hashToken(token));
  if (!invitation) return { invitation: null, reason: 'not_found' };
  if (invitation.revoked_at) return { invitation, reason: 'revoked' };
  if (invitation.completed_at) return { invitation, reason: 'completed' };
  const expired = db
    .prepare("SELECT datetime('now') > ? AS expired")
    .get(invitation.expires_at).expired;
  if (expired) return { invitation, reason: 'expired' };
  return { invitation, reason: null };
}

function revokeInvitation(db, id) {
  db.prepare("UPDATE invitations SET revoked_at = datetime('now') WHERE id = ? AND completed_at IS NULL").run(id);
}

/** Replaces an invitation's token so a fresh link can be sent. */
function refreshToken(db, id, ttlDays = DEFAULT_TTL_DAYS) {
  const token = newToken();
  db.prepare(
    `UPDATE invitations
     SET token_hash = ?, expires_at = datetime('now', ?), revoked_at = NULL,
         send_error = NULL
     WHERE id = ?`
  ).run(hashToken(token), `+${Number(ttlDays)} days`, id);
  return token;
}

function markSent(db, id, error) {
  if (error) {
    db.prepare('UPDATE invitations SET send_error = ? WHERE id = ?').run(String(error), id);
  } else {
    db.prepare("UPDATE invitations SET sent_at = datetime('now'), send_error = NULL WHERE id = ?").run(id);
  }
}

function markCompleted(db, id, participantId) {
  db.prepare(
    "UPDATE invitations SET completed_at = datetime('now'), participant_id = ? WHERE id = ?"
  ).run(participantId, id);
}

function registrationLink(baseUrl, token) {
  return `${String(baseUrl).replace(/\/+$/, '')}/register/${token}`;
}

/**
 * Sends (or attempts to send) an invitation email, recording the outcome.
 * Never throws: a failed send leaves a copyable link in the admin UI.
 */
async function sendInvitation(db, mailer, { invitationId, token, baseUrl }) {
  const invitation = getInvitation(db, invitationId);
  if (!invitation) throw new Error('Invitation not found.');

  const link = registrationLink(baseUrl, token);
  const competitionName = getSetting(db, 'competition_name');
  const { text, html } = invitationEmail({
    competitionName,
    recipientName: invitation.name,
    link,
    expiresAt: invitation.expires_at,
    rulesText: getSetting(db, 'rules_text'),
  });

  if (!mailer.configured) {
    markSent(db, invitationId, 'SMTP is not configured — send the link below by hand.');
    return { sent: false, link, error: 'SMTP is not configured.' };
  }

  try {
    await mailer.send({
      to: invitation.email,
      subject: `You're invited: ${competitionName}`,
      text,
      html,
    });
    markSent(db, invitationId, null);
    return { sent: true, link };
  } catch (err) {
    markSent(db, invitationId, err.message);
    return { sent: false, link, error: err.message };
  }
}

module.exports = {
  DEFAULT_TTL_DAYS,
  isValidEmail,
  createInvitation,
  listInvitations,
  getInvitation,
  findByToken,
  revokeInvitation,
  refreshToken,
  markSent,
  markCompleted,
  registrationLink,
  sendInvitation,
};
