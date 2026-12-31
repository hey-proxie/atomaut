/** HEY-143: the jobserver's socket serves budget, acquire, release and heartbeat, and a lease ends when its holder's connection closes */
import assert from "node:assert/strict";
import { statSync, writeFileSync } from "node:fs";
import { test } from "node:test";

import { asked, closedAfter, madeUpDesk, socketPath, UNIT_A, until } from "./desk.test.support.ts";
import { serveJobserver } from "./socket.ts";
import { connectJobserver,JobserverUnreachableError } from "./socket/client.ts";
import { UNSEEN_PID } from "./socket/sandbox-pid.ts";
import { leaseOf, raw, served } from "./socket/served-desk.test.support.ts";

test("HEY-143: the socket is the owner's alone, and answers the four ops", async () => {
  const { path } = await served();
  assert.equal(statSync(path).mode & 0o777, 0o600);
  const client = await connectJobserver(path);
  closedAfter(() => client.close());
  const budget = await client.budget(1);
  assert.equal(budget.jobs, 12);
  const lease = leaseOf(await client.acquire({ pid: 1, name: "suite", jobs: 2 }, () => assert.fail("it fits")));
  assert.equal(lease.unit, UNIT_A);
  assert.deepEqual(await client.release(lease.id), { ok: true });
  assert.deepEqual(await client.release(lease.id), { ok: false, reason: `no lease ${lease.id}` });
  assert.equal(await raw(path, `${JSON.stringify({ op: "heartbeat", lease: "none" })}\n`), JSON.stringify({ ok: false }));
});

test("HEY-143: an acquire that waits says why, and is answered when it fits", async () => {
  const { desk, path } = await served();
  const first = asked(desk, { pid: 2, jobs: 12, memoryBytes: 1 });
  const client = await connectJobserver(path, 200);
  closedAfter(() => client.close());
  const said: string[] = [];
  const pending = client.acquire({ pid: 1, name: "suite", jobs: 4, wait: true }, (reason) => { said.push(reason); });
  await until(() => said.length === 1);
  await new Promise((done) => setTimeout(done, 250));
  assert.ok(first.answers[0].ok);
  desk.release(first.answers[0].lease.id);
  assert.equal(leaseOf(await pending).jobs, 4);
  assert.deepEqual(said, ["4 jobs need 3 of the 12 cores that leases hold; 1 can start now"]);
});

test("HEY-143: an error of the listening socket is told, not thrown", async () => {
  const told: string[] = [];
  const server = await serveJobserver(socketPath(), madeUpDesk().desk, { onError: (error) => { told.push(error.message); } });
  closedAfter(() => server.close());
  server.listener.emit("error", new Error("accept EMFILE"));
  assert.deepEqual(told, ["accept EMFILE"]);
});

test("HEY-143: a file a stopped instance left is replaced, and a socket that answers is not", async () => {
  const path = socketPath();
  writeFileSync(path, "");
  const server = await serveJobserver(path, madeUpDesk().desk);
  closedAfter(() => server.close());
  await assert.rejects(serveJobserver(path, madeUpDesk().desk), /a jobserver already answers/);
});

test("HEY-143: a client of no jobserver, or of one that stopped, is told it cannot be reached", async () => {
  const { path, server } = await served();
  const client = await connectJobserver(path);
  await server.close();
  await assert.rejects(client.budget(1), JobserverUnreachableError);
  await assert.rejects(connectJobserver(path), JobserverUnreachableError);
});

test("HEY-610: a share of a pid that was not found in its sandbox makes no lease, which nothing would end", async () => {
  const path = socketPath();
  const { desk } = madeUpDesk();
  const server = await serveJobserver(path, desk, { hostPidOf: async () => UNSEEN_PID });
  closedAfter(() => server.close());
  const client = await connectJobserver(path);
  closedAfter(() => client.close());
  const answer = await client.share({ pid: 21, name: "lint", at: 0, startedJobs: 1, perJobBytes: 1, running: 1 });
  assert.deepEqual(answer, { ok: false, reason: `no process ${UNSEEN_PID}` });
  assert.deepEqual(desk.leases(), []);
});

test("HEY-618: the socket carries the least an ask names, and refuses one that is no number", async () => {
  const { path, desk } = await served();
  const acquire = desk.acquire.bind(desk);
  const seen: unknown[] = [];
  desk.acquire = (ask, reply) => {
    seen.push(ask.leastBytes);
    return acquire(ask, reply);
  };
  const send = (leastBytes: unknown): Promise<string> => raw(path, `${JSON.stringify({ op: "acquire", pid: 1, name: "check", leastBytes })}\n`);
  await send(5);
  assert.match(await send("5"), /leastBytes is not of its kind/);
  assert.deepEqual(seen, [5]);
});
