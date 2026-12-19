# AGENTS.md

Canonical instructions for every agent (Codex and Claude) in this repo.
`CLAUDE.md` imports this file; edit it here. Open work is GitHub issues.

## Project

Lift Tracker is a personal workout log with repeatable routines, lift records
and weight trends. It is a tool in the [VibeTrunk](https://vibetrunk.com)
hub; add no coupling to `VBTRNK/home` beyond its tools-list entry and the
shared Supabase project.

- Stack: Next.js (App Router), React, TypeScript (strict), Tailwind CSS,
  Node 24.
- Hosting: Vercel project `lift-tracker`, at
  `https://lift-tracker.vibetrunk.com` once live.
- Backend: the shared VibeTrunk Supabase project, schema `lift_tracker` (not
  `public`), no Realtime. Row-level security is on for every table; the
  browser never talks to Postgres directly. Every database call runs on the
  server (Server Components, Server Actions, `src/proxy.ts`) as the signed-in
  user with the publishable key; the app holds no secret key.
- A hobby project and a deliberate learning project in production-grade
  practice: clear structure, decisions recorded in `docs/decisions.md`.

## Invariants

These must never be violated; security and data integrity win over
convenience.

- No secret in a tracked file, a log or a browser bundle. `.env.example`
  documents the shape only.
- The Content-Security-Policy stays as strict as the app allows; loosen it
  per origin, never with a wildcard. It is set only in `src/proxy.ts`, never
  in `vercel.json`.
- Every table has row-level security. Only the publishable key reaches the
  browser; the app has no secret key.
- Only the owner uses the app (ADR-005). Every row belongs to one signed-in
  user, and RLS lets that user read or change it only while they are on the
  schema's allow-list. No public, shared or anonymous reads.
- Personal data (real workout logs, exports, imports) never enters this
  public repo: not in code, fixtures, docs, issues or PRs. Tests use made-up
  data.

Changing a rule, invariant or public contract means recording it in
`docs/decisions.md`.

## Commands

- `npm install`, `npm run dev`, `npm run build`, `npm run lint`,
  `npm run typecheck`, `npm run test:hooks`, `npm test` (unit tests,
  ADR-011), `npm run check:migrations`, `npm run db:start` / `db:stop`
  (local Supabase stack, needs Docker), `npm run test:db` (pgTAP, ADR-012),
  `npm run test:import` (the import's write path on the local stack),
  `node scripts/strong-import.ts <path>` (local dry run; `--env <file>
  [--write]` targets a database; never through npm, ADR-010).
- `npm run verify` runs every local check (lint, typecheck, migration names,
  hook and unit tests, the local stack with the database and import tests,
  build); run it once per round of changes. Docker Desktop's engine must be
  running.

## Workspace and branches

- `main` is protected: squash merges only; `scan` (gitleaks), `verify` and
  `audit` must pass.
  Branch (`feat/`, `fix/`, `docs/`, ...) and open a PR; the owner reviews and
  merges. Branches auto-delete on merge. Use conventional commit prefixes.
- Never commit, push, deploy or change hosted state without the owner's
  authorization for that change.

## Release

A merge to `main` deploys to production through Vercel's Git integration. The
merge authorizes that deploy only; other hosted changes need their own yes.
Never run `vercel deploy` or `vercel --prod` by hand unless asked.

## Database

- Migrations are `supabase/migrations/<version>_lift_tracker_<slug>.sql` and
  reach the shared project only through the `apply-migrations` workflow in
  `VBTRNK/supabase`, in the order ADR-004 gives. The owner merges both PRs
  and gives both approvals. Never push from this repo or a terminal.
- Schema and access rules: ADR-012. A schema change ships with its pgTAP
  tests, and the rights sweep's checked-in lists change with it.
- `catalogue-parity` stays red on a migration PR until the catalogue PR
  merges (ADR-004).
- New code degrades gracefully against the old schema until its migration is
  live.

## Agent safety

- Hooks in `.claude/hooks/`, `.codex/hooks/` and `.agents/hooks/` block
  destructive commands (forced deletes, force push, remote branch deletion,
  hard reset, forced clean, broad checkout discards, forced branch deletion,
  downloads piped into an interpreter). What they enforce is non-negotiable;
  changing a guard needs a PR the owner asked for. Codex hooks and rules need
  the repo to be trusted.
- After changing `.codex/rules/project.rules`, run `codex execpolicy check` on
  it: one failing `match` example makes Codex drop the whole file.
- Never auto-allowed: `git commit`, `git push`, state-changing `gh` commands
  (merge, close, comment, rerun, cancel, delete), `supabase functions
  deploy`, real `db push`, `db reset`, `migration repair` and `secrets set`.
- Dependabot waits 5 days after a release; review any manual install in its
  PR diff.

## Documentation map

`README.md` is the current state, `docs/decisions.md` the rules and their
reasons, GitHub issues the open work, and the PR description the narrative.
