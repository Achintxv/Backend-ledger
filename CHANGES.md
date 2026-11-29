# Changes from v1 (JavaScript) to v2 (TypeScript)

## Bugs fixed
1. `getBalance(session)` awaited the aggregate before calling `.session()`, so every transfer threw and failed. Balance is now maintained atomically and the ledger aggregate is only used for verification.
2. Initial funding could never succeed (system account had balance 0 and hit the insufficient-funds check). Only the system account may now go negative.
3. Self-transfers are rejected.
4. A failing email no longer turns a committed transfer into a 500.
5. `Readme.md` was listed in `.gitignore`, so the README was never pushed.

## ACID hardening
- Transactions run with `snapshot` read concern and `majority` write concern; startup fails clearly on a standalone MongoDB.
- Money is integer paise end to end.
- Atomic conditional debit prevents overdrafts under concurrency.
- Unique `(transaction, type)` ledger index prevents double posting.
- Stale `PENDING` sweeper; reconciliation service, script and endpoint.
- Reversal flow (flips original to `REVERSED` inside the same DB transaction).

## Security
- httpOnly / SameSite / secure cookies, `helmet`, rate limiting, zod validation, 8+ char passwords, startup env validation, global error handler, token blacklist by `jti` with TTL, 1h tokens, constant-time login for unknown emails.

## Features
- Statement with cursor pagination, get-transaction, close account, freeze/unfreeze, per-transfer limit, max accounts per user, `/health`.

## Tooling
- Full TypeScript (strict), vitest + supertest + in-memory replica set tests, Dockerfile, docker-compose with a replica set, `.env.example`, seed script for the system user.
