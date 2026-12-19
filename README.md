# Lift Tracker

A personal workout log with repeatable routines, lift records and weight
trends. A tool in the [VibeTrunk](https://vibetrunk.com) hub.

In production for its owner.

## What it is now

A phone-first workout logger for one owner, installable as a web app. Home
resumes a workout in progress on this device first. Otherwise it suggests
Workout A or B, whichever didn't come last, offers the other one and a
custom workout, and remembers each preset's variant choices (such as the
dip) from history. Below that, Home counts attendance by week, month or
year, takes a quick weigh-in (weight, waist or both, one per day, swiped
away to delete, with a 7-day rolling trend over 30 days, 90 days, 6 months
or everything), and lists the finished workouts: each can be deleted, and a
custom one repeated. Choosing an exercise charts its estimated one-rep max
per workout (best seconds for holds) above that exercise's dated log. The
logger shows each exercise's PR and Previous, prefills loads from the last
time (the first A and the first B start blank), adds catalogue or custom
exercises, keeps every edit on the device through a reload, runs a rest
timer and finishes idempotently, so a retried save is never stored twice.
A local script imports a Strong export (dry run by default). Everything
runs behind email and password sign-in and a strict
Content-Security-Policy; any account but the owner's sees "No access".

## Local development

Requires Node 24, and Docker Desktop for the local Supabase stack.

```sh
npm install
npm run dev       # http://localhost:3000
npm test          # unit tests
npm run db:start  # local Supabase stack (ports 5452x), migrations applied
npm run test:db   # database tests against it
npm run test:import  # the Strong import's write path against it
npm run verify    # every check, the database tests included
npm run db:stop
```

Import a Strong export, local only, printing counts (ADR-010). The export
and the env file stay outside the repo. Run it with `node`, not through
npm, which would echo and log the paths:

```sh
node scripts/strong-import.ts <export.csv>                       # dry run in memory
node scripts/strong-import.ts <export.csv> --env <file>          # pre-flight against a database
node scripts/strong-import.ts <export.csv> --env <file> --write  # then insert the new workouts
```

The env file sets `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `IMPORT_EMAIL`
and `IMPORT_PASSWORD` for the owner's account. A rerun skips what is stored.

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
