# Lift Tracker

A personal workout log with repeatable routines, lift records and weight
trends. A tool in the [VibeTrunk](https://vibetrunk.com) hub.

Not live yet.

## What it is now

An app shell behind a strict, per-request Content-Security-Policy, plus the
agent-safety and secret-hygiene layer. Email and password sign-in works; the
owner sees an empty app, and any other account sees "No access". The
database schema (`supabase/migrations/`) holds workouts and weigh-ins, but
no screen writes them yet. Under the hood, the workout model is in place,
tested but not wired to any screen: the exercise catalogue and routines A
and B (`src/domain/`), Previous, records, attendance, the weight trend and
finish checks, and a dry run of the Strong import (`src/import/`). The app
has one user, its owner.

## Local development

Requires Node 24, and Docker Desktop for the local Supabase stack.

```sh
npm install
npm run dev       # http://localhost:3000
npm test          # unit tests
npm run db:start  # local Supabase stack (ports 5452x), migrations applied
npm run test:db   # database tests against it
npm run verify    # every check, the database tests included
npm run db:stop
```

Dry run of a Strong export, local only, printing counts:
`npm run import:strong -- <path to the export CSV>`. The export stays
outside the repo.

Supabase settings go in `.env.local` (ignored); `.env.example` shows the
shape. Without them the app renders and says sign-in isn't available. To
sign in locally, run `npx supabase start` (Studio included, at
`http://127.0.0.1:54523`), put the URL and publishable key from
`npx supabase status` in `.env.development.local` (ignored; `next dev` reads
it before `.env.local`), add a made-up user in Studio, and add its id to
`lift_tracker.allowed_users` in Studio's SQL editor.

## More

- [`AGENTS.md`](AGENTS.md): instructions for agents and contributors.
- [`docs/decisions.md`](docs/decisions.md): the rules and why.
- [`SECURITY.md`](SECURITY.md): reporting a problem.
