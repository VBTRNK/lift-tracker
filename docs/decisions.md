# Decisions — Lift Tracker

Short records of rules and why: context, decision, consequences, about 20
lines each. Newest last. Undecided setup questions live in the "Open setup
decisions" issue until they are settled here.

## ADR-001 — Scaffold

Date: 2026-12-18

- Scaffolded by the `vibetrunk-new-tool` skill, whose templates were refreshed
  from `VBTRNK/kut` and `VBTRNK/home` (commits listed in the skill's
  `PROVENANCE.md`).
- Safety layers: allow lists without commit or push and with read-only `gh`
  commands only; a PreToolUse hook per agent that denies destructive
  commands; gitleaks on every PR as the required `scan` check; Dependabot with
  a 5-day cooldown (security updates exempt) for GitHub Actions and npm.
- A merge to `main` deploys through Vercel's Git integration. The merge
  authorizes that deploy only.
- The CSP starts strict (scripts by per-request nonce only, connections to
  the site and the shared Supabase project only, no forms posting elsewhere,
  no framing) and is loosened per origin as the app needs it. Where it lives:
  ADR-002.
- Backend: shared Supabase project, schema `lift_tracker`, RLS on every
  table, server-authoritative writes, no Realtime. Data model: ADR-003. The
  hosted migration route was left open; ADR-004 settles it.

## ADR-002 — Stack and where the CSP lives

Date: 2026-12-18 (scaffold); function region pinned 2026-12-20 (#30); the
offline copy and its worker added 2026-12-23 (#38); the notification during a
workout, and with it a new rollback, 2026-12-29 (#31); static manifest,
favicon and icon paths added to the proxy's session-refresh skip 2027-01-01
(#103)

- Stack: Next.js 16.5 (App Router), React 19.3, TypeScript strict, Tailwind
  CSS 4, ESLint (`eslint-config-next`), Node 24, set up as in
  `VBTRNK/tfh-admin` (its ADR-007). Next.js 16.5.1 was the newest release
  past Dependabot's 5-day cooldown at scaffold time. `npm run verify` runs
  every local check.
- Next.js needs a per-request nonce on its scripts, so the CSP is built in
  `src/proxy.ts` from `src/lib/csp.ts` and `vercel.json` carries the other
  security headers (no CSP, so a response has exactly one policy) and pins
  `"regions": ["fra1"]` (Frankfurt) to co-locate Vercel Functions with the
  shared Supabase project in `eu-central-1` (#30).
- Policy: `script-src 'self' 'nonce-…' 'strict-dynamic'`, styles by `'self'`
  and nonce, `connect-src 'self' https://cfkdtgjmqpgpatbvfxau.supabase.co`
  (the shared project, no `wss:` without Realtime), `form-action 'self'`,
  `object-src`/`base-uri 'none'`, `frame-ancestors 'none'`,
  `upgrade-insecure-requests`. No `unsafe-inline`, no wildcard. Only
  `next dev` adds `'unsafe-eval'` and inline styles and drops the upgrade.
- The root layout renders per request so Next.js can put the nonce on its
  scripts; the app has its own 404 page because the built-in one uses inline
  styles. Every response is `Cache-Control: private, no-store`.
- One page is kept on the phone (#38): `/offline`, whose HTML is the same for
  everyone and holds no data. After each verified render of `/`,
  `src/lib/offline.ts` fetches it without credentials and puts it, with its
  build files, in a cache named `lt-shell-<build>-<time>`: the files first,
  the page last, so a cache without the page is incomplete and never used.
  When a file fails, the refresh stops the others, waits until none can write
  any more and removes its cache. Two builds are kept, so a page still open on
  the older one keeps its files. One browser lock covers all of it, failure
  included.
- `public/sw.js`, hand-written, handles build files (a complete copy, else
  the network) and page loads except `/login` (the network, and after a
  failure or 5 seconds without headers a redirect to `/offline#<path>`), and
  the notification below. It puts nothing in a cache. A stream that has started
  is never cut off, and without a complete copy there is no limit. The proxy
  leaves the session alone on `/sw.js`, `/manifest.webmanifest`,
  `/favicon.ico` and `/icons/*` (checked beside a page load or without
  credentials, #103), while keeping `config.matcher` unchanged so every
  response—404s included—still gets the CSP and `Cache-Control: private,
  no-store`.
- The policy is unchanged. The cached page keeps the header it came with, so
  its nonce repeats across offline loads: acceptable for fixed, anonymous
  HTML without user input.
- The notification during a workout (#31; what it says is in ADR-013) is
  shown and closed only by the worker, one step after the other, because a
  page can fall asleep halfway. Pages (`src/lib/workout-notification.ts`) only
  say that something `changed`, or that sessions `ended`. The worker then asks
  the newest of them for the state now, and throws the answer away when
  another `changed` came in meanwhile. So no clock or order of messages
  decides. What it remembers goes when Chrome stops it, and the next `changed`
  begins again. One thing stays, as an empty cache by its name
  (`lift-tracker:notification:owed`): that a notification still has to come,
  because the text was changed or the worker itself closed it. Without that
  the next worker would take the empty place for one that was swiped away. A
  worker reads this note once and then goes by its own memory. When it closes
  a notification it does so and asks for the note in one JavaScript step, so
  that a swipe while the note is written doesn't count as its own close. Only
  one between the browser's list and that close does.
- When the browser refuses a show, the older text closes too, everything that
  was waiting goes on, and the next `changed` tries again.
- Every page says `hello` to the worker and then holds a browser lock,
  `lift-tracker:app:<window id>` in the installed app or
  `lift-tracker:tab:<window id>`, for as long as it is open. A tap sends an
  app window a message and brings it forward; the page moves itself, behind
  its own guards. Without an app window it opens `/workout`, but only when
  every open window is a tab of this version. A window that doesn't say what
  it is within 3 seconds is never brought forward or loaded over, because it
  may hold something unsaved: the notification then closes, after any show
  still under way. Once that window is gone, the first `changed` from a page
  that can name the workout (Home, the logger or Settings; not History) brings
  it back. At most one window is touched.
- Nothing is shown while a page from before #31 can take part, because it
  can't correct the notification. The worker checks before each show that
  every window has its lock and that the offline copy it would serve carries
  `data-notification` on `<html>`. It checks again when it serves a copy
  without that mark, and then holds everything for 10 seconds, until that page
  counts as an open window; and when a page is left, because Back can restore
  an old one without a load. The page that is left says so twice, because
  Chrome loses the message of a page it keeps for Back, and the beacon of one
  it discards while the worker sleeps. The beacon, an empty
  `sendBeacon("/notification-left")`, is answered by the worker and never
  reaches the server.
- The worker stays installed, and old windows and copies live on, so undoing
  one half takes more than a revert. `public/sw.js` has a constant for each;
  it never unregisters, and either way it keeps answering
  `/notification-left` for pages that are still open.
  - Only the offline copy: `OFFLINE_COPY` becomes `false`. The PR keeps
    ADR-009's list and ADR-013's draft rules, and `/` first sets
    `lift-tracker:offline:off` to `1`, which every snapshot write and refresh
    checks, then inside the lock `lift-tracker:offline` removes every
    `lift-tracker:offline:v1:*` key and every `lt-shell-*` cache. A later
    return uses version 2 of the keys.
  - Only the notification: `NOTIFICATION` becomes `false` and the pages' side
    is reverted. The worker then closes it when it takes over and at every
    message, and shows nothing. A leftover tap closes it and still follows the
    rule above: an app that holds its lock comes forward, and only tabs that
    hold theirs let the app open. Once every open window runs the reverted
    pages, which hold none, the app opens only when no window is open.
- Limits: Chrome can kill a worker while it works. A show that lands after
  that stays until the next `changed`, message or tap, and one that was held
  back or refused waits for the next `changed` from a page that can name the
  workout. If the worker stops after a show but before the note is removed, or
  the phone keeps refusing to remove it until then, one that was swiped away
  can come back once. If the phone refuses to write the note, a stop forgets
  what was owed. In the first minutes after the update, Back before a new
  page's script runs can bring an old page beside a wrong text, if another
  window had a change waiting.
- `agentRules: false` in `next.config.ts`: otherwise `next dev` appends a
  managed block to `AGENTS.md`.

## ADR-003 — Owner-only data, no secret key

Date: 2026-12-18 (scaffold; owner's Decision 1: A); the copy on the phone
added 2026-12-23 (#38); export added 2026-12-25 (#37); routine templates
added 2026-12-25 (#33); the notification added 2026-12-29 (#31); recent
workout lengths added 2027-01-01 (#47)

- App data is private to its owner: every table in `lift_tracker` has a user
  column tied to `auth.uid()`, and RLS lets only that user select, insert,
  update or delete their rows. No public, shared or anonymous reads.
- Every database call runs on the server as the signed-in user with the
  publishable key. The app holds no Supabase secret key: RLS alone enforces
  ownership, and a key that bypasses RLS would only add risk.
- Personal data never enters this public repo; real imports are handled
  outside it, later.
- Personal data on the phone: the draft, and one snapshot for use without
  signal (`lift-tracker:offline:v1:<session id>`,
  `src/lib/offline-snapshot.ts`). It holds the user id, the session id and
  what Home and the logger show (stored routine titles and templates, past
  sets, records, exercise names, and of each routine's latest workouts how
  long they took, their number of sets and their rests per exercise), and no
  notes, finished workout titles or weigh-ins. Only a verified render of `/`
  writes it (skipping when routine reads fail or any stored routine is
  unreadable), and the end of its session removes it (ADR-009). It is not encrypted: the phone's own lock protects
  it, as it does the draft.
- The notification during a workout (#31) hands Android the workout's title,
  its start time or the end of the rest, and out of sight the user and session
  ids. No loads, sets or notes. It shows in Android's list, in its
  notification history if that is on, and on the lock screen if the phone's
  settings allow it. It goes to no server and into no cache, and is off until
  the owner turns it on.
- The snapshot carries the time its history read began. A read that began
  after a save contains it, so the later start wins, whichever answer arrives
  last. Two servers' clocks can disagree by a little; the next Home corrects
  that.
- On-demand export (`exportHistory` in `src/app/actions/export.ts`, #37) runs
  as a live-only, session-bound Server Action (ADR-009, ADR-012) over strict
  paged reads of history and weigh-ins (verifying the exact row count and
  one-row page boundary on every page) plus stored routine templates (falling
  back to defaults on an unmigrated schema), validates its request at runtime
  before querying Supabase, fails closed if any read fails, shifts
  concurrently, or returns an unreadable routine, never logs exported data or
  arguments, and never stores exported content in `localStorage` or any
  Service Worker cache.
- Consequence: `.env.example` lists only the URL and publishable key. Who
  may use the app: ADR-005.

## ADR-004 — Hosted migrations through the shared workflow

Date: 2026-12-18 (#1, owner's Decision 2: A). Follows `VBTRNK/cnc` ADR-010
and `VBTRNK/tfh-admin` ADR-004; settles ADR-001's open migration route.

- Migrations live in `supabase/migrations/`, named
  `<version>_lift_tracker_<slug>.sql`, and reach the shared project only
  through `apply-migrations` in `VBTRNK/supabase`, with a `lift_tracker_ref`
  input (this repo's PR head SHA before merge). A plan holds one tool's
  migrations; another tool's older pending batch goes first.
- The first migration creates the schema (`create schema lift_tracker`); none
  is created by hand. The owner adds `lift_tracker` to the Data API's exposed
  schemas after it is applied, keeping the existing entries.
- Order: this repo's PR, checks green → catalogue PR in `VBTRNK/supabase`
  (byte-identical copy, verifier entry) merged by the owner →
  `catalogue-parity` re-run here → a fresh KUT backup → dispatch. The first
  approval runs the plan; the owner checks its files and that every line's
  tool is `lift-tracker`. The second approval applies exactly that list. Then
  the owner merges this repo's PR.
- `catalogue-parity` (`.github/workflows/catalogue-parity.yml`,
  `scripts/catalogue-parity.mjs`, copied from tfh-admin) compares every
  migration here with the catalogue's `main`, byte for byte. A migration PR
  stays red on it until its catalogue PR merges; re-run it then.
- Agents dispatch and check; the owner merges both PRs and gives both
  approvals. Agents never push from a terminal. If the workflow cannot run,
  only the owner may push from `VBTRNK/supabase`.
- Rejected: owner-run `supabase db push` as the normal route. It applies
  whatever is pending in the catalogue, other tools' migrations included,
  with no reviewed plan, against the project that holds their data.

## ADR-005 — Only the owner uses the app

Date: 2026-12-18 (#1, owner's decision 2b)

- Lift Tracker has exactly one user: the owner. Nobody else can read or
  write anything, even with a valid account.
- The shared project's Auth serves every VibeTrunk tool, and others need open
  sign-up, so this is enforced in the `lift_tracker` schema, not in Auth
  settings: an allow-list that only `postgres` can change (as tfh-admin's
  admin grants), and RLS on every table that requires both ownership of the
  row (`auth.uid()`) and a row on the allow-list. Signing in with any other
  account shows nothing and changes nothing.
- Rows still carry their owner's id (ADR-003), so the rules stay correct if a
  second user is ever allowed; that would be a new decision.
- Consequence: the first migration creates the allow-list with the schema,
  and its tests prove that a second, signed-in account sees and changes
  nothing.

## ADR-006 — CI checks: verify and audit

Date: 2026-12-18 (#1, owner's Decision 3: A). As `VBTRNK/tfh-admin` ADR-007.

- `.github/workflows/verify.yml` runs on every PR and on `main`: `verify`
  runs `npm run verify` (lint, typecheck, migration names, hook and unit
  tests, a local Supabase stack with the database tests, build), and `audit`
  runs `npm audit --audit-level=high` over all dependencies, dev tools
  included, because they run on agents' machines. Both are required checks
  on `main` next to `scan`.
- Why: Dependabot opens npm PRs weekly; without a required build check, a
  breaking bump would surface only as a failed deploy after the merge.
- A new upstream advisory fails `audit` on every PR until it is fixed; that
  is intended.
- The database tests (ADR-012) need Docker; GitHub's runner has it, and
  locally Docker Desktop's engine must be running.

## ADR-007 — Workout data and records

Date: 2026-12-18 (#7, owner's D2, D4, D5, D6); D5 settled 2026-12-20 (#39);
`revision` added 2026-12-23 (#34); `substitute_for` added 2026-12-23 (#45);
stored routine templates and widened `routine_key` added 2026-12-25 (#33);
primary muscle-group mapping and progression steps added 2026-12-26 (#36, #41)

- One `workouts` row per finished workout; `exercises` is jsonb, validated on
  the server (`src/domain/validate.ts`): ordered exercises with
  `exercise_id`, `label`, `metric_type` (`weight_reps`, `bw_plus`,
  `duration`) and, for `duration`, a timing convention (`per_side`,
  `single`); ordered sets with `weight_kg`, `reps`, `duration_sec` and
  `is_warmup`, inapplicable values null. Only completed sets are stored.
  In a preset, an exercise may carry `substitute_for`, the ID it stood in
  for once (ADR-014).
- `source` fixes the rest: `preset` has a bounded slug `routine_key`
  (`^[A-Za-z0-9_-]{1,64}$`, such as `A`, `B`, or `r_<8hex>`) and no
  `import_key`; `custom` has neither; `strong_import` has an `import_key` and
  no `routine_key`.
- Stored routine templates live in `lift_tracker.routine_templates` (#33,
  ADR-012, ADR-014) with `routine_key`, `title`, `position`, `in_rotation`,
  `slots` (jsonb validated on write and read by `validateRoutine`),
  `revision`, and `updated_at`. Catalogue exercises in slots resolve live from
  `CATALOGUE` so catalogue label renames keep working; non-catalogue exercises
  embed their `ExerciseDefinition` in `slot.custom_exercises`. Starting loads
  are still never stored (D2): templates hold exercises, variants, sets,
  optional targets and rest only.
- `revision` counts a row's edits (ADR-008), from 1. Only editing reads or
  writes it: finish, the importer and their comparison leave it out.
- `bw_plus` covers BW (0), added load (positive) and assistance (negative),
  so assisted dips are negative loads on the BW dip, not their own ID. A
  missing load is allowed on imported rows only.
- Exercise IDs are stable forever (`src/domain/catalogue.ts`). Variants that
  might differ get separate IDs. Strong's unqualified `Chest Dip` stays
  permanently separate as an import-only historical entry (D5, settled #39):
  its stable ID remains `chest_dip_unconfirmed`, displayed as `"Chest dip
  (historical)"` and never offered for new workouts. Stored rows need no
  backfill: History resolves catalogue labels on read, and the Strong import
  pre-flight accepts its former label (`"Chest dip (unconfirmed)"`) while
  finish recovery (`compareFinishPayloads`) stays strict.
- Records and Previous are derived from the full finished history on every
  read, never stored. Loads compare at hundredths with -0 as 0; a missing
  load, BW, added load and assistance are distinct. The timed treadmill
  entry is cardio, outside records and volume. Every strength entry in
  `src/domain/catalogue.ts` (including historical `chest_dip_unconfirmed`)
  maps to one primary `muscle_group` across 8 coarse anatomical groups
  (`Chest`, `Back`, `Shoulders`, `Arms`, `Quads`, `Hamstrings`, `Calves`,
  `Core`, with `Copenhagen plank` and `Adductor squeeze` under `Core`;
  `1 working set = 1 set`), while `treadmill` (`in_records: false`) carries
  no strength group and stays excluded from volume. Custom (`custom:`) and
  unmapped imported (`strong:`) exercises—including any unmapped imported
  cardio—fall under `Other` because unknown IDs count toward records by
  default (`countsTowardRecords`). Every strength catalogue entry also carries
  its fixed default `progression_step` (#41, Decision `6b-A`: `2 kg` for DB
  presses, `1 kg` for DB lateral raise and curl, `5 kg` for leg press,
  `2,5 kg` for machines/cables/weighted BW, `+5 s` for timed strength holds;
  absent on `treadmill`, with custom fallbacks of `2,5 kg` / `+5 s`). There
  is no "best three-set session" (D6).
- Weight is nullable, waist too, but a `body_metrics` row needs one (D4).
- Starting loads are typed once and never stored: the first A and first B
  start blank (D2). Routines hold targets, sets and rest only.

## ADR-008 — Finish, recovery and deleting finished data

Date: 2026-12-18 (#7, owner's D3); weigh-in deletion revised 2026-12-19 (#7,
S7, ADR-015); when a finish unlocks, and drafts without signal, revised
2026-12-23 (#38); editing finished workouts added 2026-12-23 (#34), redesigned
2026-12-27 (#85 S5c)

- A draft lives in owner-scoped localStorage, keyed by the server-verified
  user id, and is restored only after that check. Without signal, `/offline`
  takes the id from the snapshot (ADR-003), which only a verified render
  wrote; once its session has ended here there is no snapshot, and no draft
  opens.
- On Finish the client freezes the submission (`id`, `started_at`,
  `ended_at`, payload) and stores it before sending. A retry, also after a
  reload, sends exactly that submission; the draft is locked meanwhile.
- The server inserts. On a primary-key conflict it reads the stored row and
  compares it with `compareFinishPayloads` (`src/domain/finish-equality.ts`):
  timestamps as UTC milliseconds, exercises and sets in order, numbers parsed
  first, loads at hundredths. Equal is success; different is a conflict shown
  to the owner, and nothing is overwritten. No hash column.
- A confirmed row, or an explicit discard, clears the draft and the
  submission.
- A finish stored on the device counts as possibly sent (#38). It stays
  frozen until the server answers clearly: saved clears it, and a definite
  refusal returns it to editing with its contents intact. Definite means the
  app's validation, or a check, not-null or class 22 error from Postgres
  (`insertOutcome`, `src/lib/finish.ts`). "No row found" is no reason to
  unlock, because the first request may still arrive. Anything unclear shows
  "Save not confirmed." and `Try again`. The owner accepted that a mistaken
  Finish without signal locks the workout until there is signal.
- One send at a time per page: on Finish, once when `/workout` loads, or
  after a successful storage retry. After a failure, or 10 seconds without an
  answer, `Try again` loads the page again, which ends a hung request (Next.js
  would queue a second one behind it) and sends the same finish once. A late
  "saved" still counts, and nothing reloads by itself.
- `/offline` sends nothing, because its code can be older than the live app.
  There, Finish, `Try again` and a storage retry only load `/workout` once
  the finish is stored, and the live page sends it. One workout waits at a
  time: the single draft slot.
- A workout logged in the app can be edited afterwards (#34): its title, note
  and exercises. Its times, source and ID can't change, nor can a Strong
  import, in the database itself (ADR-012). Previous, records and graphs
  follow, because they are derived on read.
- `editWorkout` (`src/lib/edit.ts`) checks the whole workout with
  `validateWorkout`, then writes over the `revision` the edit started from
  and raises it, in one statement. When that revision is gone it reads the
  row: equal content means an earlier answer was lost, so it is saved;
  different content is refused as changed, and nothing is overwritten.
  Any answer the page can't read counts as unclear: "Save not confirmed.",
  with the edit intact and `Save` ready to send it again.
- `/history/edit` holds the edit in memory only and never writes the device's
  draft; a reload drops it. It uses the draft's own reducer with every row
  kept checked (`applyEditAction`), so no row is skipped, a blank one blocks
  Save, and no load cascades (ADR-013). One exercise opens at a time, with
  Workout-style set rows (warm-up, assisted and remove behind the set number,
  plus `−`, `+` and trash below), `+ Exercise` and `+ Note` rows, and a sticky
  header (`←`, editable title with pen, and `Save` grey until dirty) inside
  `SessionGate`. Leaving with unsaved changes via `←`, tabs or links asks once
  through `move-guard.tsx` (`Unsaved changes`, `Keep editing` / `Discard
  changes`, running after the unstored-workout check and returning focus on
  `Keep editing`; `Save` clears the check before returning to the opened
  workout, and `changed`, `deleted`, `finish_pending` and in-flight `saving`
  never ask). Validation on `Save` opens the first offending exercise, focuses
  its offending field, shows `"Fix the marked sets."` (or `"Enter a title."` /
  `"Add an exercise."`) under the header, and marks other closed offending
  exercises with `!`. While this device still holds the workout's own finish,
  it offers `Resume workout` instead: that retry must find the row as it sent
  it.
- A workout that shouldn't exist is deleted behind one confirmation that
  states the effect on Previous, records and attendance, with Cancel beside
  Delete (D3). Swipe a weigh-in to reveal Delete, then tap Delete (ADR-015).

## ADR-009 — Sign-in and the no-inline-style rule

Date: 2026-12-18 (#7); ended sessions and outages added 2026-12-23 (#38);
the notification's session 2026-12-29 (#31)

- Server code identifies the user with `getUser()` or `getClaims()`, never
  `getSession()`, whose contents come from the cookie unverified.
- Sign-out is `signOut({ scope: "local" })`. Auth is shared by every
  VibeTrunk tool, and a global sign-out would end the owner's sessions in the
  others. It names a session and ends only that one (`endSession`); a window
  from before pages named theirs is sent to `/login` to confirm it.
- No response only removes the auth cookies: one that arrives late would
  remove a newer sign-in's, which have the same names. Sign-out ends the
  session at Auth, which then refuses the cookies left behind, and the next
  sign-in overwrites them.
- A page belongs to the session it was rendered for: the verified token's
  `session_id`, which gives no access by itself. The device lists every
  session that ended on it (`lift-tracker:revoked:v1`,
  `src/lib/signed-out.ts`) and never removes an entry, so signing out B can't
  let A back in. `Sign out` adds its session before the request is sent;
  `/login`, `No access` and a Server Action's "signed out" or "no access" add
  the one they are about. Once listed, a session's snapshot (ADR-003) is
  removed at once, without the lock: it has its own key, so another session's
  is never touched, and a write that crosses it finds the session listed and
  removes its own. On a full phone the removal makes the room to list it, and
  is repeated if a late write takes that room first. A write removes other
  sessions' snapshots only once its own is stored and its session still live.
- `/login` can find nobody signed in without knowing whose session that was.
  If the phone still has a snapshot, or shows a workout in a notification, it
  asks once more with `/login?was=<session>`, twice if those are of two
  sessions: nobody signed in now means they are over too, and anyone signed in
  goes on to Home. A `/login` that names a session never asks again.
- The end of a session also closes its notification (#31), on every page that
  lists it or finds it listed. The worker remembers ended sessions for as long
  as it runs and ignores any answer that names one, so a slow window can't
  bring it back.
- `SessionGate` wraps every owner page. It shows nothing until its script has
  read the list, then watches it: a listed session's page, open or arriving
  late, is replaced by "Signed out." and `Sign in`. The draft writers check
  right before each write. Drafts stay for that owner's next sign-in.
- Every write sends its page's session, and `resolveAccess` compares it with
  the live one. A page whose session was replaced by a newer sign-in is told
  "signed out" and hides; it never writes through the newer one. A call that
  names no session writes nothing and counts as failed.
- `Sign in` there is a full load of `/login?ended=<session id>`. The server
  compares it: no session shows the form, a newer one goes on to Home, and
  the same one still valid (its sign-out never arrived) shows one `Sign out`.
- An Auth outage is not a sign-out (`isAuthOutage`). Only Auth's own verdict
  on the session counts as signed out: a missing session, an invalid token,
  or one of the error codes in `SESSION_REFUSED`. Anything else (unreachable,
  any server error, rate limited, another code, a success that doesn't name
  the user) shows no data, lists nothing, and a save counts as failed.
  auth-js itself trusts any successful refresh or signing-key answer, so
  `authFetch` (`src/lib/supabase/auth-fetch.ts`) turns an unusable one into a
  server error before auth-js stores it, and leaves out single signing keys
  that auth-js can't import. When the token can't be checked here at all, Auth
  is asked. `No access` likewise needs a clear `false`
  from `is_allowed()`.
- Limits: a session ended elsewhere takes effect here at the next clear
  answer from the server, and when storage refuses the list, only the tab
  that signed out knows until then, and the worker while it runs. A workout that is only in an open tab's
  memory can't be stored once its session has ended elsewhere, in another tab
  included. A session refreshed by a request that
  answers after a newer sign-in can still replace that one's cookies.
  Without signal, `Sign in` shows the browser's own error page.
- The proxy refreshes claims and never redirects; pages and actions enforce
  auth themselves.
- Production `style-src` is nonce-only (ADR-002), which blocks `style`
  attributes in server-rendered HTML, and `next dev` hides that. So no
  `style` attributes anywhere, SVG included, and no styles set through the
  CSSOM either, to keep the rule simple. Charts use SVG geometry,
  presentation attributes and Tailwind classes; dynamic widths use SVG,
  `<progress>` or `<meter>`. Components that emit inline styles (such as
  `next/image`) need a check first.
- A server component draws no SVG itself: React may send a server-drawn one
  in pieces, each hidden with a `style` that the CSP blocks. So every chart
  and icon is one client component that gets plain values as props
  (`src/components/trend-chart.tsx`, `progress-charts.tsx`,
  `history-year-strip.tsx`, `exercise-icon.tsx`, `icon.tsx`; measured for
  #85: a lift chart gave 90 blocked styles, the report's small arrows 2, now
  none).
- Charts, the timer and the logger are checked on `next build && next start`.
- The web manifest and its icons answer without credentials, because Chrome
  fetches manifests without cookies.

## ADR-010 — The Strong import

Date: 2026-12-18 (#7, owner's D1)

- A local script, `node scripts/strong-import.ts <path>`, with no upload UI.
  It has no npm script on purpose: npm echoes the command line and keeps it
  in its debug log, so the private paths would land on disk. The owner's
  shell history is the owner's own, like the export itself. The
  path is an explicit argument with no default, and the export never enters
  the repo (`*.csv` is ignored; the test fixture is invented and kept as a
  string). It never runs in CI against real data.
- Three modes. The default is a dry run into an in-memory store, imported
  twice. `--env <file>` runs the pre-flight against that database and writes
  nothing. Only `--env <file> --write` writes. Every mode prints counts, CSV
  line numbers, JSON paths and fixed text: never an argument, a row, date,
  load, note, title, email, URL or the file's free text. Unmapped labels are
  counted and pointed at by their first CSV line, and only input errors
  with fixed messages print their message.
- Writing signs in as the owner with email and password and the publishable
  key, so RLS, the allow-list and the constraints apply as in the app (D1).
  Credentials come from a private env file outside the repo, never flags:
  `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `IMPORT_EMAIL` and
  `IMPORT_PASSWORD` (quote a value containing `#`). The script refuses an env
  file inside the checkout, a secret key and plain http to a remote host. The
  session stays in memory (`persistSession: false`) and ends with a local
  sign-out (B1). An account off the allow-list stops before anything is read.
- Parsing (`src/import/strong.ts`): columns by the header names a real
  export uses (`Workout`, `Exercise`, `Set`, `Weight (kg)`, `Reps`,
  `Duration (s)`, `Workout Duration (s)`, `Workout Notes`); `Date` read with
  the numeric offset in `Timezone`, which Strong writes as
  `Area/City (+hh:mm) [abbr]`, the abbreviation optional; a bare `+hh:mm`
  reads the same. The zone name is never resolved, so the rows of one
  workout agree when their offsets in minutes do, whatever the spelling.
  Rows are grouped by start instant; end time from the workout duration;
  the workout note kept once; exercise order kept and sets sorted by
  number; untagged sets are working sets. Exercise notes and distances
  other than zero aren't stored: every source row with one is counted, an
  unparsable distance included, and neither ever rejects a row. `Group`,
  `RPE` and `Rest Timer (s)` are ignored. The import key is `strong:` plus
  the UTC start, unique per owner.
- Labels map to catalogue IDs by exact text. An unknown label is reported
  by line and imported under a derived `strong:` ID, never guessed onto a catalogue
  ID. Each problem is reported by line with its effect: most skip the row,
  a bad duration skips the workout, and inconsistent workout fields keep the
  first row's values.
- The pre-flight (`src/import/store.ts`) reads the owner's stored workouts
  and sorts each import: new, unchanged (same content under its import key)
  or mismatched (other content: skipped and reported by path, never
  replaced). A new import whose time overlaps a stored workout, touching
  included, is a possible double log. A stored import the file repeats with
  the same interval doesn't count, so an interrupted write of an export with
  its own overlaps can finish; one whose interval the file changed does,
  because the stored row stays.
- A write goes ahead only when the file has no problems and nothing
  overlaps; otherwise nothing is written and the owner decides. New workouts
  go in chunks of 50, one statement each, so a chunk lands whole or not at
  all. A chunk that hits a key stored meanwhile is retried row by row, and
  those rows are reported as conflicts. A rerun skips what is stored, so an
  interrupted write is finished by running it again.
- `npm run test:import` (in `verify`) runs the write path against the local
  stack with the invented CSV and two made-up accounts, created with SQL in
  the database container and deleted afterwards.

## ADR-011 — Unit tests on Node's own runner

Date: 2026-12-18 (#7)

- `npm test` runs `node --test` on `tests/unit/**/*.test.ts`. Node 24 strips
  TypeScript types itself, so there is no test framework, transpiler or
  loader to install or keep updated.
- Node doesn't read `tsconfig.json` paths, so tested modules import each
  other by relative path with the `.ts` extension, never through `@/`.
  `allowImportingTsExtensions` lets the type checker accept that,
  `erasableSyntaxOnly` rejects TypeScript that Node can't strip (enums,
  namespaces), and `verbatimModuleSyntax` makes type-only imports explicit
  so none survive to run time.
- `package.json` declares `"type": "module"`, so Node reads these files as
  ES modules without guessing.
- `npm run verify` runs the unit tests between the hook tests and the build.

## ADR-012 — The `lift_tracker` schema and its access rules

Date: 2026-12-18 (#7, S2); read-path access revised 2026-12-20 (#30);
`UPDATE` on workouts added 2026-12-23 (#34); `routine_templates` added
2026-12-25 (#33). Applies ADR-003, ADR-005 and ADR-007.

- `supabase/migrations/20261218120000_lift_tracker_init.sql` creates the
  schema, `allowed_users`, `workouts`, `body_metrics` and `is_allowed()`.
  `20261225120000_lift_tracker_routine_templates.sql` (#33) adds
  `routine_templates` (`primary key (owner_id, routine_key)`, `revision >= 1`,
  `position >= 0`, `in_rotation`, `slots` 1..30) and widens
  `workouts.routine_key` to the same bounded slug check.
  Every object is first revoked from `PUBLIC`, `anon`, `authenticated` and
  `service_role`; shared default privileges stay untouched.
- The allow-list is `allowed_users`, with no grants and no policies, so only
  `postgres` reads or changes it. It ships empty; the owner adds their own
  id in the SQL editor, and that statement is never tracked.
  `is_allowed()` (security definer, empty `search_path`) tells the caller
  whether they are on it, on every call.
- `authenticated` gets schema usage, `SELECT`/`INSERT`/`DELETE` on
  `workouts`, `SELECT`/`INSERT`/`UPDATE`/`DELETE` on `body_metrics` (a
  same-day upsert needs `UPDATE`), `SELECT`/`INSERT`/`UPDATE`/`DELETE` on
  `routine_templates` (with four `PERMISSIVE` owner + `is_allowed()` policies),
  and `EXECUTE` on `is_allowed()`. `anon` and `service_role` get nothing.
  Every policy requires `owner_id = auth.uid()` and `is_allowed()`.
- `workouts` has no table-level `UPDATE`
  (`20261223120000_lift_tracker_edit_workouts.sql`, #34). Column grants on
  `title`, `note`, `exercises` and `revision` make the rest of a finished row
  unchangeable, and the policy also excludes `strong_import`. Column grants
  were rejected here at first, because RLS already pins `owner_id`; that still
  holds for `body_metrics`, but on `workouts` they protect the ID, times,
  source and keys too, which RLS can't compare with the old row.
- `owner_id` defaults to `auth.uid()` and references `auth.users` with
  `on delete cascade`: deleting the account deletes its data. Titles hold at
  most 200 characters and notes 5,000, checked in `src/domain/validate.ts`
  too, so the server refuses first.
- Mutating Server Actions and `/login` check access with `getUser()` and
  `is_allowed()` (`getAccess()` in `src/lib/access.ts`). Read-only owner
  pages (`/`, `/history`, `/history/edit`, `/history/report`, `/progress`,
  `/progress/lift`, `/routines`, `/settings`, `/weight` and `/workout`)
  pre-check verified JWT claims with `getClaims()`
  (ADR-009) so rejected or missing claims never reach the parallel
  application reads (warm asymmetric ES256 requests verify locally against
  cached JWKS; `getClaims()` may still fetch JWKS, refresh an expiring
  session, or fall back to `getUser()` on symmetric tokens). For verified
  claims, `readAsOwner()` runs live-session verification (`getUser()`),
  `is_allowed()`, and the RLS-gated first-page reads concurrently in one
  wave (`readAllPages()` fetches later pages if present), discarding read
  results unless `getUser()` confirms an active session matching the claims
  and `is_allowed()` returns `true` (RLS returns zero rows while off the
  allow-list anyway). Ended sessions fail closed to sign-in, an account off
  the list sees only "No access", and if the allow-list check fails (the
  schema isn't live yet), the page says the data can't be reached.
  Unconfigured deployments say sign-in isn't available.
- Tests (`supabase/tests/database/`, pgTAP): a rights sweep over the whole
  schema, access by the owner, a second account and `anon` on both tables,
  and every constraint, including the upsert that keeps unsubmitted fields.
  `npm run verify` starts a lean local stack on ports 5452x and runs them.
- Rejected: a privileged server client (it bypasses RLS, ADR-003).

## ADR-013 — Home, the logger and the draft on the device

Date: 2026-12-18 (#7, S3); the PR line revised 2026-12-19 by the owner (#7,
S7); rest-timer rules revised 2026-12-20 (#23, #27); durable Undo revised
2026-12-20 (#56); set-1 load cascade added 2026-12-20 (#29); unreadable and
unstored drafts revised, and use without signal added, 2026-12-23 (#38);
move and Replace added 2026-12-23 (#35, #45); hold timer added 2026-12-24
(#48); advisory progression cues added 2026-12-26 (#41); Home's screen
without signal 2026-12-27 (#85); the bar's rest changes no longer remembered
(#90, reverses #76), a question before removing an exercise (#92), number
fields that select on entry (#93) and holds that wait for a tap (#91)
2026-12-28; the notification 2026-12-29 (#31); the estimated finish
2027-01-01 (#47).
Applies ADR-007 and ADR-008.

- Home resumes this device's draft first and never replaces it silently;
  what it offers without one is ADR-014. Discarding a draft and deleting a workout
  warn inline, with Cancel beside the action; no modal opens between sets.
- The draft is kept as typed text, so a half-typed `7,` survives a reload,
  in localStorage under `lift-tracker:draft:v1:<user id>`, the id coming
  from `getUser()` (`src/lib/draft-storage.ts`). It is versioned. One this
  version can't read is never restored or written over: Home, Repeat and the
  logger offer `Reload` and a confirmed Discard, which removes only the exact
  text it opened on.
- When storage refuses a write, an in-memory copy keeps the session going
  and the screen warns. Next.js can turn any in-app move into a full page
  load, which loses that copy, so every move the app offers (tabs, links,
  the exercise picker, Start, Repeat, Resume, `← Home`, Retry) goes ahead
  only once the device has the latest version: it tries to store it first,
  and stays with a warning when it can't. In-app links use `NavLink` or
  `SafeLink` (`src/components/move-guard.tsx`), never `next/link` directly,
  on any page that can hold a draft. `useMayMove` checks an unstored workout
  first and then any registered editor leave check (`registerLeaveCheck`, #85
  S5b), so an unstored workout always wins and unsaved edits ask once before
  leaving (`Keep editing` / `Discard changes`, carrying the tapped target).
  `Sign out` tries to store it too, before
  the session is listed; when the phone still refuses, it asks once and then
  gives up only what wasn't stored. The link to Settings is blocked until
  then, so Home offers `Sign out` beside Retry and Discard. On a page without a
  `Sign out` the warning about a refused move offers it. With full storage a
  workout can't be started. For other ways out, such as Back or a reload, the
  browser's "Leave site?" prompt is on meanwhile, which browsers don't
  guarantee.
- The in-memory copy counts only while storage still holds what it was to
  replace, so a move never stores over, or brings back, a workout another
  tab changed, finished or discarded.
- Without signal (#38), `/offline` shows the same Home and logger from the
  snapshot (ADR-003): start, resume, log and finish. Only this week, when a
  routine was last done and the Settings icon are missing on Home. `#/` is Home
  and `#/workout` the logger; moves between them change only the hash. Any
  other page says "No connection." with `Retry`, and `src/lib/offline-path.ts`
  accepts only the app's own paths. It calls no Server Action, never goes back
  to a live page by itself, and offers no Sign out. A draft it can't read gets
  `Retry` only, because the live version may read it.
- A refused connection gets there by itself: Next.js falls back to a full
  page load, which the worker answers. `src/app/error.tsx` does the same when
  the connection drops while the next page's build files are being
  preloaded, but only after a move inside the app, so it can't loop. For one
  that hangs, `Open offline`
  appears after 5 seconds on the loading screens of `/` and `/workout`, and
  beside Start, Resume, Repeat and `← Home` while they are pending; the move
  itself keeps going. It shows only while `offlineReady()` holds: a snapshot,
  a complete cached page, and no workout that is only in this tab's memory.
  The check runs in the root layout and marks `<html>`, and the stylesheet
  does the timing, because a stalled page's loading screen runs no effects.
- `SNAPSHOT_VERSION` goes up with any change to the props of Home or the
  logger that an older cached page can't show (bumped to `2` in #33 when
  snapshots added N stored `routines` and `revisions`). The page then has no
  snapshot until it is refreshed too. Preset drafts also carry an optional
  `template_revision` (dropped silently if invalid on read, never making a
  draft unreadable).
- Phone rest defaults (`lift-tracker:rest:v1:<user id>`) follow a clear-only
  rule with `/routines` (#33): opening a routine shows the phone's effective
  rest on single-exercise and uniform-rest slots (and notes differing
  per-variant overrides inline on multi-variant slots). Saving clears the
  phone entries for single-exercise/uniform slots, and clears a differing
  multi-variant slot only when its rest was edited (or on `Reset to default`),
  never writing overrides across routines.
- Several tabs may hold the draft. Each stored write carries a revision
  and lands only over the revision that tab last stored; a new draft never
  replaces one that exists, and a clear (discard, or the end of a saved
  finish) removes only the draft and revision the tab last saw. A discard
  confirmation is bound to the draft and revision it opened on, and closes
  when another tab changes either. A tab whose write is refused, or that
  hears another tab write, stops editing and offers Reload: the newer copy
  always wins.
- One logger edits at a time (`src/lib/draft-editor.ts`), because
  localStorage has no compare-and-write: two tabs changing the same revision
  at the same moment both pass the check above, and the later write would drop
  the other's, a checked set included. The logger opened last gets a browser
  lock, and only then reads the draft. The lock is never taken by force: a tab
  that hangs may be halfway through a write, which would land over the next
  tab's. The older tab lets go when asked, between two of its own changes and
  only once the phone has its latest version. It then shows "This workout is
  open in another tab." with `Use this tab`, which asks for it back. While the
  phone refuses to store that version, or the older tab hangs, it stays the
  editor, also from Home, and the new one waits with the same sentence and
  opens by itself as soon as it can. Closing the older tab always frees it.
  Only a tab in view asks. Chrome freezes tabs in the background, and a frozen
  tab can't answer: it lets go in the same way just before, and asks again
  when it wakes. A page whose session has ended (ADR-009) lets go without
  writing. If it was frozen before that with a version the phone had refused,
  the next sign-in waits until the owner goes back to that tab or closes it;
  the stored version stays.
- Home's Discard gets the same lock before it reads what it asks about, and
  gives it back on Cancel. So it never discards a version only another tab
  has.
- A confirmed finish removes its draft only under that lock too, because the
  check and the removal are two steps, between which another tab could discard
  the draft and start the next one. If its tab no longer edits, it waits until
  nobody does, without asking, and only then goes to Home. If that tab closes
  first, the draft stays frozen, and the next logger sends it again.
- Prefill (`presetTemplate`): the first prescribed session of a routine
  starts blank (D2). Later ones take each variant's Previous position by
  position; a row past it takes the last load and leaves reps blank. Added
  exercises follow the same rule. Decimals are shown with a comma.
- Set-1 load cascade (#29): on load-bearing exercises (`weight_reps`,
  `bw_plus`; never `duration`), editing the exercise's active cascade source
  (initially the first working set) updates subsequent unchecked, non-warm-up
  linked working rows live on every valid complete load (including `0`,
  formatted with a comma), while holding their prior valid load during
  partial tokens (such as `7,` or `-`), blanks or out-of-range input and
  never overwriting reps. Follower linkage is derived before edits and stored
  by row key on the local exercise (`load_source`, `load_followers`; with
  set-removal role in `undo`) so it survives reloads and Undo without ever
  inferring linkage from accidental equality after edits: blank sets and
  uniformly prefilled working sets start linked, while mixed prefilled
  sequences (such as `20 / 20 / 15`) stay unlinked as a group. Manually
  editing or clearing a follower row's load detaches that row; checked sets
  and warm-ups are excluded and warm-ups never cascade. Adding a set copies
  the last row and links it only when copied from the active source or a
  linked working follower. Removing or marking the active source as warm-up
  lets the first remaining working set claim `load_source` on edit, while
  immediate Undo or unmarking before another row claims it restores the
  original source's linkage. Once a working row owns `load_source`, restoring
  an earlier row via Undo or unmarking a leading warm-up leaves that earlier
  row's load untouched and keeps the surviving `load_source` row driving its
  linked followers. Legacy v1 drafts saved without cascade keys
  conservatively leave existing rows unlinked so ambiguous prefills are
  preserved.
- Each row keeps its number among the exercise's working rows, with
  labelled columns (Set, Previous, kg, Reps, Done) that stack into two
  lines in a narrow card. A row is compared with the previous set at the
  place it takes in the working order, and says so when that differs from
  its number. The card's header names one PR to beat: the exercise best at
  the load of the first working row whose load has a record. A row at a
  load with no record doesn't set it, so the header falls through to the
  next row that has one (none: no PR shown); once done, that row says
  "First time at" its load. Rows show no best before Done; after Done, only
  valid completed working sets earn a record or advance the working-set
  position for rows below them (invalid checked rows show a red `!`
  instead). Every
  set of last time stays on the card under the dated Previous: sets no row
  shows are listed with their place. Warm-up, the assisted sign and Remove
  sit behind the set number, away from Done.
- One row is marked as next (`nextSet` in `src/domain/draft.ts`, #85), in red
  and with `aria-current="step"`: the first open set of the exercise that is
  begun but not finished (the lowest one, if there are several), else the
  first open set from the top. A checked set is never open, also with a value
  missing. Nothing is marked while the draft is locked, and nothing is stored.
- Removing a set needs no confirmation. Removing an exercise from the active
  workout always asks first, inline on its card (#92), because its logged sets
  go with it and Undo holds only the last removal. The question says how many
  checked sets go. It never stands beside the open Replace picker, and closes
  when the draft is locked or the card collapses.
- Undo of a removal is a single slot (the last removal, its position and
  keys), stored and validated inside the local draft so it survives a reload;
  a second removal replaces it;
  older drafts without the field default to no Undo. Dismissing Undo bumps
  the draft revision so it stays dismissed across reloads, and freezing a
  finish clears it. Undo restores the item without touching the rest
  countdown; it renders in place while a card is expanded, or directly
  below a collapsed completed header (and reopens the card on restore).
- `↑` and `↓` move an exercise one place (#35), and Finish stores that order.
  No drag: it would fight scrolling, and drag libraries write inline styles
  (ADR-009). The pressed button stays where it is on the screen, by
  scrolling, and keeps the focus; at an end the other arrow gets it.
- `⇄` puts another exercise in the same place (#45), only while none of the
  card's sets is checked, so logged work can't be lost. The substitute gets as
  many working rows, filled in by the prefill rule from its own history; its
  own remembered rest, or else the replaced card's; and the target only when
  both count reps or both are holds timed alike.
- Undo of Replace is its own optional draft field, `replaced`: the
  substitute's key, the whole original card and the draft revision. It never
  stands beside `undo`: a Replace clears that, and removing anything, checking
  a set of the substitute, Dismiss and Finish clear `replaced`. Undo puts the
  original where the substitute now stands. Each write moves its revision
  along (`nextRevision`). A version of the app without the field, such as a
  cached offline page, doesn't, so nothing it changed can be undone away. On
  load a `replaced` that is broken or no longer fits is dropped by itself; the
  draft always opens.
- Every exercise shows its rest, 15 s to 10 min in 15 s steps, and its
  −15 s / +15 s change the next countdown and are remembered on the device
  per exercise (`lift-tracker:rest:v1:<user id>`) for later workouts. The
  countdown's deadline lives in the draft. Transitioning a row into a
  complete working set—checking a valid working set, filling in a missing or
  invalid field on an already-checked working set, or unmarking a checked
  warm-up—starts or replaces the countdown while unchecked working sets
  remain on that exercise (warm-ups are excluded from the remaining count).
  When no unchecked working sets remain on that exercise (including the final
  working set and single-set exercises), no new rest starts and any older
  countdown still showing is dismissed automatically. Incomplete checked
  working sets carry an optional `rest_pending` flag in the local draft so
  completion through editing survives a reload while ordinary corrections to
  an already-complete checked working set (including backspacing through
  blank or a trailing comma while changing a number, even across a reload),
  warm-ups, unchecking and undo leave the countdown alone. Legacy v1 drafts
  saved before `rest_pending` existed cannot distinguish a row checked while
  incomplete from an already-complete row cleared mid-correction; when the
  flag is absent, the logger conservatively treats the row as not awaiting
  rest (editing it leaves any timer untouched until the row is unchecked and
  checked again). The bar's ±15 s, Skip and Close change only the running
  countdown; the card is the only place in the workout that changes an
  exercise's rest, and it leaves a running countdown alone (#90). From
  2026-12-26 to 2026-12-28 the bar changed both (#76). That went back because
  one longer breather silently became the new default. At zero it vibrates once if
  the page is visible; nothing rings on a locked screen.
- Entering a load, reps or seconds field selects the whole number, by tap or
  with the keyboard's Next key, so typing replaces it; a second tap places the
  cursor (#93, `src/components/select-on-entry.ts`). The same on the edit
  screen and for a routine's targets, not on `/weight`.
- Timed holds (#48, #91, `src/domain/hold-timer.ts`) offer a `▶` button in the
  empty load column of each unchecked timed row, using the typed seconds or
  the exercise's target minimum when blank. `▶` is off when the seconds are
  invalid, when blank without a target, while the rest bar shows (Skip or
  Close rest first, so its controls stay intact), while another hold is open,
  or while the draft is locked. A side runs 5 s to get ready, counts down and
  then up as overtime (`+0:07`) until `Stop`. With `per_side`, side 1's time
  then stays on the bar, and side 2 waits for its own tap without a time
  limit. The last `Stop` writes the seconds over whatever the field has,
  checks the set and starts the rest by the rules above, in one change
  (`hold_done`). If the sides differ, the shorter one is saved, so a record
  was held on both. Until 2026-12-28 every stage had a fixed end, a hold
  filled only a blank field and never checked a set; that measured neither a
  short nor a long hold.
  - Nothing is saved without a tap. `Stop` saves the whole seconds the bar
    shows: both come from one clock reading, up to the longest time a set may
    have. `Cancel` (while getting ready, or before side 2) never saves, and
    from side 2's lead-in it goes back to waiting. `Stop` within a side's
    first second does the same, because there is nothing valid to save. For
    400 ms after a tap on the bar no click does anything, because another
    button, or `Finish workout`, can come under the finger.
  - It vibrates when a side starts and at zero. A screen wake lock is
    requested where supported while a side runs, not while side 2 waits.
  - State stays on screen only (never stored in the draft), tied to one row by
    its key. Leaving the app or locking the screen ends a running side as
    "Interrupted" without a time. Side 1's time survives that, both while
    waiting and during side 2. A tab that Chrome froze shows its hold again
    if the stored draft is still the one it left, even if another tab had the
    editing meanwhile and changed nothing. A tab that hands the editing over
    while it runs drops its hold.
  - Ends without saving: any rest that starts, also from another set of the
    same exercise; checking or removing the row; removing or replacing the
    exercise; Finish; a reload.
- Advisory progression cues (#41, `src/domain/progression.ts`, Decisions
  `6a-A` and `6b-A`): expanded incomplete logger cards compute a single terse
  header line directly under `PR · Previous` (`Try 22 kg`, `Try 52,5 kg`,
  `Try BW +2,5 kg`, `Try BW`, `Try BW −5 kg`, or `Try +5 s`) purely from
  `draft.prefill`, the card's `entry` and `summaries[entry.exercise_id]?.previous`
  — zero new draft fields and zero `SNAPSHOT_VERSION` bump, so `/offline`
  works identically. A cue appears only when `draft.prefill` is true (never on
  a routine's first prescribed session, D2), `entry.target` is non-null with a
  matching unit, `countsTowardRecords(entry.exercise_id)` holds, `previous`
  has at least as many working sets as the card's non-warm-up row count (at
  least `1`), every set in `previous` met or beat `entry.target.max`, and (for
  load lifts) every previous set shared one known load (`loadKey` match; mixed
  or missing imported loads stay silent). Assisted `bw_plus` (`weight_kg < 0`)
  steps by `+5 kg` toward `0` and clamps at `0` (`BW`). The cue is strictly
  advisory (never mutates prefill, `#29` cascade, 1-tap Done or rest timers)
  and hides as soon as the card is complete, collapsed (`#28`), or working
  set 1's valid load already exceeds `previous`'s load (or valid hold duration
  already exceeds `previous`'s minimum hold).
- The header estimates the finish (#47, `src/domain/finish-estimate.ts`): now,
  the open sets at the routine's usual seconds per set, the rests still to
  start, and what is left of the running one. The goal is 5 to 10 minutes off
  at most, not a promise.
  - Seconds per set is the median of (duration − planned rests) / sets over
    the routine's latest five workouts. Those don't keep their rests, so the
    new workout's stand in (the phone's own included; 90 s for an exercise it
    doesn't have). It is worked out at Start and kept in the draft
    (`sec_per_set`): done again after a changed rest, it would cancel that out.
  - Optional sets count until deleted. A checked set has a rest only once it
    is valid, as above.
  - Without a usable workout (imports belong to no routine), with no set open
    or while the logger is locked, nothing shows. Both stored parts are
    optional, without a version bump. Start skips a past workout in the plans'
    `recent` that is broken in any part; the offline copy itself still opens.
    Reading the draft drops a broken `sec_per_set` and keeps the rest.
- A silent notification shows the workout under way (#31,
  `src/domain/workout-notification.ts`; how it is kept right is in ADR-002).
  Its title is the workout's, its text `Started 18:05`, `Rest until 18:42:30`
  while a rest runs, or `Rest over`. There is no countdown: a web app can't
  have one there. It is off until the owner turns on `Workout notification` in
  Settings; only that tap asks Android, and the choice stays on this phone
  (`lift-tracker:notification:v1`).
  - It says only what the phone has stored. While a window has a change the
    phone refused, that window holds the browser lock
    `lift-tracker:unstored` and nothing is shown, because other windows still
    read the older version. A frozen finish, a discard and a sign-out close
    it; a finish the server refuses brings it back.
  - The end of the rest is said by one plain timer in the page. While Android
    has the app asleep the text stays `Rest until …`, which is still true, and
    opening any page corrects it. It makes no sound.
  - Swiped away, it stays away until its text changes, or the app is opened
    anew. A tap returns to the workout and leaves the notification. From
    another page that is an ordinary move, with the same questions about an
    unstored workout or unsaved changes; on the logger nothing happens.
- Finish follows ADR-008. The frozen finish is sent only once the device
  has stored it; when storage refuses, nothing is sent and the owner
  chooses Try again (store, then send) or Back to editing. There is no
  send without a stored copy. A stored frozen finish found on load is
  retried once by itself; one held only in memory waits for Try again.
  Back to editing exists only there, because nothing was sent.
  The logger never submits `strong_import`.
- History is read on the server (`src/lib/history.ts`) in pages of 1,000
  rows (no more than PostgREST's `max_rows`) in `(started_at, id)` order.
  The first request counts the rows and the read continues until it has
  them all, so a smaller `max_rows` can't cut it short. `/` reads only the
  seven-column `HomeWorkoutSummary` projection across all sources
  (`loadHomeWorkouts`) with zero weigh-in reads; `/workout` reads only
  `id, started_at, exercises` (`loadWorkoutSummaries`) and gets only each
  exercise's Previous, records and custom exercises; `/history` sends the
  12-calendar-month strip and whole months newest first up to at least 20
  counted workouts (plus any later-dated workouts and any deep-linked
  `?workout=` target's whole month). Every owner page
  provides a `loading.tsx` route skeleton plus
  immediate client-side pending feedback on primary navigation, Resume,
  Start and Repeat controls (`useLinkStatus()` and `useTransition()`, with
  no inline styles, ADR-009) so navigation never feels dead even before
  route prefetch completes (#30, #16).
- The only device is the owner's Pixel 8: layouts are checked at 412 px
  wide with default text on `next build && next start`. Touch targets
  have px minimums and text is in rem.
  The rendered HTML carries no `style` attribute (B8). Next's route
  announcer sets its one inline style through the CSSOM, which
  `style-src` doesn't govern; no CSP violation is reported.
- The manifest is `src/app/manifest.ts`; `scripts/generate-icons.mjs`
  draws the icons, a loaded bar in dark mode's colours whose plates are sets
  (done, now, still to do), inside the maskable safe zone. A changed drawing
  gets a new file name, because Chrome can miss a change under the same one.

## ADR-014 — Presets, variant choices and custom workouts

Date: 2026-12-18 (#7, S4); one-off swaps added 2026-12-23 (#45); stored
arbitrary-N routine templates and `/routines` editor added 2026-12-25 (#33,
Decision 2B); Home with one workout in the big place and routines list moved
to Settings 2026-12-27 (#85); Home redesigned with rotation rail, pictograms,
set-blocks and inline variant controls 2026-12-29.
Applies ADR-007 and ADR-013.

- Routine templates live in `lift_tracker.routine_templates` (up to 20 per
  owner, immutable keys `A`/`B` or generated `r_<8hex>`, explicit `position`
  and `in_rotation`). With zero stored rows, reads synthesize the built-in
  `Workout A` and `Workout B` defaults at revision `0`; the first write seeds
  remaining untouched defaults atomically in one statement so deleted defaults
  do not resurrect on stale saves. Deleted `Workout A` or `Workout B` can be
  explicitly restored anytime under its original key (`restoreDefaultRoutine`),
  starting again at revision `1` (accepted two-tab limit: a tab or draft opened
  at revision `1` before a delete-plus-restore sees a matching revision `1`,
  noted for Slice 2b's `template_revision` check),
  and `Reset to default` resets title and slots while preserving the routine's
  `position` and `in_rotation`. Deleting the last remaining template is refused
  in normal single-tab use (two simultaneous deletes from separate tabs within
  milliseconds can still race without a database trigger/RPC, in which case an
  empty table falls back safely to defaults rather than stranding the owner),
  in-app recovery is available if a sole non-default row fails read validation,
  and deleting a template never alters past finished workouts or an active draft.
  Before the migration runs (`PGRST205` / `42P01`), reads degrade to the A/B
  defaults and Settings / `/routines` say editing isn't available right now.
  If the
  table read fails, `/workout`, `/history/report` and `/history/edit` keep
  working with defaults, `/progress` drops the plan column while ordering
  lifts with defaults, Settings keeps Export and Sign out working beside
  `Retry`, and Home keeps Resume, Discard and Custom workout
  working while skipping snapshot writes. Rolling back after any non-A/B
  workout is
  logged keeps the widened `routine_key` check in `src/domain/validate.ts`
  and `src/domain/types.ts` so waiting finishes and edits stay accepted.
- Routine management (#85 S5b): the routine list (numbered by place in the
  rotation, blank outside it, plus `+ New routine`, `Restore Workout A/B` and
  unreadable-row repair) lives in `/settings`. `/routines?key=<key>` edits one
  readable routine and `/routines?key=new` creates one below the 20-routine
  limit; `/routines` alone or any unknown/unreadable key redirects to
  `/settings`. One exercise opens at a time; `←` (to `/settings`), editable
  title and `Save` (grey until dirty) stay pinned at the top. Leaving with
  unsaved changes via `←`, tabs or links asks once (`Unsaved changes`, `Keep
  editing` / `Discard changes`, going on to the tapped target and returning
  focus on `Keep editing`; `Save`, `Delete` and `Reset` clear the check before
  moving, and leaving while a save is already in flight does not block
  navigation, matching `Edit`). Validation opens the
  first offending exercise, focuses its field, and marks other closed
  offending exercises with `!`. Rotation `↑`/`↓` arrows store the new order at
  once (stepping past routines outside the rotation, asking first if dirty,
  keeping the editor open with the new position and revision); the rotation
  switch waits for `Save`, and a new routine gets arrows after its first
  `Save`.
- Post-workout template update prompt (#33 part 2, Decision 8A as amended in
  Rev 4, `src/domain/template-diff.ts`): after a confirmed preset finish on
  live `/`, if `?saved=<id>&rev=<n>` names a finished preset whose routine
  loaded `ok` at that exact revision `n` (never on `unsupported`, `error`,
  `invalid`, deleted routines, missing/mismatched `rev`, or `/offline`), Home
  computes an additive-only structural diff on the server. It prompts only for
  added exercises (valid catalogue or custom exercises, up to the 30-slot cap,
  inserted deterministically directly after the matched slot logged before
  them or at index `0`) or more working sets on a matched slot (capped at
  `20`). Existing slots always keep their template order; a changed exercise
  order never prompts and never enters the proposed template (reordering and
  removals stay in `/routines`). It also ignores warm-ups, loads/reps, fewer
  working sets, unlogged slots, one-off `substitute_for` swaps (which map to
  their original slot for extra sets without rewriting the exercise), and
  second variants of the same multi-variant slot. Directly under the saved
  workout (no modal) stands one line per change with one `Update`, which saves
  via `saveRoutineTemplate` (never altering finished workouts) and gives way
  to `<title> updated` with one-tap `Undo` (writing the previous template back
  over the returned new revision) and `Edit routines`. Doing nothing leaves the
  routine untouched, and `changed` / `deleted` warns without overwriting. The
  restored-at-revision-`1` two-tab note above remains accepted because prompts
  are additive-only and explicitly confirmed.
- Without a draft, Home suggests the next rotating routine in `(position, key)`
  order after the latest finished rotating preset (`nextPreset`). Above the
  active workout stands a horizontal rotation rail (`homeRail` in
  `src/domain/home.ts`): rotating routines stay in canonical `(position, key)`
  order (`[A] → [B]`) connected by arrows, routines outside the rotation
  follow after a vertical rule without arrows, and a dashed `[+]` Custom tile
  stays pinned on the right. Colliding routine letters disambiguate with a
  1-based index (`W1`, `W2`). The suggested routine carries a red top bar; the
  selected tile inverts to ink and points into the workout stage below; a tap
  only switches the preview and starts nothing, keeping keyboard focus on the
  pressed tile. Before any rotating preset is finished (or when none rotate)
  no tile is selected and there is no Start until a tap. Non-rotating
  templates, deleted templates, custom workouts and imported sessions never
  disrupt the rotation. Start (naming the selected workout) and its error text
  stay pinned at the bottom above the 72 px tab bar (dropping the earlier
  `top-0` pin because switching moved above the workout). A routine that
  can't be read shows an alert row with the way to `/settings`; when none can
  be loaded, Retry and Custom stay.
- A routine slot with variants names its choice (B's dip and calf raise, A's
  finisher). Each exercise row on Home pairs its `ExerciseIcon` pictogram
  (updating live when a variant changes) with a consistent 2-line left lockup
  (name over set-blocks and target), leaving the right lane for variant
  controls (`variantControl` in `src/domain/home.ts`): 2-option slots whose
  derived differentiating labels fit within 11 characters render an inline
  2-button switch (`Machine | BW`, `Standing | Leg-press`); 3+ options or
  longer labels (such as A's `Copenhagen plank` / `Adductor squeeze` finisher)
  collapse to a native `<select>` picker with a disabled `Choose…` option while
  unchosen. The latest logged variant is remembered from history with nothing
  stored; a B that skipped the dip leaves the dip before it in effect. The dip
  has no default: until one is chosen for this start or found in a finished B,
  it highlights in red and Start asks for it. The choice is made before the
  draft exists, so the draft and finish state machines are unchanged.
- Replace in an open preset (ADR-013) is a one-off: the substitute stores
  `substitute_for`, the ID the slot started with, and Home's choice reads the
  substitute as that exercise, so the next session shows the usual variant.
  Everything else (History, Previous, records) uses the exercise done.
  Replacing twice keeps the first ID, and going back to it removes the field.
  Removing an exercise and adding another by hand stores nothing, so that does
  change the choice. The server accepts the field in presets only, a retried
  finish compares it, and editing keeps it.
- To undo move and Replace, put back only `src/components/logger/` from
  before them. The rest stays, `src/domain/` above all: stored workouts and
  waiting finishes have `substitute_for`, and without the code that reads,
  checks and writes it a finish is refused, or an edit of just the note
  erases it.
- The first B starts blank like the first A (D2). B's optional exercise is
  a slot of B, skipped by leaving it unchecked.
- One exercise ID has one metric. A catalogue ID is saved only with the
  catalogue's metric and timing. A new custom exercise's ID holds its
  metric and its name (`custom:reps:hipthrust`; kinds `reps`, `bw`,
  `hold`, `hold_side`), so two devices that name one exercise with
  different metrics before either saves keep two histories, and the same
  name with the same metric always continues one. The server refuses a
  custom ID whose kind isn't the exercise's metric (`validateWorkout`).
- A custom workout starts with a title and no exercises. A new name is
  reduced to its letters and digits, as its ID's name part is, and
  compared, so case, spaces, hyphens and punctuation, present, swapped or
  left out, never split a history. It is compared with every exercise the
  owner can log, and with Strong's spellings of catalogue ones
  (`src/domain/strong-labels.ts`). One match is offered instead, keeping
  its own ID; several are listed with their units for the owner to pick;
  a name that means only the import-only dip (D5) is refused.
- There is no exercises table. The picker is the catalogue, the owner's
  custom exercises (from finished workouts and stored routine templates,
  merged on `/`, `/workout`, `/history/edit` and `/routines` so template-only
  custom exercises cannot collide with another metric) and the imported ones
  the catalogue doesn't map, each in its own group and as last logged
  (`customExercises`), so it is the same on every device once saved. Entries
  that share a name show their unit. Historical catalogue IDs are never
  offered.
- Repeat (finished custom sessions only) makes a new unchecked draft with
  the title, order, set counts, warm-up flags and values, under a new ID and
  start; the note and empty exercises are left out, and the original is
  untouched. Like Start, it never replaces a draft that exists.

## ADR-015 — Navigation, attendance, weigh-ins and the graphs

Date: 2026-12-18 (#7, S5); attendance, weigh-ins and the lift graph
revised 2026-12-19 by the owner (#7, S7; the graph per #15); screen split
and history links revised 2026-12-20 (#16, F14); waist trend and clearing
one metric added 2026-12-21 (#40, F6); exercise picker grouped 2026-12-22
(#21); bodyweight lift graphs 2026-12-22 (#20, F12); `Edit` (#34) and the
recap (#44) 2026-12-23; export (#37) and stored routines (#33) 2026-12-25;
yearly attendance heatmap (#46), weekly muscle-group volume (#36) and
on-demand monthly training report (#50) 2026-12-26; the place beside a
change (#77) 2026-12-26; tabs at the bottom, `/settings`, Home's week,
`/weight`, `/progress`, `/progress/lift`, History and Monthly report
redesigned 2026-12-27 (#85). Applies ADR-007, ADR-009 and ADR-013.

- Four top-level routes share a labelled `<nav aria-label="Primary">`
  (`Home | History | Progress | Weight`, `aria-current="page"`), pinned to
  the bottom of the screen by `PageShell` and `/offline` alike (omitted on
  `/login`, 404, `No access`, `DataUnavailable` and `/workout`, where the
  timer takes its place). On `/offline`, `/history/report` activates the
  `Progress` tab. Each page's title is its own name; Home's is the date:
  - `/` (Home): start or resume a workout, below this week, reading
    `HomeWorkoutSummary` across all sources with no weigh-in reads. The week
    renders as a 7-cell Monday-to-Sunday dated punchcard (bold weekday letter
    and day number at the top of each cell): done days invert to ink with paper
    text and the saved workout's letter (its last word if one letter, else its
    first letter, and `+` for a custom, imported, or deleted-routine workout;
    of two on a day the later one shows), past rest days carry a diagonal
    hatch, today carries a red inset ring (with paper text when today is also
    done, red text and active draft letter or dot when open/in progress), and
    coming days stay plain paper. It counts distinct workouts up to today in
    Amsterdam (`counted`, `src/domain/attendance.ts`), and follows the clock,
    because the installed app can stay open overnight. On Home's exercise list
    and header load strip, filled ink squares denote planned sets and hollow
    squares denote optional slots (and in the active draft card, filled squares
    capped at 12 denote completed sets) — an intentional local distinction from
    `/progress`, where filled squares are done sets and hollow squares are
    remaining sets. Home owns a single `min-h-dvh` frame (`homeFrame`, live and
    `/offline`) so a 7-exercise routine with 2 routines and Custom fits on one
    Pixel 8 screen without scrolling while longer lists still scroll cleanly.
    Legacy `/?exercise=<id>` links redirect to `/progress/lift?exercise=<id>`
    (preserving `history=all`), and `/?exercise=` or `/?history=all` redirect
    to `/history` (`oldLink`, `src/lib/history-navigation.ts`). A confirmed
    finish arrives with `?saved=<id>` (plus `&rev=<n>` for presets that
    recorded `template_revision`): Home latches the save confirmation (and
    any matching live post-workout template update prompt, ADR-014) for that
    visit, with the workout's recap linking to its session, and strips `saved`
    and `rev` via `history.replaceState` (preserving hash and other params) so
    reloads and Back/Forward do not replay them. An ID that isn't in the
    history, and `/offline`, show the confirmation alone. So does the error
    screen when the history can't be read for the verified owner; `saved` and
    `rev` stay in the address there, so `Retry` brings back both the recap and
    any prompt.
  - `/history`: the 12-calendar-month strip and every finished workout,
    grouped by whole month newest first (with later-dated workouts on top
    under `Later`). Reads only `workouts` — no weigh-ins and no routines.
    Legacy `/history?exercise=<id>` links redirect to
    `/progress/lift?exercise=<id>` (preserving `history=all`); an empty
    `exercise` stays on `/history`. Collapsed workout rows show the day,
    title, floored duration (`<1m`, `42m`, `1h 15m`, omitted for zero-length
    Strong imports) and working-set count, opening in place (`<details>`) to
    show each exercise's change since last time, later-order context (#77),
    `PR` chips, note, `Repeat` (for custom workouts, with `Resume workout` if
    blocked), `Edit` (`/history/edit?workout=<id>`, ADR-008; omitted for
    imports; one exercise open at a time, sticky `←` and `Save` returning to
    the opened workout, and unsaved-changes confirmation before leaving) and
    `Delete…`. Whole months load up to at least 20 counted
    workouts; a linked older workout (`/history?workout=<id>#workout-<id>`)
    brings its whole month beside the preview (or shows a fallback notice if
    missing), keeping `Show all N workouts` and `Show recent`.
  - `/progress`: sets per muscle group this week against this week's plan and
    4-week average, a `<Month> report →` link to `/history/report`, and every
    logged lift with its 3-month value, change and sparkline. Reads `workouts`
    and `routine_templates` concurrently in isolation (`Promise.allSettled`):
    a routine read failure or an unreadable routine in rotation drops only the
    plan column to `–` and shows Home's message (`Retry` or `Edit routines`),
    while done sets, 4-week averages and lifts (ordered by built-in A and B on
    failure) still render.
  - `/progress/lift?exercise=<id>`: one lift's latest value, 3-month change,
    range-switchable chart (`3M | 1Y | All`), personal best and dated workout
    list (newest 20, then `Show all N workouts`), each row linking to its full
    session. Reads only `workouts`. Back returns to the same scroll position
    in `/progress` when opened from there. Empty or missing `exercise`
    redirects to `/progress`; an exercise without finished workouts shows its
    notice and a link to History (preserving `history=all`).
  - `/settings`, behind the icon beside Home's date (live only): the routine
    list (numbered by rotation order, linking to `/routines?key=` and
    `/routines?key=new`, with `Restore Workout A/B` and unreadable-row repair),
    Export, and `Sign out`. Reads `routine_templates` in isolation so Export
    and `Sign out` stay usable even when routines can't be loaded. `No access`
    and `DataUnavailable` keep a `Sign out` of their own, because nobody gets
    to Settings from there. A page without one gets it only in the warning
    that the phone refused to store a workout (ADR-013).
  - `/weight`: everything about weigh-ins: the fields, the trend below them
    and every weigh-in below that. Reads only `body_metrics`, no workouts.
    The day stands in the header as `Today` or its date, and a tap picks
    another. Until one is picked it follows the clock, because the installed
    app can stay open overnight.
- The recap (#44, `src/domain/recap.ts`) is derived on read, for Home's
  confirmation (`52m, 18 sets, 3 PRs`) and History alike. By then the
  draft is gone, so nothing in it can send a workout again (ADR-008).
  - Each workout is scored against strictly earlier ones, by start time;
    those that start together don't count for each other. Later workouts
    never change it, and editing or deleting an earlier one does.
  - PRs follow the logger (`liveFeedback`, ADR-013): a best at that load
    over every position. First attempts, ties, warm-ups, unknown loads and
    cardio never count, nor does a best for one position only. Per exercise
    and load only the best set gets the PR mark, so marks and total agree.
  - A preset also shows, beside an exercise, the change since the previous
    session of the same routine, all its entries taken together and only
    with the same number of working sets: total reps at the same loads
    (`+2 reps`), one load step for every set at the same reps and without
    assistance (`+2,5 kg`), or total seconds with the same timing
    (`+5 s/side`). Anything else shows nothing, and it never looks further
    back. Custom workouts and imports show no change.
  - A shown change also names the exercise's place when it came later than in
    that session (`3rd, was 1st`, #77); an earlier or equal place shows
    nothing. The place is the order of the cards at Finish, so an exercise
    done later counts only if its card was moved. It is context, not a cause:
    PRs, Previous, prefill and the template ignore it. The digest says that
    it lists exercises in the order of the workout.
- Server Action revalidation covers every route that reads the changed
  table: `finishWorkout` and `editWorkout` (when `saved`) and `deleteWorkout`
  revalidate `/`, `/history`, `/history/report`, `/progress`, `/progress/lift`,
  `/routines` and `/workout`;
  `saveWeighIn`, `deleteWeighIn` and `clearWeighInMetric` (when `cleared` or
  `stale`) revalidate `/weight` and `/history/report`;
  `saveRoutineTemplate`, `deleteRoutineTemplate`, `reorderRoutines`,
  `restoreDefaultRoutine` and `restoreDefaultRoutines` revalidate `/`,
  `/routines`, `/settings`, `/history/edit`, `/history/report`, `/progress`,
  `/progress/lift` and `/workout`.
- History's year strip (`src/domain/progress.ts`, `src/components/history-year-strip.tsx`)
  shows the last 12 calendar months ending with the current month in
  `Europe/Amsterdam` (adding empty months itself) over distinct workouts that
  started today or earlier (`counted`, `src/domain/attendance.ts`). Month
  counts, the header total (`N in 12 months`) and the month headings all
  count that same set (two workouts on one day count twice and share one
  black square; future days are not drawn; no tap interaction). Without a
  counted workout there is no strip. Workouts dated strictly after today
  stand on top under `Later` with their date, are always shown, and do not
  count toward the 20-workout whole-month preview. Month headings omit the
  current year and include earlier years.
- Sets this week (`src/domain/volume.ts`, `src/domain/progress.ts`,
  `src/components/progress-charts.tsx`) sits at the top of `/progress`. Done
  and 4-week average come from `summarizeWeeklyVolume` (all workout sources,
  deduplicated, warm-ups and `!countsTowardRecords` entries excluded,
  workouts dated after today excluded, using performed `exercise_id`). The
  weekly plan sums every slot's `sets` across rotating routines by
  `volumeGroupFor(slot.exercise_ids[0])` (no new setting or migration;
  built-in A and B when unseeded or unmigrated; `–` when nothing rotates,
  routines fail to read, or an unreadable routine is in rotation). One box
  per set shows done (ink), still to do (open outline) and over plan (extra
  grey), crossed by the orange 4-week average line, with done, plan and
  1-decimal average columns aligned under their own mark key. `Other` appears
  only when done, plan or 4-week average is non-zero.
- A weigh-in names only the fields typed: the upsert on `(owner_id,
  logged_date)` updates those columns, so a blank field keeps that day's
  stored value and a date never gets a second row. Weight and waist take
  one decimal, comma or point, and the server refuses rather than rounds
  (older two-decimal weights show rounded to one); a date after today in
  Europe/Amsterdam is refused. There is no Edit: picking a date that has a
  reading shows it as placeholders, and a save names only what is typed,
  so it never writes back a value another tab has changed since. When a
  selected date has both weight and waist stored, `/weight` offers `Clear
  weight` and `Clear waist` (`clearWeighInMetric`): an atomic conditional
  `UPDATE` matches the raw stored numeric value (including two-decimal
  legacy weights) and requires the sibling column to stay non-null so
  concurrent clears or replacement saves never breach
  `body_metrics_one_value` (ADR-007) or erase a newer reading; stale clears
  revalidate and show the refreshed day. Date, value inputs, Save and Clear
  buttons stay locked together while any save or clear is in flight. When
  only one metric is stored, Clear buttons stay hidden and deleting the day
  happens in the list: a weigh-in row swipes left to show Delete, and
  tapping it deletes (the swipe is the confirmation, D3 as revised) via a
  horizontal scroll-snap strip with no script or inline style, while Tab
  reaches Delete and scrolls it into view.
- The trend switches between `Weight` and `Waist` with one button that names
  the other, sharing `30D`, `90D`, `6M` or `All` ending today
  (Europe/Amsterdam), with `All` starting at the earliest reading for the
  selected metric (or today when none exists) and concise empty states in the
  chart's place, at its height (`No points in this range.`, or without any
  reading `No weight data.` / `No waist data.`). One figure heads it (`metricHead`): the
  7-day average when today has one, else the latest weight with its date; for
  the waist always the latest with its date.
  `Weight` shows daily dots and the 7-calendar-day rolling average
  (readings up to six days before the range feed its first days; an
  isolated single-day carried-in average with no observed dot renders as a
  hollow SVG marker and is named separately from observed weigh-ins in
  the SVG `aria-label`; a day without a reading in its window is a break in
  the line, never zero). `Waist` plots actual logged `cm` readings connected
  directly (`dots` + `line`, never inventing zero for missing days),
  aligned to the range domain and centred when `All` collapses to one day.
- Lift progress (`src/domain/lift-graph.ts`, `src/domain/progress.ts`,
  `src/components/progress-charts.tsx`, `src/components/lift-detail.tsx`,
  `src/components/trend-chart.tsx`) derives at most one point per counted
  finished workout (up to and including today in Amsterdam; later-dated
  workouts stay in the list only with no value or bold set). Progress orders
  lifts with `groupLoggedExercises` (by routine, then shared, then `Other
  lifts`), showing each lift's latest value (grey when older than 3 months,
  `–` when none), 3-month change (omitted with fewer than 2 points in 3M,
  `0` when unchanged), and a 3-month sparkline sharing one 3-month x-domain
  and ending in a black square.
  - Load and reps (#15): highest estimated 1RM by Epley (`load × (1 + reps /
    30)`; 1 rep is the load), requiring reps and load > 0.
  - Bodyweight lifts (#20): separate `BW reps` (load = 0) and `Weighted`
    (load > 0, reps breaking ties) series; assisted and unknown-load sets
    stay in the log only. The row and page open on the series of the latest
    workout with a point (`Weighted` when that workout has both), offering a
    `BW reps | Weighted` switch when both have counted points. When a
    weighted lift's 3-month start and end share the same load, its change is
    in reps.
  - Holds plot best seconds, with no bold set.
  - `/progress/lift` uses `TrendChart` (without reading squares, latest point
    in red) over `3M`, `1Y` and `All` (default `All`; every range ends today;
    empty ranges keep the chart's height and show `No points in this range.`;
    lifts with no counted point show the app's own explanation with no value,
    ranges or `Best`).
- Charts are client-side SVGs built from geometry, presentation attributes
  and classes (`src/components/trend-chart.tsx`, `progress-charts.tsx`,
  `history-year-strip.tsx`, `src/domain/chart.ts`), with no `style` attribute
  (ADR-009), each with a text `aria-label` that states its range and values.
- Weigh-ins are read in pages like workouts (`readAllPages`). When they can't
  be read, `/weight` says so as a whole, with `Retry`. On `/history/report`,
  `Promise.allSettled` isolates that failure (returned `{ ok: false }` or
  rejected) from workouts and access: Body metrics shows an unavailable
  notice, and everything else on the page keeps working.
- Export (#37, `src/domain/export.ts`, `src/components/export-section.tsx`)
  sits on `/settings` (live-only), always open. The AI Markdown digest
  (`30D | 90D | All`, default `90D`, anchored on `Europe/Amsterdam`) offers
  `Copy AI digest` (with a synchronous `Tap to copy` fallback, cleared on a
  range change, on leaving the page or on sign-out, for when mobile clipboard
  activation expires after the Server Action) and `Download .md`, applying a consistent `Europe/Amsterdam`
  as-of-today upper bound across every digest section while keeping earlier
  lifetime PRs (`recordsFor`), `★` new-PR markers (`recaps`) and 7-day
  rolling weight average carry-in (`rollingAverage`), and dividing
  fixed-range attendance by the full printed range. Visually separate below
  it, `Download full JSON backup` (`schema_version: 1`) always exports
  complete stored routines, workouts and weigh-ins (including valid rows
  dated after today) regardless of the digest range, omitting only database
  metadata (`owner_id`, `workouts.revision`, `body_metrics.id`,
  `routine_templates.revision`, `routine_templates.updated_at`). Temporary
  download `Blob` URLs revoke after 10 s or on unmount so mobile browsers
  never abort the download.
- On-demand monthly training report (#50, #85, `src/domain/monthly-report.ts`,
  `/history/report?month=YYYY-MM`, live-only in `LIVE_ONLY`, reached from
  `<Month> report →` on `/progress` under the `Progress` tab, returning to
  `/progress` via `←`): derived on read with no schema migration, isolating
  body-metrics and routines read failures (`loadHistoryPageData` +
  `loadRoutinesBestEffort`, falling back to `DEFAULT_ROUTINES`).
  - Month boundaries use `Europe/Amsterdam` local calendar dates; invalid,
    out-of-bounds or future `?month=` values fall back cleanly to the current
    month. The month in the header title is the native `<select>` month list
    (omitting the current year in the title, always including the year in the
    list), with `‹` and `›` stepping one month back or forward, gated via
    `GatedSlot` so sign-out hides the owner's month range. Keeping `month` in
    the URL preserves the inspected month across Back navigation from workout
    and lift links.
  - Strict temporal cutoff: workouts and body metrics dated after the target
    month's end (`today` when the month is in progress) are excluded before
    any calculation so past reports never change from later training or
    weigh-ins. Exercise grouping follows the **current** routine templates.
  - Partial-month comparison (Decision 7A): three top figures (`workouts`,
    `sets`, `PRs`) show signed deltas (`±0` when unchanged) against the same
    elapsed day span of the preceding calendar month
    (`vs 1–<d> <prev>`, clamping to `daysInPrevMonth`, replacing the separate
    `In progress` badge and `Active days` tile) while peak lift performance and
    body-metric averages compare against the full preceding month. Completed
    past months compare full month vs full preceding month (`vs <prev>`),
    handling year rollover (`Jan` vs `Dec`). Missing preceding-month baselines
    omit deltas and comparison labels.
  - Overview workout counts match `attendance()`, and PR counts and PR rows
    match `recaps()` over all workouts up to the cutoff date.
  - `Lifts` (`liftRows` in `src/domain/monthly-report.ts`) merges improved
    lifts (`e1rmPoints` for `weight_reps`, `bodyweightPoints` weighted then BW
    for `bw_plus` per `#20`, best seconds with matching timing for `duration`)
    and PR-only lifts into one row per lift: improved lifts first, then PR-only
    lifts alphabetically, so row PR counts always sum to the overview PR
    figure. The left column shows the change (omitting `e1RM`, which stays in
    `before → after` below the name); lifts with PRs open in place (`<details>`)
    to list each PR newest first (`→` to `/history?workout=<id>#workout-<id>`)
    followed by `Chart` (`→` to `/progress/lift?exercise=<id>`), while lifts
    without PRs link directly to `/progress/lift?exercise=<id>`. Empty when no
    lift improved or earned a PR, and omitted when empty.
  - `Less often` maps each working entry (ignoring warm-up-only entries) to its
    canonical ID `entry.substitute_for ?? entry.exercise_id`, partitions
    exercises by transitive closure over all slots of all current routines
    (counting each workout at most once per group, labelled by the unique
    shared slot `choice.label` or else the most-logged member's label),
    requires `>= 3` sessions in the preceding count-comparison window
    (`R2-N1`), and flags only groups at `0` or `<= prevCount / 2` as
    `<curr> vs <prev>` linking to `/progress/lift?exercise=<id>`. Omitted when
    no preceding-month baseline exists or no group dropped.
  - `Body` reports rounded 1-decimal monthly means (`roundWeight`) for `Weight`
    (`kg`) and `Waist` (`cm`) with unitless deltas vs the full preceding month
    only when both months have `>= 1` reading, omitting reading counts,
    `Trends →` and empty rows. The section is omitted when neither metric has a
    reading, and shows `"Weigh-ins can't be loaded right now. Try again later."`
    when the body-metrics read fails.

## ADR-016 — House style

Date: 2026-12-27 (#85); blue added 2026-12-28 (#94), red for holds the same
day (#91); Home rest-day hatch, pictograms and set-blocks added 2026-12-29.
Applies ADR-009 and ADR-013.

One look for the whole app: black on white, large plain type, red for what
needs the owner now. It must read at arm's length between two sets.

- `src/app/globals.css` holds the colours, by role, for light and dark, and
  the text sizes. Tailwind's own palette, corners and sizes are switched off
  there, so a class outside the style does nothing. Shared classes are in
  `src/components/styles.ts`, the frame and tabs in `page-frame.ts`, the
  signs in `icon.tsx`.
- Red (`now`): the next set, the main action, a problem, rest over, a hold
  at or past its set time or waiting for a tap, the latest point in a large
  chart. A running rest isn't red. Save is grey until there is something to
  save.
- Black (`ink`): done or selected, and confirming a delete or a discard,
  with the way back beside it. Dark mode turns ink and paper around.
- Grey fill: what can be tapped or typed in. On `/weight` the two fields stand
  on a line instead: what is typed there is that page's large figure. Orange
  (`average`): a 4-week average, nothing else. Blue (`cue`): the progression
  cue in the workout, nothing else; its words say it without the colour.
- Lists are lines: a 3 px rule above a part, a 1 px line between rows. No
  boxes, shadows or rounded corners. One joined switch for every either/or.
  Home's punchcard week uses `@utility rest-hatch` (backed by semantic
  `--hatch` in light and dark mode) for past rest days, and reuses
  `ExerciseIcon` pictograms and set-blocks for scanability.
- Public Sans through `next/font/google`: downloaded at build time and served
  from the app itself, so `font-src 'self'` stands and the offline copy has
  it. Equal-width digits in tables, timers and fields.
- Targets are at least 44 px. One focus ring for everything: 3 px in ink,
  white on red (`on-dark`), or `--paper` on `bg-ink` surfaces
  (`[--focus:var(--paper)]`) so light and dark modes keep contrast.
