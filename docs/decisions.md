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

Date: 2026-12-18 (scaffold)

- Stack: Next.js 16.5 (App Router), React 19.3, TypeScript strict, Tailwind
  CSS 4, ESLint (`eslint-config-next`), Node 24, set up as in
  `VBTRNK/tfh-admin` (its ADR-007). Next.js 16.5.1 was the newest release
  past Dependabot's 5-day cooldown at scaffold time. `npm run verify` runs
  every local check.
- Next.js needs a per-request nonce on its scripts, so the CSP is built in
  `src/proxy.ts` from `src/lib/csp.ts` and `vercel.json` carries the other
  security headers but no CSP: a response has exactly one policy.
- Policy: `script-src 'self' 'nonce-…' 'strict-dynamic'`, styles by `'self'`
  and nonce, `connect-src 'self' https://cfkdtgjmqpgpatbvfxau.supabase.co`
  (the shared project, no `wss:` without Realtime), `form-action 'self'`,
  `object-src`/`base-uri 'none'`, `frame-ancestors 'none'`,
  `upgrade-insecure-requests`. No `unsafe-inline`, no wildcard. Only
  `next dev` adds `'unsafe-eval'` and inline styles and drops the upgrade.
- The root layout renders per request so Next.js can put the nonce on its
  scripts; the app has its own 404 page because the built-in one uses inline
  styles. Every response is `Cache-Control: private, no-store`.
- `agentRules: false` in `next.config.ts`: otherwise `next dev` appends a
  managed block to `AGENTS.md`.

## ADR-003 — Owner-only data, no secret key

Date: 2026-12-18 (scaffold; owner's Decision 1: A)

- App data is private to its owner: every table in `lift_tracker` has a user
  column tied to `auth.uid()`, and RLS lets only that user select, insert,
  update or delete their rows. No public, shared or anonymous reads.
- Every database call runs on the server as the signed-in user with the
  publishable key. The app holds no Supabase secret key: RLS alone enforces
  ownership, and a key that bypasses RLS would only add risk.
- Personal data never enters this public repo; real imports are handled
  outside it, later.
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
- Not built yet: the `lift_tracker_ref` input and this repo's
  `catalogue-parity` check arrive with the first migration, copied from
  `VBTRNK/supabase#109` and tfh-admin.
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
  runs `npm run verify` (lint, typecheck, hook tests, build), and `audit`
  runs `npm audit --audit-level=high` over all dependencies, dev tools
  included, because they run on agents' machines. Both are required checks
  on `main` next to `scan`.
- Why: Dependabot opens npm PRs weekly; without a required build check, a
  breaking bump would surface only as a failed deploy after the merge.
- A new upstream advisory fails `audit` on every PR until it is fixed; that
  is intended.
- With the first migration, `verify` gains a local Supabase stack and the
  RLS tests ADR-005 requires.
