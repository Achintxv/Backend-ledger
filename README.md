# Banking & Transaction System Backend (TypeScript)

A banking backend built with **Node.js, Express 5, TypeScript and MongoDB**. Money moves through a **double-entry ledger**, every transfer is **idempotent**, and each transfer runs inside a **MongoDB ACID transaction**.

## ACID: how each property is achieved

| Property | How |
|---|---|
| **Atomicity** | Debit, credit, both ledger entries and the `PENDING → COMPLETED` flip happen inside one `session.withTransaction`. Any failure rolls all of it back. |
| **Consistency** | Amounts are **integer paise** (no floating point). The sender is debited with a single conditional update (`status: ACTIVE`, `balance >= amount`), so an account can never be overdrawn. A unique index on ledger `(transaction, type)` makes double-posting impossible. A reconciliation check verifies cached balances against the ledger and total debits against total credits. |
| **Isolation** | Transactions use `readConcern: snapshot`. Concurrent transfers touching the same account conflict at the database; the driver retries the loser, which then sees the winner's committed balance. |
| **Durability** | `writeConcern: majority` on the connection and on every transaction. The app refuses to start on a standalone MongoDB (transactions need a replica set). |

Idempotency (not part of ACID, but essential for payments): the client sends an `idempotencyKey`; a unique index guarantees one execution per key even when identical requests race. Reusing a key for a *different* request returns `409`.

## Quick start

```bash
npm install
cp .env.example .env            # then set JWT_SECRET (32+ chars)
npm run seed:system -- admin@bank.com 'a-strong-password'
npm run dev
```

Scripts: `dev`, `build`, `start`, `typecheck`, `test`, `reconcile`, `seed:system`.

## Money format

All amounts are **integers in paise** (`1050` = INR 10.50). Responses include `amount` (paise) and `amountFormatted`. Fractional amounts are rejected with `400`.

## API

Auth is a JWT in an **httpOnly, SameSite=Strict** cookie, or an `Authorization: Bearer <token>` header (the login/register response also returns the token for non-browser clients).

| Method | Endpoint | Access | Description |
|---|---|---|---|
| POST | `/api/auth/register` | Public | Register (password 8–72 chars) |
| POST | `/api/auth/login` | Public | Login |
| POST | `/api/auth/logout` | User | Revokes the token (stored by `jti` until it expires) |
| POST | `/api/accounts` | User | Open an account (max `MAX_ACCOUNTS_PER_USER`) |
| GET | `/api/accounts` | User | List my accounts |
| GET | `/api/accounts/balance/:accountId` | User | Balance |
| GET | `/api/accounts/:accountId/statement?limit=&cursor=` | User | Ledger entries, newest first, cursor-paginated |
| POST | `/api/accounts/:accountId/close` | User | Close (balance must be 0) |
| PATCH | `/api/accounts/:accountId/status` | System | `ACTIVE` / `FROZEN` |
| POST | `/api/transactions` | User | Transfer `{ fromAccount, toAccount, amount, idempotencyKey }` |
| GET | `/api/transactions/:transactionId` | User | View a transaction you are party to |
| POST | `/api/transactions/system/initial-funds` | System | Credit an account from the system account |
| POST | `/api/transactions/:transactionId/reverse` | System | Reverse a `COMPLETED` transfer `{ idempotencyKey }` |
| GET | `/api/transactions/system/reconcile` | System | Ledger vs cached balances (200 = consistent, 500 = problem) |
| GET | `/health` | Public | Liveness + DB state |

Example:

```bash
curl -X POST localhost:3000/api/transactions \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"fromAccount":"<id>","toAccount":"<id>","amount":2500,"idempotencyKey":"'$(uuidgen)'"}'
```

Status codes for transfers: `201` created, `200` idempotent replay of a completed transfer, `202` same key still processing, `400` validation / insufficient funds, `404` account not found, `409` key reused for a different request or previously failed.

## Project structure

```
src/
├── config/        env.ts (zod-validated), db.ts (connect + replica-set check + index init)
├── models/        user, account, ledger (immutable), transaction, token blacklist
├── schemas/       zod request validation
├── services/      transfer.service.ts (the ACID engine), reconciliation, email, notification
├── controllers/   thin HTTP layer
├── middleware/    auth, error handling, rate limiting
├── routes/
├── scripts/       reconcile, create-system-user
├── app.ts / server.ts
tests/             vitest + supertest on an in-memory replica set
```

## Tests

```bash
npm test
```

Runs against `mongodb-memory-server` as a replica set (the first run downloads a `mongod` binary, so it needs internet once). The suite covers: atomic ledger writes, rollback of the debit when the credit fails, insufficient funds, idempotent replays, **5 identical requests at the same instant**, **20 concurrent transfers never overdrafting**, opposite-direction transfers without deadlock, ledger immutability, reconciliation, reversal, statement pagination, stale-`PENDING` recovery, and auth/security behaviour.

## Design decisions

- **Cached balance + ledger.** Each account stores a `balance` updated in the same transaction as the ledger entries, so reads and the overdraft check are O(1) instead of summing the whole ledger. The ledger stays the source of truth, and `npm run reconcile` (or the reconcile endpoint) proves they agree.
- **Only the system account can go negative**, since it is where money enters the system.
- **Emails never affect transfer results.** They are sent after commit and failures are only logged.
- **Crash recovery.** A `PENDING` transaction older than `PENDING_TIMEOUT_MS` is marked `FAILED` by a background sweeper. This is safe because money movement and the `COMPLETED` flip commit atomically.
- **Failed transfers need a new idempotency key**, so a retry can never silently change the outcome of an earlier attempt.

## Security

httpOnly + SameSite cookies, `helmet`, rate limiting on auth and transfer endpoints, zod validation on every input (which also blocks NoSQL operator injection), bcrypt (cost 12) with constant-time-ish login for unknown users, JWT pinned to HS256 with a `jti`, secrets validated at startup, no stack traces in responses, account existence never leaked across users.

**Ledger immutability** is enforced in Mongoose hooks. For production also give the application's MongoDB user insert/find-only privileges on the `ledgers` collection, so even a bug or compromised app code cannot rewrite history.

## Known limitations / next steps

- Single currency per transfer (no FX).
- Access tokens only (1h default); add refresh-token rotation for long sessions.
- No daily/monthly limits, KYC, or 2FA.
- Emails are sent inline after commit; a transactional outbox + queue would make them durable.
- Run the reconcile script on a schedule and alert on failure.
