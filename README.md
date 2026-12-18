# Lift Tracker

A personal workout log with repeatable routines, lift records and weight
trends. A tool in the [VibeTrunk](https://vibetrunk.com) hub.

Not live yet.

## What it is now

An empty Next.js app shell: one placeholder page behind a strict,
per-request Content-Security-Policy, plus the agent-safety and
secret-hygiene layer. No features, sign-in or database tables yet. When they
come, the app has one user, its owner.

## Local development

Requires Node 24.

```sh
npm install
npm run dev      # http://localhost:3000
npm run verify   # lint, typecheck, hook tests, build
```

Supabase settings go in `.env.local` (ignored); `.env.example` shows the
shape. The shell runs without them.

## More

- [`AGENTS.md`](AGENTS.md): instructions for agents and contributors.
- [`docs/decisions.md`](docs/decisions.md): the rules and why.
- [`SECURITY.md`](SECURITY.md): reporting a problem.
