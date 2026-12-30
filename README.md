# Lift Tracker

A personal workout log with repeatable routines, lift records and weight
trends. A tool in the [VibeTrunk](https://vibetrunk.com) hub.

In production for its owner.

## What it is now

A phone-first workout logger for one owner, installable as a web app, split
into four top-level screens (`Home`, `History`, `Progress`, `Weight`, as tabs
at the bottom), with a live-only Settings page (`/settings`) behind the icon
on Home that lists the owner's routines alongside Export and Sign out, and a
single-routine editor (`/routines?key=`). Home (`/`) shows the date and a
7-day dated punchcard of this week's workouts, and resumes a workout in
progress on this device first; otherwise a horizontal rotation rail sits above
the previewed routine (rotating routines in canonical order connected by
arrows, off-rotation routines after a divider, and a dashed `+` Custom tile
pinned on the right, with a red top bar on the next routine). Each exercise
shows its pictogram, set-blocks (`■` planned, `□` optional) and target, with
2-option short variants as inline switches (`Machine | BW`,
`Standing | Leg-press`) and 3+ or longer variants in a native picker,
remembering the last choice from history, and a bottom-pinned `Start` bar.
Settings lists each routine with its place
in the rotation (blank outside it), `+ New routine`, default restore and
unreadable-row repair, while `/routines?key=` edits one routine at a time
(one exercise open at a time, sticky `←` and `Save`, unsaved-changes prompt on
leaving, immediate rotation-order arrows, plus reset for built-in A/B and
delete) without touching active drafts or past finished workouts. History (`/history`) shows a 12-calendar-month strip and lists
finished workouts by whole month (with later-dated ones on top under `Later`),
each with duration (omitted on zero-length Strong imports) and working sets;
tapping a row opens it in place with new-PR chips, what changed since the
previous session of the same routine, note, `Edit` (for sessions logged here,
opening one exercise at a time with sticky `←` and `Save`, Workout-style set
rows and an unsaved-changes prompt on leaving),
`Repeat` (for custom sessions) and `Delete…`. Progress (`/progress`) shows
working sets per muscle group this week against one round of the rotation and
the 4-week average, links to the on-demand monthly report
(`/history/report?month=YYYY-MM`, with the month list in its title, workouts,
sets and PRs at the top, one row per lift with its PRs opening in place,
dropped regular exercises when present, and monthly weight/waist averages), and
lists every logged lift with its
3-month value, change and trend; tapping a lift opens `/progress/lift` with
its estimated 1RM (or best reps / added load for bodyweight lifts, best
seconds for holds) across `3M`, `1Y` and `All`, personal best and dated
workout log linking back to each full session. Weight (`/weight`) takes
a weigh-in for today or another day (weight, waist or both, one per day, blank
fields kept, or clear one field when both are stored), and below it shows the
trend of the weight (7-day rolling average) or the waist over 30 days, 90 days,
6 months or everything, and every weigh-in, swiped to delete. Settings copies
or downloads an AI-ready Markdown digest (30 days, 90 days or all history),
downloads a full JSON backup (routines, workouts and
weigh-ins), manages the routine list, turns the silent notification during a
workout on or off (its start or the end of the rest, with a tap back to the
workout; off at first) and signs out. The logger (`/workout`) marks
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
Progress, Lift, Monthly report, Weight, Settings and Routines need a
connection. If the browser refuses to store a sign-out, the other open tabs
hide at their next clear answer from the server.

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
