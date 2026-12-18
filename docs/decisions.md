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
  hosted migration route is an open setup decision.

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
- Consequence: `.env.example` lists only the URL and publishable key. The
  sign-in design (who may have an account) is decided with the first
  feature, before any table exists.
