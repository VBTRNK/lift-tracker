# Security

This repo handles real personal data, backed by the shared VibeTrunk Supabase
project (schema `lift_tracker`). The app has a single user, its owner. Every
table has row-level security, and each row is readable and writable only by
the user who owns it, while that user is on the schema's allow-list; any
other account sees nothing. The browser never
talks to Postgres directly: every database call runs on the server as the
signed-in user. See [`AGENTS.md`](AGENTS.md) for the invariants.

The app holds no Supabase secret key; only the publishable key is used, and
nothing secret appears in a tracked file.

If you notice something suspicious (an RLS gap, a CSP bypass, a vulnerable
dependency, a leaked credential), report it privately through GitHub's
[private vulnerability reporting](https://github.com/VBTRNK/lift-tracker/security/advisories/new)
rather than opening a public issue.
