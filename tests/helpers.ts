import mongoose from "mongoose";
import { expect } from "vitest";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import request from "supertest";
import type { Express } from "express";
import { UserModel } from "../src/models/user.model";

let replSet: MongoMemoryReplSet | undefined;

/** Starts an in-memory single-node REPLICA SET (transactions need one) and connects mongoose to it. */
export async function startDb(): Promise<void> {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
  await mongoose.connect(replSet.getUri(), { writeConcern: { w: "majority" } });
  await Promise.all(Object.values(mongoose.models).map((m) => m.init()));
}

export async function stopDb(): Promise<void> {
  await mongoose.disconnect();
  await replSet?.stop();
}

export interface TestUser {
  token: string;
  userId: string;
  accountId: string;
}

let counter = 0;

export async function createUserWithAccount(app: Express, opts: { system?: boolean } = {}): Promise<TestUser> {
  counter += 1;
  const email = `user${counter}-${Date.now()}@example.com`;
  const password = "password123";

  let userId: string;
  if (opts.system) {
    // System users cannot be created through the API; seed them directly (as in production).
    const user = await UserModel.create({ name: "System", email, password, systemUser: true });
    userId = user._id.toString();
  } else {
    const reg = await request(app).post("/api/auth/register").send({ name: "Test User", email, password });
    expect(reg.status).toBe(201);
    userId = reg.body.user._id;
  }

  const login = await request(app).post("/api/auth/login").send({ email, password });
  expect(login.status).toBe(200);
  const token: string = login.body.token;

  const acct = await request(app).post("/api/accounts").set("Authorization", `Bearer ${token}`);
  expect(acct.status).toBe(201);

  return { token, userId, accountId: acct.body.account.id };
}

let keyCounter = 0;
export const newKey = (): string => `test-key-${Date.now()}-${++keyCounter}`;

export async function fund(app: Express, system: TestUser, toAccount: string, amount: number) {
  const res = await request(app)
    .post("/api/transactions/system/initial-funds")
    .set("Authorization", `Bearer ${system.token}`)
    .send({ toAccount, amount, idempotencyKey: newKey() });
  expect(res.status).toBe(201);
}

export function transfer(app: Express, from: TestUser, toAccount: string, amount: number, idempotencyKey = newKey()) {
  return request(app)
    .post("/api/transactions")
    .set("Authorization", `Bearer ${from.token}`)
    .send({ fromAccount: from.accountId, toAccount, amount, idempotencyKey });
}

export async function balanceOf(app: Express, user: TestUser): Promise<number> {
  const res = await request(app)
    .get(`/api/accounts/balance/${user.accountId}`)
    .set("Authorization", `Bearer ${user.token}`);
  expect(res.status).toBe(200);
  return res.body.balance as number;
}
