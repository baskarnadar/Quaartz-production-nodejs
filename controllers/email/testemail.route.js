// controllers/email/testemail.route.js
// One route to check that SMTP (Office 365) can actually deliver mail.
//
//   Browser:  http://localhost:3000/api/testemail?to=you@example.com
//   Postman:  POST http://localhost:3000/api/testemail   { "to": "you@example.com" }
//
// If "to" is left out, it sends to CONTACT_NOTIFICATION_EMAIL (or SMTP_USER).
// When NODE_ENV=production the route is locked: set TEST_EMAIL_KEY in .env and
// pass it as ?key=... or the "x-test-key" header, otherwise it answers 403.

const express = require('express');
const router = express.Router();
const { transporter, resolveFrom } = require('../services/emailservice');

router.all('/', async (req, res) => {
  const input = { ...(req.query || {}), ...(req.body || {}) };

  // --- lock it down on production ---------------------------------------
  if (String(process.env.NODE_ENV).toLowerCase() === 'production') {
    const key = String(process.env.TEST_EMAIL_KEY || '');
    const given = String(req.get('x-test-key') || input.key || '');
    if (!key || given !== key) {
      return res.status(403).json({ success: false, message: 'Test email route is disabled.' });
    }
  }

  const to = String(
    input.to || process.env.CONTACT_NOTIFICATION_EMAIL || process.env.SMTP_USER || ''
  ).trim();

  if (!to || !to.includes('@')) {
    return res.status(400).json({ success: false, message: 'Pass a valid "to" email address.' });
  }

  const from = resolveFrom();
  const config = {
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: String(process.env.SMTP_SECURE || 'false').toLowerCase() === 'true',
    user: process.env.SMTP_USER,
    passwordSet: Boolean(process.env.SMTP_PASS || process.env.SMTP_PASSWORD),
    from,
    to,
  };

  // --- step 0: is there a password at all? ------------------------------
  // Without one, nodemailer skips login and Office 365 answers 530 5.7.57.
  if (!config.passwordSet) {
    return res.status(500).json({
      success: false,
      step: 'config',
      message: 'SMTP password is missing (SMTP_PASSWORD / SMTP_PASS is empty).',
      hint:
        'Locally: add SMTP_PASSWORD to .env. On the server: check the pm2 log for the 🔑 / ❌ SSM line - ' +
        'the password did not load from Parameter Store.',
      config,
    });
  }

  // --- step 1: can we log in? --------------------------------------------
  try {
    await transporter.verify();
  } catch (err) {
    return res.status(500).json({
      success: false,
      step: 'login',
      message: err.message,
      code: err.code,
      response: err.response,
      hint: hintFor(err),
      config,
    });
  }

  // --- step 2: send ------------------------------------------------------
  try {
    const sentAt = new Date().toISOString();
    const info = await transporter.sendMail({
      from,
      to,
      subject: `Sigma Paints SMTP test - ${sentAt}`,
      text: `This is a test email from the Sigma Paints API.\n\nServer: ${config.host}:${config.port}\nSent as: ${config.user}\nTime: ${sentAt}`,
      html: `<p>This is a test email from the <b>Sigma Paints API</b>.</p>
             <p>Server: ${config.host}:${config.port}<br>Sent as: ${config.user}<br>Time: ${sentAt}</p>`,
    });

    return res.json({
      success: true,
      message: `Email sent to ${to}`,
      messageId: info.messageId,
      accepted: info.accepted,
      rejected: info.rejected,
      response: info.response,
      config,
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      step: 'send',
      message: err.message,
      code: err.code,
      response: err.response,
      hint: hintFor(err),
      config,
    });
  }
});

// Plain-English hints for the usual Office 365 errors.
function hintFor(err) {
  const text = `${err?.response || ''} ${err?.message || ''}`;
  if (/5\.7\.139|SmtpClientAuthentication is disabled/i.test(text))
    return 'SMTP AUTH is off for this mailbox. In M365 admin: Users > testsmtp > Mail > Manage email apps > tick "Authenticated SMTP".';
  if (/5\.7\.57|Client not authenticated/i.test(text))
    return 'The app did not log in - the SMTP password is missing or empty.';
  if (/535|5\.7\.3|Authentication unsuccessful/i.test(text))
    return 'Wrong user/password, or MFA / Security defaults is blocking password sign-in for this account.';
  if (/5\.7\.30|Basic authentication is not supported/i.test(text))
    return 'Basic auth is disabled on the tenant. The admin must re-enable SMTP AUTH basic auth, or the app must move to OAuth2.';
  if (/SendAsDenied|5\.7\.60/i.test(text))
    return 'The "from" address is not the logged-in mailbox. Set SMTP_FROM_EMAIL to the SMTP_USER address, or grant Send As.';
  if (/ETIMEDOUT|ECONNREFUSED|ESOCKET|ECONNECTION/i.test(text))
    return 'Cannot reach the SMTP server. Check SMTP_HOST/SMTP_PORT and that port 587 is not blocked by the firewall.';
  return undefined;
}

module.exports = router;
