# Fitness Comp — CrossFit Total Competition Manager

Runs a small weightlifting competition end to end:

- **Invitations** — organisers email a personal registration link to each entrant.
- **Registration** — entrants fill in their details, emergency contact, and sign a waiver.
- **Scoring** — organisers record each of the 3 attempts at Back Squat, Shoulder Press and
  Deadlift. The app enforces the CrossFit Total attempt rules (weight can't decrease, and must
  increase after a successful attempt) and totals the best successful attempt per lift.
- **Public scoreboard** — a no-login page showing the top 3 men and top 3 women, plus full
  standings. Safe to share with anyone.
- **Getting Involved** — a second, separate public form for people who want to help out on the
  day (170KM Bike, 100KM Row, Kettlebell Relay, or general help) rather than compete. These
  sign-ups are entirely separate from competition entrants and are managed on their own admin
  page.

Everything under `/admin` is behind a username/password login. Everything else (`/`, `/rules`,
`/getting-involved`, `/register/:token`) is public.

## Requirements

- Node.js 20.19+
- A database: either a local SQLite file (zero setup, for local dev or a traditional host) or a
  [Turso](https://turso.tech) database (for serverless hosts like Vercel — see below). Both are
  spoken by the same `@libsql/client` driver, so no code changes are needed to switch.

## Setup (local dev, or a traditional host like Railway/Render/Fly.io)

```bash
npm install
cp .env.example .env
# edit .env — at minimum set SESSION_SECRET and SETUP_TOKEN
npm start
```

Then open `http://localhost:3000/admin/setup` once to create your organiser account. It asks for
the `SETUP_TOKEN` you chose (at least 16 characters), so nobody else can get there first. (Or set
`ADMIN_USERNAME` / `ADMIN_PASSWORD` in `.env` to have it created automatically on first boot).

This mode stores everything in a local SQLite file (`DATABASE_FILE`, default
`./data/competition.db`) and needs a host with persistent disk and a long-running Node process —
Railway, Render and Fly.io all work with no code changes.

## Deploying to Vercel

Vercel's serverless functions have no persistent disk, so the app instead talks to a
[Turso](https://turso.tech) database (SQLite-compatible, same driver, so nothing else changes).

1. **Import this repo into Vercel** ([vercel.com/new](https://vercel.com/new)). Framework preset
   "Other"; no build command or output directory is needed — `vercel.json` routes every request
   to `api/index.js`, which wraps the same Express app used locally.
2. **Add the Turso database.** In the project, go to **Storage → Browse Marketplace → Turso** and
   create a database connected to this project. Vercel injects `TURSO_DATABASE_URL` and
   `TURSO_AUTH_TOKEN` for you — no Turso account or CLI needed, and billing stays with Vercel.
   (If you would rather run the CLI: `turso db create fitness-comp`, then
   `turso db show fitness-comp --url` and `turso db tokens create fitness-comp`, and set the two
   variables by hand.)
3. **Add `SESSION_SECRET`** under **Settings → Environment Variables** — a long random string:
   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```
   Optionally also `SMTP_HOST` / `SMTP_USER` / `SMTP_PASS` / `MAIL_FROM` to send invitation
   emails automatically. For the first admin account, add `SETUP_TOKEN` (at least 16 characters,
   which `/admin/setup` asks for) or seed one with `ADMIN_USERNAME` / `ADMIN_PASSWORD`.
4. **Check the environment scope.** Vercel scopes each variable to Production, Preview and
   Development separately. Tick every environment you intend to open, or a preview deployment
   will start up with nothing set.
5. **Redeploy.** Environment variables only apply to deployments created after they were added —
   an existing deployment will not pick them up. Then visit `/admin/setup` to create your
   organiser account (unless you seeded one via `ADMIN_USERNAME`/`ADMIN_PASSWORD`).

`BASE_URL` is optional on Vercel: the app derives its public origin from the URL Vercel provides,
so invitation links are correct without configuration. Set `BASE_URL` only for a custom domain.
Cookies are automatically marked `Secure` and Vercel's proxy headers are trusted when
`process.env.VERCEL` is set.

**If something is misconfigured**, the site says it could not start and the cause, including any
missing variable, is in the function's logs on Vercel.

## Sending invitations

Go to **Admin → Invitations**, enter one or more email addresses (one per line, or comma
separated), and send. If you haven't configured SMTP, the invite link is still created — copy it
from the page and send it yourself (email, text, WhatsApp, whatever works).

To send real emails automatically, set `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS` (and `MAIL_FROM`) in
`.env`. Most providers (Gmail, Outlook, SendGrid, Mailgun, etc.) offer SMTP credentials.

## Recording scores

Open a participant from the dashboard. For each lift, enter the attempt number, weight, and
whether it was made or missed. The app rejects an attempt that breaks the competition rules (e.g.
lowering the weight after a successful lift) and explains why.

## The public scoreboard

`/` is the scoreboard — top 3 per category plus full standings — and needs no login. There's also
a JSON feed at `/scoreboard.json` if you want to drive a TV display or overlay yourself.

## Getting Involved

`/getting-involved` is a second public form, separate from competition registration, for people
who want to take part in the wider day without competing (or help run it). Sign-ups are managed
under **Admin → Getting Involved**, with their own status tracking, notes, and CSV export —
kept apart from competition participants and scores.

## Configuration

All text (competition name, rules, waiver, weight unit, Getting Involved intro) is editable from
**Admin → Settings** — no code changes needed to run a different competition.

## Tests

```bash
npm test
```

Covers the scoring engine (attempt validation, totals, ranking/ties) and the data layer.

## Data & backups

**Local SQLite mode**: everything lives in one file (`DATABASE_FILE`, default
`./data/competition.db`). Back it up by copying that file (and its `-wal`/`-shm` companions if
present) while the app isn't mid-write, or use `sqlite3 data/competition.db ".backup backup.db"`.

**Turso mode**: use `turso db shell fitness-comp .dump > backup.sql` or the Turso dashboard's
built-in backup/branching features.
