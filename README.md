# Lift Tracker

A personal workout log with repeatable routines, lift records and weight
trends. A tool in the [VibeTrunk](https://vibetrunk.com) hub.

In production for its owner.

## What it is now

A phone-first workout logger for one owner, installable as a web app, split
into three top-level screens (`Home`, `History`, `Weight`, as tabs at the
bottom), with a live-only Settings page (`/settings`) behind the icon on Home
and a routine editor (`/routines`). Home (`/`) shows the date and this week's
workouts, and resumes a workout in progress on this device first; otherwise
the next routine in the owner's configured rotation stands large, with its
exercises, when it was last done and `Start`. The other routines and a custom
workout are one line each, and a tap puts one in its place. A tap on an
exercise with variants (such as the dip) takes the next one, and the last
choice is remembered from history.
`/routines` creates, edits, reorders, toggles rotation on, resets
(for built-in A and B), or deletes stored routine templates (exercises,
variants, sets, optional targets and rest, with catalogue or custom
exercises) without touching active drafts or past finished workouts. History
(`/history`) counts attendance by week, month, year or a 52-week daily
heatmap, charts weekly working-set volume by primary muscle group (`This
week`, `Last week`, `4w avg`), and lists finished workouts with
duration (omitted on zero-length Strong imports), working sets, a star on
each new PR and, for presets, what changed since the previous session of the
same routine: each can be deleted, those logged here can be edited (title,
note, exercises and sets), custom sessions can be repeated, and choosing an
exercise (grouped by routine, shared routines or other) charts its estimated
one-rep max per workout (best reps or added load for bodyweight lifts, best
seconds for holds) above a dated log linking back to each full session. A
quiet `Monthly report` link near the top of History opens an on-demand report
(`/history/report?month=YYYY-MM`) summarizing workouts, active days, working
sets, PR highlights, improved lifts, less frequent or absent regular
exercises, and mean weight and waist against the preceding month (labelling
the current month `In progress`). Weight (`/weight`) takes
a weigh-in for today or another day (weight, waist or both, one per day, blank
fields kept, or clear one field when both are stored), and below it shows the
trend of the weight (7-day rolling average) or the waist over 30 days, 90 days,
6 months or everything, and every weigh-in, swiped to delete. Settings copies
or downloads an AI-ready Markdown digest (30 days, 90 days or all history),
downloads a full JSON backup (routines, workouts and
weigh-ins), leads to the routines and signs out. The logger (`/workout`) marks
the set to do next and shows each exercise's PR and Previous (plus
a terse advisory progression cue such as `Try 22 kg` or `Try +5 s` when every
working set last time hit the top of the target range), prefills loads from
the last time (each routine's first prescribed session starts blank), adds
catalogue or custom exercises, moves them up or down, replaces one in place
for that day only, keeps every edit on the device through a reload, runs rest
and timed-hold timers and finishes idempotently, so a retried save is never
stored twice and an unconfirmed one stays locked until the server answers.
Home then shows the duration, sets and PRs, linking to the session, and when
a preset gained exercises or working sets it offers to update that routine
(with one-tap Undo). A local script imports a Strong
export (dry run by default). Everything runs behind email and password sign-in
and a strict Content-Security-Policy; any account but the owner's sees "No
access", and signing out hides every open page of that session at once, even
without signal. Without signal the installed app still opens: Home and the
logger work from a copy on the phone, made each time Home loads, and a
finished workout waits there until `Try again` reaches the server. History,
Monthly report, Weight, Settings and Routines need a connection. If the browser refuses
to store a sign-out, the other open tabs hide at their next clear answer from
the server.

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
