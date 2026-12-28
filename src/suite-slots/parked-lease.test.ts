/** What a wait for a slot does to its lease when the board is away, refuses or keeps the cores too long (HEY-506). */
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { test } from "node:test";
import type { JobserverClient } from "../ticket-mode/jobserver/index.types.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { slotLease } from "./parked-lease.ts";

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
  const lease = slotLease(INSIDE, { directories: [directory], slots: 2, write: doNothing, connect: away })!;
  await lease.park();
  await lease.resume(process.pid);
  lease.drop();
  assert.deepEqual(readdirSync(directory), []);
});

test("cores that are not back in time are not waited for: the run says so, closes the connection and goes on", async () => {
  const board = silentBoard();
  const said: string[] = [];
  const lease = slotLease(INSIDE, { directories: [temporaryDirectory("parked-")], slots: 2, write: (text) => {
    said.push(text);
  }, connect: board.connect, resumeMs: 30 })!;
  await lease.park();
  await lease.resume(process.pid);
  assert.deepEqual(board.calls, ["park", "resume", "close"]);
  assert.match(said.join(""), /cores were not back after 0\.03 s/);
});

test("a lease that is let go makes no connection afterwards, so a run that has ended is not kept alive by one", async () => {
  const board = silentBoard();
  const lease = slotLease(INSIDE, { directories: [temporaryDirectory("parked-")], slots: 2, write: doNothing, connect: board.connect })!;
  lease.drop();
  await lease.resume(process.pid);
  assert.deepEqual(board.calls, []);
});
