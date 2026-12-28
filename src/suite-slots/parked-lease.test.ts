/** What a wait for a slot does to its lease when the board is away, refuses or keeps the cores (HEY-506, HEY-546). */
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { test } from "node:test";

import { present } from "../lib/present.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import type { JobserverClient, Released } from "../ticket-mode/jobserver/index.types.ts";
import { bookBeforeTry, slotLease } from "./parked-lease.ts";
import type { LeaseRequest, SlotLease } from "./parked-lease.types.ts";

const INSIDE = { ATOMAUT_BUDGET_RUN: "999999999:check" };

const doNothing = (): void => {};

const away = async (): Promise<never> => {
  throw new Error("away");
};

/** A board whose `resume` never answers, and what it was asked. */
function silentBoard() {
  const calls: string[] = [];
  let closed = doNothing;
  const client = {
    park: async () => ({ ok: (calls.push("park"), false), reason: "older board" }),
    resume: () => new Promise<never>((_, failed) => {
      calls.push("resume");
      closed = () => failed(new Error("closed"));
    }),
    close: () => {
      calls.push("close");
      closed();
    },
    closed: new Promise<void>(doNothing),
  } as unknown as JobserverClient;
  return { calls, connect: async () => client };
}

test("outside a budget run there is no lease to park", () => {
  assert.equal(slotLease({}, { directories: ["/nowhere"], slots: 2, write: () => {} }), null);
});

test("a board that is away leaves the wait and the run as they are", async () => {
  const directory = temporaryDirectory("parked-");
  const lease = present(slotLease(INSIDE, { directories: [directory], slots: 2, write: doNothing, connect: away }), "the slot lease with the away board");
  await lease.park();
  await lease.resume(process.pid);
  lease.drop();
  assert.deepEqual(readdirSync(directory), []);
});

const PARKED: Released = { ok: true };

/** A board that resumes at once and answers a park with `parkAnswer`, and what it was asked, with how many connections were made. */
function willingBoard(parkAnswer: Released = PARKED) {
  const calls: string[] = [];
  let connections = 0;
  const client = {
    park: async () => noted(calls, "park", parkAnswer),
    resume: async () => noted(calls, "resume", { ok: true }),
    close: () => { calls.push("close"); },
    closed: new Promise<void>(doNothing),
  } as unknown as JobserverClient;
  return { calls, connections: () => connections, connect: async () => (connections += 1, client) };
}

/** `answer`, once `call` is noted in `calls`. */
function noted<T>(calls: string[], call: string, answer: T): T {
  calls.push(call);
  return answer;
}

const leaseOn = ({ connect }: Pick<LeaseRequest, "connect">): SlotLease => present(slotLease(INSIDE, { directories: [temporaryDirectory("parked-")], slots: 2, write: doNothing, connect }), "the slot lease with the given connection");

test("a lease is parked, booked again and parked again over one connection", async () => {
  const board = willingBoard();
  const lease = leaseOn(board);
  await lease.park();
  assert.equal(lease.isParked(), true);
  await lease.resume(process.pid);
  assert.equal(lease.isParked(), false);
  await lease.park();
  assert.equal(lease.isParked(), true);
  assert.deepEqual(board.calls, ["park", "resume", "park"]);
  assert.equal(board.connections(), 1);
});

test("a board that refuses to park leaves the run to wait for its slot alone", async () => {
  const lease = leaseOn(willingBoard({ ok: false }));
  await lease.park();
  assert.equal(lease.isParked(), false);
  assert.equal(await bookBeforeTry(lease, { mayBeFree: () => false }, 2), true);
});

test("a parked run tries no slot until one may be free, and then only once its cores are booked", async () => {
  const board = willingBoard();
  const lease = leaseOn(board);
  await lease.park();
  assert.equal(await bookBeforeTry(lease, { mayBeFree: () => false }, 2), false);
  assert.deepEqual(board.calls, ["park"]);
  assert.equal(await bookBeforeTry(lease, { mayBeFree: () => true }, 2), true);
  assert.deepEqual(board.calls, ["park", "resume"]);
});

test("a run with its cores in hand, or with no lease, tries the slots without looking", async () => {
  const looks = { mayBeFree: (): boolean => assert.fail("looked") };
  assert.equal(await bookBeforeTry(null, looks, 2), true);
  const unparked = leaseOn(willingBoard());
  assert.equal(await bookBeforeTry(unparked, looks, 2), true);
});

test("a wait for cores ends when the lease is let go, and the run is not named as waiting for them afterwards", async () => {
  const board = silentBoard();
  const directory = temporaryDirectory("parked-");
  const silent = await board.connect();
  const willing = { ...silent, park: async () => PARKED } as JobserverClient;
  const connect = async (): Promise<JobserverClient> => willing;
  const lease = present(slotLease(INSIDE, { directories: [directory], slots: 2, write: doNothing, connect }), "the slot lease with the willing board");
  await lease.park();
  const resumed = lease.resume(process.pid);
  setTimeout(() => lease.drop(), 30);
  await resumed;
  assert.deepEqual(board.calls, ["resume", "close"]);
  assert.equal(lease.isParked(), false);
  assert.deepEqual(readdirSync(directory), []);
});

test("a lease that is let go makes no connection afterwards, so a run that has ended is not kept alive by one", async () => {
  const board = silentBoard();
  const lease = present(slotLease(INSIDE, { directories: [temporaryDirectory("parked-")], slots: 2, write: doNothing, connect: board.connect }), "the slot lease with the silent board");
  lease.drop();
  await lease.resume(process.pid);
  assert.deepEqual(board.calls, []);
});

/** A board that hands out a connection of its own each time, whose `park` fails on the first, and how to see each one close. */
function reconnectingBoard() {
  const ends: (typeof doNothing)[] = [];
  const connect = async (): Promise<JobserverClient> => {
    const isFirst = ends.length === 0;
    const closed = new Promise<void>((end) => { ends.push(end); });
    const park = async (): Promise<Released> => {
      if (isFirst) throw new Error("gone");
      return PARKED;
    };
    return { park, close: doNothing, closed } as unknown as JobserverClient;
  };
  return { connect, end: async (index: number) => { ends[index](); await new Promise(setImmediate); } };
}

test("a connection that closes late leaves the lease parked over the one after it, whose own end unparks it", async () => {
  const board = reconnectingBoard();
  const lease = leaseOn(board);
  await lease.park();
  await lease.park();
  await board.end(0);
  assert.equal(lease.isParked(), true);
  await board.end(1);
  assert.equal(lease.isParked(), false);
});
