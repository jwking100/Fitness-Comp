'use strict';

const nodemailer = require('nodemailer');

/**
 * Builds a mail transport from the environment.
 *
 * With no SMTP_HOST configured the app still works: invitations are created
 * and the link is shown in the admin UI (and logged) so it can be sent by hand.
 */
function createMailer(env = process.env, logger = console) {
  const from = env.MAIL_FROM || env.SMTP_USER || 'no-reply@localhost';

  if (!env.SMTP_HOST) {
    return {
      configured: false,
      from,
      async send({ to, subject }) {
        logger.warn(
          `[mail] SMTP is not configured — not sending "${subject}" to ${to}. ` +
            'Copy the invitation link from the admin page instead.'
        );
        return { skipped: true };
      },
      async verify() {
        return { ok: false, error: 'SMTP_HOST is not set.' };
      },
    };
  }

  const port = Number(env.SMTP_PORT || 587);
  const transport = nodemailer.createTransport({
    host: env.SMTP_HOST,
    port,
    // Port 465 is implicit TLS; everything else starts plain and upgrades.
    secure: env.SMTP_SECURE ? env.SMTP_SECURE === 'true' : port === 465,
    auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
  });

  return {
    configured: true,
    from,
    async send({ to, subject, text, html }) {
      return transport.sendMail({ from, to, subject, text, html });
    },
    async verify() {
      try {
        await transport.verify();
        return { ok: true };
      } catch (err) {
        return { ok: false, error: err.message };
      }
    },
  };
}

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** The invitation email: a short note and a link to the registration form. */
function invitationEmail({ competitionName, recipientName, link, expiresAt, rulesText }) {
  const greeting = recipientName ? `Hi ${recipientName},` : 'Hi,';
  const rules = String(rulesText || '').trim();

  const text = [
    greeting,
    '',
    `You have been invited to take part in ${competitionName}.`,
    '',
    'Please complete your registration and sign the waiver here:',
    link,
    '',
    `This link is personal to you and expires on ${expiresAt}.`,
    rules ? '' : null,
    rules ? 'The rules:' : null,
    rules || null,
    '',
    'See you there!',
  ]
    .filter((line) => line !== null)
    .join('\n');

  const rulesHtml = rules
    ? `<p style="margin:24px 0 8px;font-weight:600;color:#0f172a;">The rules</p>
       <p style="margin:0;color:#475569;white-space:pre-line;">${escapeHtml(rules)}</p>`
    : '';

  const html = `
  <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;background:#f1f5f9;padding:32px 16px;">
    <div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:12px;padding:32px;">
      <h1 style="margin:0 0 16px;font-size:22px;color:#0f172a;">${escapeHtml(competitionName)}</h1>
      <p style="margin:0 0 16px;color:#334155;">${escapeHtml(greeting)}</p>
      <p style="margin:0 0 24px;color:#334155;">
        You have been invited to take part in ${escapeHtml(competitionName)}. Please complete your
        registration and sign the waiver using the button below.
      </p>
      <p style="margin:0 0 24px;">
        <a href="${escapeHtml(link)}"
           style="display:inline-block;background:#0f172a;color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:8px;font-weight:600;">
          Complete my registration
        </a>
      </p>
      <p style="margin:0 0 8px;color:#64748b;font-size:13px;">
        Or paste this link into your browser:<br>
        <a href="${escapeHtml(link)}" style="color:#2563eb;word-break:break-all;">${escapeHtml(link)}</a>
      </p>
      <p style="margin:16px 0 0;color:#64748b;font-size:13px;">
        This link is personal to you and expires on ${escapeHtml(expiresAt)}.
      </p>
      ${rulesHtml}
    </div>
  </div>`;

  return { text, html };
}

module.exports = { createMailer, invitationEmail, escapeHtml };
