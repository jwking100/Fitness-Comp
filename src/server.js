'use strict';

require('dotenv').config();

const { buildApp } = require('./init');

const PORT = Number(process.env.PORT || 3000);

buildApp()
  .then(({ app, db, mailer, baseUrl }) => {
    const server = app.listen(PORT, () => {
      console.log(`\n  ${'='.repeat(52)}`);
      console.log(`  Fitness competition manager running on port ${PORT}`);
      console.log(`  ${'='.repeat(52)}`);
      console.log(`  Public scoreboard : ${baseUrl}/`);
      console.log(`  Admin             : ${baseUrl}/admin`);
      console.log(
        `  Database          : ${process.env.TURSO_DATABASE_URL ? 'Turso (remote)' : process.env.DATABASE_FILE || './data/competition.db'}`
      );
      console.log(
        `  Email             : ${mailer.configured ? `SMTP via ${process.env.SMTP_HOST}` : 'not configured (copy invite links by hand)'}`
      );
      console.log(`\n  If no admin exists yet, set SETUP_TOKEN and open ${baseUrl}/admin/setup to create one.`);
      console.log('');
    });

    function shutdown(signal) {
      console.log(`\n${signal} received, shutting down.`);
      server.close(() => {
        db.close();
        process.exit(0);
      });
    }

    process.on('SIGINT', () => shutdown('SIGINT'));
    process.on('SIGTERM', () => shutdown('SIGTERM'));
  })
  .catch((err) => {
    console.error('Failed to start:', err);
    process.exit(1);
  });
