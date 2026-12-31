// @ts-check
/** HEY-143: one connection of the jobserver's socket */
import assert from "node:assert/strict";
import { readlinkSync } from "node:fs";
import { test } from "node:test";

import { asked, closedAfter, UNIT_A, until } from "../desk.test.support.ts";
import { connectJobserver,JobserverUnreachableError } from "./client.ts";
import { leaseOf, raw, served, servedSandboxed } from "./served-desk.test.support.ts";

test("HEY-143: closing a connection gives back its leases, but not a detached one", async () => {
  const { desk, path } = await served();
  const client = await connectJobserver(path);
  leaseOf(await client.acquire({ pid: 1, name: "held", jobs: 1 }, () => {}));
  const detached = leaseOf(await client.acquire({ pid: 1, name: "kept", jobs: 1, detached: true }, () => {}));
  client.close();
  await until(() => desk.leases().length === 1);
  assert.deepEqual(desk.leases().map(({ id }) => id), [detached.id]);
});

test("HEY-143: a connection that closes while it waits is given nothing", async () => {
  const { desk, path } = await served();
  const first = asked(desk, { pid: 2, jobs: 12, memoryBytes: 1 });
  const client = await connectJobserver(path);
  let isWaiting = false;
  const pending = client.acquire({ pid: 1, name: "suite", jobs: 4, wait: true }, () => { isWaiting = true; });
  await until(() => isWaiting);
  client.close();
  await assert.rejects(pending, JobserverUnreachableError);
  assert.ok(first.answers[0].ok);
  desk.release(first.answers[0].lease.id);
  assert.equal(desk.leases().length, 0);
});

test("HEY-143: an op or a lease that is no text is refused, and the jobserver goes on answering", async () => {
  const { path } = await served();
  for (const op of ["__proto__", "valueOf", "hasOwnProperty", "constructor", { toString: 1, valueOf: 1 }]) assert.match(await raw(path, `${JSON.stringify({ op })}\n`), /a request is one JSON object a line/);
  for (const op of ["release", "heartbeat"]) {
    const line = JSON.stringify({ op, lease: { toString: 1, valueOf: 1 } });
    assert.equal(JSON.parse(await raw(path, `${line}\n`)).ok, false);
  }
  assert.match(await raw(path, `${JSON.stringify({ op: "budget", pid: 1 })}\n`), /"ok":true/);
});

test("HEY-610: a client says whose numbers its pid is, and the desk knows the host's", { skip: process.platform !== "linux" }, async () => {
  const { path, looked, desk } = await servedSandboxed();
  const client = await connectJobserver(path);
  closedAfter(() => client.close());
  const lease = leaseOf(await client.acquire({ pid: 21, name: "lint", jobs: 1 }, () => assert.fail("it fits")));
  assert.deepEqual(looked, [[21, readlinkSync("/proc/self/ns/pid")]]);
  assert.equal(lease.pid, 1);
  assert.equal(lease.unit, UNIT_A);
  assert.deepEqual(await client.park(21), { ok: true });
  assert.equal(desk.leases()[0].pid, 1);
});

test("HEY-610: a request that says no namespace is taken as it is", async () => {
  const { path, looked } = await servedSandboxed();
  await raw(path, `${JSON.stringify({ op: "budget", pid: 21 })}\n`);
  assert.deepEqual(looked, []);
});

test("HEY-610: a sandbox of its own inside a run sends the run's pid as the run's, and its own as its own", { skip: process.platform !== "linux" }, async () => {
  const { path, looked } = await servedSandboxed();
  const client = await connectJobserver(path, 1000, { ATOMAUT_BUDGET_RUN: "21:build", ATOMAUT_BUDGET_PID_NAMESPACE: "pid:[7]" });
  closedAfter(() => client.close());
  await client.budget(21);
  await client.budget(5);
  assert.deepEqual(looked, [[21, "pid:[7]"], [5, readlinkSync("/proc/self/ns/pid")]]);
});

test("HEY-610: a run that told no namespace has its pid taken as the sender's own", { skip: process.platform !== "linux" }, async () => {
  const { path, looked } = await servedSandboxed();
  const client = await connectJobserver(path, 1000, { ATOMAUT_BUDGET_RUN: "21:build" });
  closedAfter(() => client.close());
  await client.budget(21);
  assert.deepEqual(looked, [[21, readlinkSync("/proc/self/ns/pid")]]);
});

test("HEY-610: what is no pid is not looked for in its namespace", async () => {
  const { path, looked } = await servedSandboxed();
  await raw(path, `${JSON.stringify({ op: "budget", pid: 0, pidNamespace: "pid:[7]" })}\n`);
  assert.deepEqual(looked, []);
});
