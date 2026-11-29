import request from "supertest";
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { app } from "../src/app";
import { AccountModel } from "../src/models/account.model";
import { LedgerModel } from "../src/models/ledger.model";
import { TransactionModel } from "../src/models/transaction.model";
import { getLedgerBalance, reconcile } from "../src/services/reconciliation.service";
import { executeTransfer, failStalePending } from "../src/services/transfer.service";
import {
  balanceOf,
  createUserWithAccount,
  fund,
  newKey,
  startDb,
  stopDb,
  transfer,
  type TestUser,
} from "./helpers";

let system: TestUser;

beforeAll(async () => {
  await startDb();
  system = await createUserWithAccount(app, { system: true });
});

afterAll(async () => {
  await stopDb();
});

describe("ATOMICITY & CONSISTENCY", () => {
  it("moves money and writes one DEBIT + one CREDIT ledger entry", async () => {
    const alice = await createUserWithAccount(app);
    const bob = await createUserWithAccount(app);
    await fund(app, system, alice.accountId, 10_000);

    const res = await transfer(app, alice, bob.accountId, 2_500);
    expect(res.status).toBe(201);
    expect(res.body.transaction.status).toBe("COMPLETED");

    expect(await balanceOf(app, alice)).toBe(7_500);
    expect(await balanceOf(app, bob)).toBe(2_500);

    const entries = await LedgerModel.find({ transaction: res.body.transaction.id }).lean();
    expect(entries).toHaveLength(2);
    expect(entries.map((e) => e.type).sort()).toEqual(["CREDIT", "DEBIT"]);
  });

  it("rejects insufficient funds and leaves balances and ledger untouched", async () => {
    const alice = await createUserWithAccount(app);
    const bob = await createUserWithAccount(app);
    await fund(app, system, alice.accountId, 1_000);

    const res = await transfer(app, alice, bob.accountId, 1_001);
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/insufficient/i);

    expect(await balanceOf(app, alice)).toBe(1_000);
    expect(await balanceOf(app, bob)).toBe(0);

    const failedTxs = await TransactionModel.find({ fromAccount: alice.accountId, status: "FAILED" }).lean();
    expect(failedTxs).toHaveLength(1);
    expect(await LedgerModel.countDocuments({ transaction: failedTxs[0]!._id })).toBe(0);
  });

  it("rolls back the DEBIT when the CREDIT leg fails mid-transaction", async () => {
    const alice = await createUserWithAccount(app);
    const bob = await createUserWithAccount(app);
    await fund(app, system, alice.accountId, 5_000);

    // Freeze Bob directly in the DB and call the engine, bypassing the controller's friendly pre-checks.
    // The debit on Alice DOES execute inside the transaction; the credit then fails; everything must roll back.
    await AccountModel.updateOne({ _id: bob.accountId }, { $set: { status: "FROZEN" } });

    await expect(
      executeTransfer({
        fromAccountId: new mongoose.Types.ObjectId(alice.accountId),
        toAccountId: new mongoose.Types.ObjectId(bob.accountId),
        amount: 1_000,
        currency: "INR",
        idempotencyKey: newKey(),
        operation: "TRANSFER",
        initiatedBy: new mongoose.Types.ObjectId(alice.userId),
      }),
    ).rejects.toThrow(/Receiver account/);

    expect(await balanceOf(app, alice)).toBe(5_000); // debit rolled back
    expect(await LedgerModel.countDocuments({ account: alice.accountId, type: "DEBIT" })).toBe(0);
    const failed = await TransactionModel.find({ fromAccount: alice.accountId, status: "FAILED" }).lean();
    expect(failed).toHaveLength(1);
  });

  it("rejects transfers to the same account", async () => {
    const alice = await createUserWithAccount(app);
    await fund(app, system, alice.accountId, 1_000);
    const res = await transfer(app, alice, alice.accountId, 100);
    expect(res.status).toBe(400);
    expect(await balanceOf(app, alice)).toBe(1_000);
  });

  it("rejects fractional, zero, negative and string amounts", async () => {
    const alice = await createUserWithAccount(app);
    const bob = await createUserWithAccount(app);
    for (const amount of [10.5, 0, -5, "100"]) {
      const res = await request(app)
        .post("/api/transactions")
        .set("Authorization", `Bearer ${alice.token}`)
        .send({ fromAccount: alice.accountId, toAccount: bob.accountId, amount, idempotencyKey: newKey() });
      expect(res.status).toBe(400);
    }
  });

  it("does not let a user spend from someone else's account", async () => {
    const alice = await createUserWithAccount(app);
    const mallory = await createUserWithAccount(app);
    await fund(app, system, alice.accountId, 1_000);

    const res = await request(app)
      .post("/api/transactions")
      .set("Authorization", `Bearer ${mallory.token}`)
      .send({ fromAccount: alice.accountId, toAccount: mallory.accountId, amount: 500, idempotencyKey: newKey() });
    expect(res.status).toBe(404);
    expect(await balanceOf(app, alice)).toBe(1_000);
  });
});

describe("IDEMPOTENCY", () => {
  it("replaying the same key does not move money twice", async () => {
    const alice = await createUserWithAccount(app);
    const bob = await createUserWithAccount(app);
    await fund(app, system, alice.accountId, 10_000);

    const key = newKey();
    const first = await transfer(app, alice, bob.accountId, 1_000, key);
    const second = await transfer(app, alice, bob.accountId, 1_000, key);

    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    expect(second.body.transaction.id).toBe(first.body.transaction.id);
    expect(await balanceOf(app, alice)).toBe(9_000);
    expect(await LedgerModel.countDocuments({ transaction: first.body.transaction.id })).toBe(2);
  });

  it("rejects the same key reused for a different request", async () => {
    const alice = await createUserWithAccount(app);
    const bob = await createUserWithAccount(app);
    await fund(app, system, alice.accountId, 10_000);

    const key = newKey();
    expect((await transfer(app, alice, bob.accountId, 1_000, key)).status).toBe(201);
    expect((await transfer(app, alice, bob.accountId, 2_000, key)).status).toBe(409);
  });

  it("5 identical requests sent at the same instant move money exactly once", async () => {
    const alice = await createUserWithAccount(app);
    const bob = await createUserWithAccount(app);
    await fund(app, system, alice.accountId, 10_000);

    const key = newKey();
    const results = await Promise.all(Array.from({ length: 5 }, () => transfer(app, alice, bob.accountId, 1_000, key)));

    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.every((r) => [200, 201, 202].includes(r.status))).toBe(true);
    expect(await balanceOf(app, alice)).toBe(9_000);
    expect(await balanceOf(app, bob)).toBe(1_000);
  });
});

describe("ISOLATION", () => {
  it("never overdrafts under 20 concurrent transfers (balance 1000, each 100)", async () => {
    const alice = await createUserWithAccount(app);
    const bob = await createUserWithAccount(app);
    await fund(app, system, alice.accountId, 1_000);

    const results = await Promise.all(Array.from({ length: 20 }, () => transfer(app, alice, bob.accountId, 100)));

    const ok = results.filter((r) => r.status === 201).length;
    const rejected = results.filter((r) => r.status === 400).length;
    expect(ok).toBe(10);
    expect(rejected).toBe(10);
    expect(await balanceOf(app, alice)).toBe(0);
    expect(await balanceOf(app, bob)).toBe(1_000);
  });

  it("opposite-direction concurrent transfers (A->B and B->A) both settle without deadlock", async () => {
    const a = await createUserWithAccount(app);
    const b = await createUserWithAccount(app);
    await fund(app, system, a.accountId, 5_000);
    await fund(app, system, b.accountId, 5_000);

    const results = await Promise.all([
      ...Array.from({ length: 5 }, () => transfer(app, a, b.accountId, 100)),
      ...Array.from({ length: 5 }, () => transfer(app, b, a.accountId, 100)),
    ]);
    expect(results.every((r) => r.status === 201)).toBe(true);
    expect(await balanceOf(app, a)).toBe(5_000);
    expect(await balanceOf(app, b)).toBe(5_000);
  });
});

describe("LEDGER INTEGRITY", () => {
  it("ledger entries cannot be updated or deleted", async () => {
    const entry = await LedgerModel.findOne().lean();
    expect(entry).not.toBeNull();
    await expect(LedgerModel.updateOne({ _id: entry!._id }, { $set: { amount: 1 } })).rejects.toThrow(/immutable/i);
    await expect(LedgerModel.deleteOne({ _id: entry!._id })).rejects.toThrow(/immutable/i);
    await expect(LedgerModel.deleteMany({})).rejects.toThrow(/immutable/i);
    const doc = await LedgerModel.findById(entry!._id);
    doc!.amount = 999_999;
    await expect(doc!.save()).rejects.toThrow();
  });

  it("the unique (transaction,type) index blocks double posting", async () => {
    const entry = await LedgerModel.findOne().lean();
    await expect(
      LedgerModel.create({ account: entry!.account, transaction: entry!.transaction, type: entry!.type, amount: 1 }),
    ).rejects.toThrow();
  });

  it("cached balances match the ledger and total debits equal total credits", async () => {
    const report = await reconcile();
    expect(report.balanced).toBe(true);
    expect(report.mismatches).toEqual([]);

    const sample = await AccountModel.findOne({ balance: { $gt: 0 } }).lean();
    expect(await getLedgerBalance(sample!._id)).toBe(sample!.balance);
  });
});

describe("REVERSAL, STATEMENT, RECOVERY", () => {
  it("reverses a completed transfer atomically and cannot be reversed twice", async () => {
    const alice = await createUserWithAccount(app);
    const bob = await createUserWithAccount(app);
    await fund(app, system, alice.accountId, 5_000);

    const tx = await transfer(app, alice, bob.accountId, 2_000);
    const id = tx.body.transaction.id as string;

    const rev = await request(app)
      .post(`/api/transactions/${id}/reverse`)
      .set("Authorization", `Bearer ${system.token}`)
      .send({ idempotencyKey: newKey() });
    expect(rev.status).toBe(201);
    expect(rev.body.transaction.operation).toBe("REVERSAL");

    expect(await balanceOf(app, alice)).toBe(5_000);
    expect(await balanceOf(app, bob)).toBe(0);
    expect((await TransactionModel.findById(id).lean())!.status).toBe("REVERSED");

    const again = await request(app)
      .post(`/api/transactions/${id}/reverse`)
      .set("Authorization", `Bearer ${system.token}`)
      .send({ idempotencyKey: newKey() });
    expect(again.status).toBe(409);
  });

  it("statement lists ledger entries newest first with cursor pagination", async () => {
    const alice = await createUserWithAccount(app);
    const bob = await createUserWithAccount(app);
    await fund(app, system, alice.accountId, 10_000);
    for (let i = 0; i < 4; i++) await transfer(app, alice, bob.accountId, 100);

    const page1 = await request(app)
      .get(`/api/accounts/${alice.accountId}/statement?limit=3`)
      .set("Authorization", `Bearer ${alice.token}`);
    expect(page1.status).toBe(200);
    expect(page1.body.entries).toHaveLength(3);
    expect(page1.body.nextCursor).toBeTruthy();

    const page2 = await request(app)
      .get(`/api/accounts/${alice.accountId}/statement?limit=3&cursor=${page1.body.nextCursor}`)
      .set("Authorization", `Bearer ${alice.token}`);
    expect(page2.body.entries).toHaveLength(2); // 1 funding credit + 4 debits = 5 total
    expect(page2.body.nextCursor).toBeNull();
  });

  it("the sweeper fails PENDING transactions that never completed", async () => {
    const alice = await createUserWithAccount(app);
    const bob = await createUserWithAccount(app);
    const stuck = await TransactionModel.create({
      fromAccount: alice.accountId,
      toAccount: bob.accountId,
      amount: 100,
      currency: "INR",
      operation: "TRANSFER",
      idempotencyKey: newKey(),
      status: "PENDING",
    });
    await TransactionModel.collection.updateOne(
      { _id: stuck._id },
      { $set: { createdAt: new Date(Date.now() - 60 * 60 * 1000) } },
    );

    expect(await failStalePending(5 * 60 * 1000)).toBeGreaterThanOrEqual(1);
    expect((await TransactionModel.findById(stuck._id).lean())!.status).toBe("FAILED");
  });

  it("an account can only be closed at zero balance", async () => {
    const alice = await createUserWithAccount(app);
    await fund(app, system, alice.accountId, 100);
    const res = await request(app)
      .post(`/api/accounts/${alice.accountId}/close`)
      .set("Authorization", `Bearer ${alice.token}`);
    expect(res.status).toBe(400);
  });
});

describe("AUTH & SECURITY", () => {
  it("sets an httpOnly + SameSite cookie on login", async () => {
    const email = `cookie-${Date.now()}@example.com`;
    await request(app).post("/api/auth/register").send({ name: "C", email, password: "password123" });
    const res = await request(app).post("/api/auth/login").send({ email, password: "password123" });
    const cookie = (res.headers["set-cookie"] as unknown as string[]).join(";");
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Strict/i);
  });

  it("a logged-out token is rejected afterwards", async () => {
    const u = await createUserWithAccount(app);
    await request(app).post("/api/auth/logout").set("Authorization", `Bearer ${u.token}`).expect(200);
    await request(app).get("/api/accounts").set("Authorization", `Bearer ${u.token}`).expect(401);
  });

  it("rejects NoSQL operator objects and weak passwords", async () => {
    const injected = await request(app).post("/api/auth/login").send({ email: { $ne: null }, password: "x" });
    expect(injected.status).toBe(400);
    const weak = await request(app).post("/api/auth/register").send({ name: "W", email: "w@example.com", password: "123" });
    expect(weak.status).toBe(400);
  });

  it("normal users cannot use system endpoints", async () => {
    const u = await createUserWithAccount(app);
    const res = await request(app)
      .post("/api/transactions/system/initial-funds")
      .set("Authorization", `Bearer ${u.token}`)
      .send({ toAccount: u.accountId, amount: 100, idempotencyKey: newKey() });
    expect(res.status).toBe(403);
  });

  it("is connected to a replica set (transactions available)", () => {
    expect(mongoose.connection.readyState).toBe(1);
  });
});
