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

- Node.js 20+
- No external database required — data is stored in a local SQLite file.

## Setup

```bash
npm install
cp .env.example .env
# edit .env — at minimum set SESSION_SECRET
npm start
```

Then open `http://localhost:3000/admin/setup` once to create your organiser account (or set
`ADMIN_USERNAME` / `ADMIN_PASSWORD` in `.env` to have it created automatically on first boot).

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

Everything lives in one SQLite file (`DATABASE_FILE`, default `./data/competition.db`). Back it up
by copying that file (and its `-wal`/`-shm` companions if present) while the app isn't mid-write,
or use `sqlite3 data/competition.db ".backup backup.db"`.
