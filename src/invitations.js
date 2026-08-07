'use strict';

const { newToken, hashToken } = require('./auth');
const { getSetting, toId } = require('./db');
const { invitationEmail } = require('./mailer');

const DEFAULT_TTL_DAYS = 30;

function isValidEmail(value) {
  const email = String(value || '').trim();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254;
}

/** Creates an invitation and returns it with the one-time token (stored hashed). */
async function createInvitation(db, { email, name = '', ttlDays = DEFAULT_TTL_DAYS }) {
  const cleanEmail = String(email || '').trim();
  if (!isValidEmail(cleanEmail)) {
    const err = new Error('Enter a valid email address.');
    err.userFacing = true;
    throw err;
  }

  const token = newToken();
  const res = await db.execute({
    sql: `INSERT INTO invitations (email, name, token_hash, expires_at)
          VALUES (?, ?, ?, datetime('now', ?))`,
    args: [cleanEmail, String(name || '').trim(), hashToken(token), `+${Number(ttlDays)} days`],
  });

  return { id: toId(res.lastInsertRowid), email: cleanEmail, name, token };
}

async function listInvitations(db) {
  const res = await db.execute(
    `SELECT i.*, p.name AS participant_name
     FROM invitations i
     LEFT JOIN participants p ON p.id = i.participant_id
     ORDER BY i.created_at DESC, i.id DESC`
  );
  return res.rows.map((r) => ({ ...r }));
}

async function getInvitation(db, id) {
  const res = await db.execute({ sql: 'SELECT * FROM invitations WHERE id = ?', args: [Number(id)] });
  return res.rows[0] ? { ...res.rows[0] } : null;
}

/** Looks up an invitation by its raw token and reports why it is unusable. */
async function findByToken(db, token) {
  if (!token) return { invitation: null, reason: 'not_found' };
  const res = await db.execute({
    sql: 'SELECT * FROM invitations WHERE token_hash = ?',
    args: [hashToken(token)],
  });
  const invitation = res.rows[0] ? { ...res.rows[0] } : null;
  if (!invitation) return { invitation: null, reason: 'not_found' };
  if (invitation.revoked_at) return { invitation, reason: 'revoked' };
  if (invitation.completed_at) return { invitation, reason: 'completed' };
  const expiredRes = await db.execute({
    sql: "SELECT datetime('now') > ? AS expired",
    args: [invitation.expires_at],
  });
  if (expiredRes.rows[0].expired) return { invitation, reason: 'expired' };
  return { invitation, reason: null };
}

async function revokeInvitation(db, id) {
  await db.execute({
    sql: "UPDATE invitations SET revoked_at = datetime('now') WHERE id = ? AND completed_at IS NULL",
    args: [Number(id)],
  });
}

/** Replaces an invitation's token so a fresh link can be sent. */
async function refreshToken(db, id, ttlDays = DEFAULT_TTL_DAYS) {
  const token = newToken();
  await db.execute({
    sql: `UPDATE invitations
          SET token_hash = ?, expires_at = datetime('now', ?), revoked_at = NULL,
              send_error = NULL
          WHERE id = ?`,
    args: [hashToken(token), `+${Number(ttlDays)} days`, Number(id)],
  });
  return token;
}

async function markSent(db, id, error) {
  if (error) {
    await db.execute({
      sql: 'UPDATE invitations SET send_error = ? WHERE id = ?',
      args: [String(error), Number(id)],
    });
  } else {
    await db.execute({
      sql: "UPDATE invitations SET sent_at = datetime('now'), send_error = NULL WHERE id = ?",
      args: [Number(id)],
    });
  }
}

async function markCompleted(db, id, participantId) {
  await db.execute({
    sql: "UPDATE invitations SET completed_at = datetime('now'), participant_id = ? WHERE id = ?",
    args: [Number(participantId), Number(id)],
  });
}

function registrationLink(baseUrl, token) {
  return `${String(baseUrl).replace(/\/+$/, '')}/register/${token}`;
}

/**
 * Sends (or attempts to send) an invitation email, recording the outcome.
 * Never throws: a failed send leaves a copyable link in the admin UI.
 */
async function sendInvitation(db, mailer, { invitationId, token, baseUrl }) {
  const invitation = await getInvitation(db, invitationId);
  if (!invitation) throw new Error('Invitation not found.');

  const link = registrationLink(baseUrl, token);
  const competitionName = await getSetting(db, 'competition_name');
  const { text, html } = invitationEmail({
    competitionName,
    recipientName: invitation.name,
    link,
    expiresAt: invitation.expires_at,
    rulesText: await getSetting(db, 'rules_text'),
  });

  if (!mailer.configured) {
    await markSent(db, invitationId, 'SMTP is not configured — send the link below by hand.');
    return { sent: false, link, error: 'SMTP is not configured.' };
  }

  try {
    await mailer.send({
      to: invitation.email,
      subject: `You're invited: ${competitionName}`,
      text,
      html,
    });
    await markSent(db, invitationId, null);
    return { sent: true, link };
  } catch (err) {
    await markSent(db, invitationId, err.message);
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
