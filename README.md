# Lift Tracker

A personal workout log with repeatable routines, lift records and weight
trends. A tool in the [VibeTrunk](https://vibetrunk.com) hub.

Not live yet.

## What it is now

An app shell behind a strict, per-request Content-Security-Policy, plus the
agent-safety and secret-hygiene layer. No screens, sign-in or database
tables yet. Under the hood, the workout model is in place, tested but not
wired to any screen: the exercise catalogue and routines A and B
(`src/domain/`), Previous, records, attendance, the weight trend and
finish checks, and a dry run of the Strong import (`src/import/`). The app
has one user, its owner.

## Local development

Requires Node 24.

```sh
npm install
npm run dev      # http://localhost:3000
npm test         # unit tests
npm run verify   # lint, typecheck, hook tests, unit tests, build
```

Dry run of a Strong export, local only, printing counts:
`npm run import:strong -- <path to the export CSV>`. The export stays
outside the repo.

Supabase settings go in `.env.local` (ignored); `.env.example` shows the
shape. The shell runs without them.

## More

- [`AGENTS.md`](AGENTS.md): instructions for agents and contributors.
- [`docs/decisions.md`](docs/decisions.md): the rules and why.
- [`SECURITY.md`](SECURITY.md): reporting a problem.
