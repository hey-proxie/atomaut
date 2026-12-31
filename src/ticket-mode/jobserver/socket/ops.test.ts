// @ts-check
/** What the socket's ops answer */
import assert from "node:assert/strict";
import { test } from "node:test";

import { asked, closedAfter, UNIT_A, until } from "../desk.test.support.ts";
import { connectJobserver,JobserverUnreachableError } from "./client.ts";
import { leaseOf, served, servedSandboxed } from "./served-desk.test.support.ts";

test("HEY-560: the budget answer says what each lease booked and uses, and has no leases when there are none", async () => {
  const { path } = await served();
  const client = await connectJobserver(path);
  closedAfter(() => client.close());
  const before = await client.budget(1);
  assert.equal(before.leases, undefined);
  leaseOf(await client.acquire({ pid: 1, name: "suite", jobs: 1, memoryBytes: 10 }, () => {}));
  const after = await client.budget(1);
  assert.deepEqual(after.leases, [{ name: "suite", unit: UNIT_A, bookedBytes: 10 }]);
});

test("HEY-581: a hold keeps what a lease booked by use knows, and refuses a record that is none", async () => {
  const { desk, path } = await served();
  const client = await connectJobserver(path);
  closedAfter(() => client.close());
  const hold = { pid: 1, name: "replay", jobs: 2, memoryBytes: 10, at: 0 };
  const learnt = { had: 8, used: 0.9, runs: 3, limit: 2 };
  assert.deepEqual(await client.hold({ ...hold, learnt: { ...learnt, had: 0 } }), { ok: false, reason: "learnt is not of its kind" });
  const taken = await client.hold({ ...hold, learnt, wasFixed: true });
  assert.ok(taken.ok);
  assert.deepEqual(desk.leases().map((lease) => [lease.learnt, lease.coresUsed]), [[learnt, { jobs: 2, wasFixed: true }]]);
});

test("HEY-610: a sandboxed caller finds its own wait by the pid it sent", { skip: process.platform !== "linux" }, async () => {
  const { path, desk } = await servedSandboxed();
  asked(desk, { pid: 2, jobs: 12, memoryBytes: 1 });
  const client = await connectJobserver(path);
  let isWaiting = false;
  const pending = client.acquire({ pid: 21, name: "suite", jobs: 4, wait: true }, () => { isWaiting = true; });
  const dropped = assert.rejects(pending, JobserverUnreachableError);
  closedAfter(() => {
    client.close();
    return dropped;
  });
  await until(() => isWaiting);
  const looker = await connectJobserver(path);
  closedAfter(() => looker.close());
  const [own, others] = [await looker.budget(21), await looker.budget(5)];
  assert.deepEqual(own.waiting?.map((each) => each.pid), [21]);
  assert.deepEqual(others.waiting?.map((each) => each.pid), [1]);
});
