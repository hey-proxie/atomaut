/** HEY-143: the jobserver's socket serves budget, acquire, release and heartbeat, and a lease ends when its holder's connection closes */
import assert from "node:assert/strict";
import { readlinkSync, statSync, writeFileSync } from "node:fs";
import { createConnection } from "node:net";
import { test } from "node:test";

import { connectJobserver, JobserverUnreachable } from "./client.ts";
import { asked, closedAfter, madeUpDesk, socketPath, UNIT_A, until } from "./desk.test.support.ts";
import type { Answer } from "./index.types.ts";
import { UNSEEN_PID } from "./sandbox-pid.ts";
import { serveJobserver } from "./socket.ts";

async function served() {
  const path = socketPath();
  const made = madeUpDesk();
  const server = await serveJobserver(path, made.desk);
  closedAfter(() => server.close());
  return { ...made, path, server };
}

const leaseOf = (answer: Answer) => {
  assert.ok(answer.ok, JSON.stringify(answer));
  return answer.lease;
};

/** Send `text` on a raw connection to `path` and give the first line it answers. */
const raw = (path: string, text: string): Promise<string> => new Promise((done, failed) => {
  const socket = createConnection(path, () => socket.write(text));
  socket.once("data", (chunk) => {
    socket.destroy();
    done(String(chunk).trim());
  });
  socket.once("error", failed);
});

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

test("HEY-143: closing a connection gives back its leases, but not a detached one", async () => {
  const { desk, path } = await served();
  const client = await connectJobserver(path);
  leaseOf(await client.acquire({ pid: 1, name: "held", jobs: 1 }, () => {}));
  const detached = leaseOf(await client.acquire({ pid: 1, name: "kept", jobs: 1, detached: true }, () => {}));
  client.close();
  await until(() => desk.leases().length === 1);
  assert.deepEqual(desk.leases().map(({ id }) => id), [detached.id]);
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

test("HEY-143: a connection that closes while it waits is given nothing", async () => {
  const { desk, path } = await served();
  const first = asked(desk, { pid: 2, jobs: 12, memoryBytes: 1 });
  const client = await connectJobserver(path);
  let isWaiting = false;
  const pending = client.acquire({ pid: 1, name: "suite", jobs: 4, wait: true }, () => { isWaiting = true; });
  await until(() => isWaiting);
  client.close();
  await assert.rejects(pending, JobserverUnreachable);
  assert.ok(first.answers[0].ok);
  desk.release(first.answers[0].lease.id);
  assert.equal(desk.leases().length, 0);
});

test("HEY-143: a request that is none is refused, saying why", async () => {
  const { path } = await served();
  for (const line of ["not json", "[1]", "{\"op\":\"stop\"}"]) assert.match(await raw(path, `${line}\n`), /a request is one JSON object a line/);
  const acquire = (over: Record<string, unknown>) => raw(path, `${JSON.stringify({ op: "acquire", pid: 1, name: "n", ...over })}\n`);
  assert.match(await acquire({ pid: -1 }), /pid must be a process id/);
  assert.match(await acquire({ name: "" }), /name must be a short non-empty text/);
  for (const wrong of [{ jobs: 0 }, { memoryBytes: "1" }, { scope: 3 }, { wait: "yes" }, { detached: 1 }]) assert.match(await acquire(wrong), new RegExp(`${Object.keys(wrong)[0]} is not of its kind`));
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
  await assert.rejects(client.budget(1), JobserverUnreachable);
  await assert.rejects(connectJobserver(path), JobserverUnreachable);
});

test("HEY-339: a hold with a field not of its kind is refused, and one that is takes a lease that ends with its connection", async () => {
  const { desk, path } = await served();
  const client = await connectJobserver(path);
  const hold = { pid: 1, name: "replay", jobs: 2, memoryBytes: 10, at: 0 };
  assert.deepEqual(await client.hold({ ...hold, jobs: 0 }), { ok: false, reason: "jobs is not of its kind" });
  assert.deepEqual(await client.hold({ ...hold, elastic: { startedJobs: 1, perJobBytes: 0 } }), { ok: false, reason: "elastic is not of its kind" });
  assert.equal(desk.leases().length, 0);
  const holding = await client.hold(hold);
  assert.equal(holding.ok, true);
  assert.equal(desk.leases().length, 1);
  client.close();
  await until(() => desk.leases().length === 0);
});

test("HEY-339: an ask without --wait in the settling time is answered once it passes, and a hold is answered at once", async () => {
  const path = socketPath();
  const { desk } = madeUpDesk();
  const server = await serveJobserver(path, desk, { settleMs: 200 });
  closedAfter(() => server.close());
  const holder = await connectJobserver(path);
  const client = await connectJobserver(path);
  closedAfter(() => holder.close());
  closedAfter(() => client.close());
  const answered: string[] = [];
  const pending = (async () => {
    const answer = await client.acquire({ pid: 1, name: "suite", jobs: 2 }, () => assert.fail("no --wait"));
    answered.push("acquire");
    return answer;
  })();
  await holder.hold({ pid: 2, name: "live", jobs: 12, memoryBytes: 10, at: 0 });
  answered.push("hold");
  const acquired = await pending;
  assert.equal(acquired.ok, false, "the held cores are not given out");
  assert.deepEqual(answered, ["hold", "acquire"]);
});

test("HEY-467: a stop with a field not of its kind is refused, saying which, as is a command that is no short text", async () => {
  const { path } = await served();
  const stop = { op: "stopped", pid: 1, scope: "s", peakBytes: 1, capBytes: 1 };
  for (const [field, value] of [["pid", 0], ["scope", ""], ["peakBytes", -1], ["capBytes", "x"]] as const) {
    assert.equal(await raw(path, `${JSON.stringify({ ...stop, [field]: value })}\n`), JSON.stringify({ ok: false, reason: `${field} is not of its kind` }));
  }
  const long = "c".repeat(201);
  assert.equal(await raw(path, `${JSON.stringify({ op: "acquire", pid: 1, name: "n", command: long })}\n`), JSON.stringify({ ok: false, reason: "command is not of its kind" }));
});

test("HEY-526: the least of an elastic lease goes with a hold and with a share, and one that is no count is refused", async () => {
  const { desk, path } = await served();
  const client = await connectJobserver(path);
  closedAfter(() => client.close());
  const hold = { pid: 1, name: "check", jobs: 2, memoryBytes: 10, at: 0 };
  const elastic = { startedJobs: 2, perJobBytes: 5, least: 0 };
  assert.deepEqual(await client.hold({ ...hold, elastic }), { ok: false, reason: "elastic is not of its kind" });
  const held = await client.hold({ ...hold, elastic: { ...elastic, least: 2 } });
  assert.equal(held.ok, true);
  const share = { pid: 2, name: "other", at: 0, startedJobs: 2, perJobBytes: 5, running: 1 };
  assert.deepEqual(await client.share({ ...share, least: 0 }), { ok: false, reason: "least is not of its kind" });
  await client.share({ ...share, least: 1 });
  assert.deepEqual(desk.leases().map((lease) => lease.elastic?.least), [2, 1]);
});

test("HEY-528: wide goes with an acquire and workers with a hold, so a restarted board has them", async () => {
  const { desk, path } = await served();
  const client = await connectJobserver(path);
  closedAfter(() => client.close());
  const given = await client.acquire({ pid: 1, name: "suite", jobs: 4, scope: "s.scope", wide: true }, () => {});
  assert.ok(given.ok);
  assert.equal(given.lease.elastic?.workers, 4);
  const elastic = { startedJobs: 1, perJobBytes: 5, workers: 0 };
  const hold = { pid: 2, name: "other", jobs: 1, memoryBytes: 10, at: 0 };
  assert.deepEqual(await client.hold({ ...hold, elastic }), { ok: false, reason: "elastic is not of its kind" });
  await client.hold({ ...hold, elastic: { ...elastic, workers: 6 } });
  assert.equal(desk.leases()[1].elastic?.workers, 6);
});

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

/** A desk served with a lookup that knows the sandboxed pid 21 as the host's `1`, which is in a run, and keeps what it was asked. */
async function servedSandboxed() {
  const path = socketPath();
  const made = madeUpDesk();
  const looked: [number, string][] = [];
  const server = await serveJobserver(path, made.desk, { hostPidOf: async (pid, namespace) => {
    looked.push([pid, namespace]);
    return pid === 21 ? 1 : pid;
  } });
  closedAfter(() => server.close());
  return { ...made, path, looked };
}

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

test("HEY-610: a sandboxed caller finds its own wait by the pid it sent", { skip: process.platform !== "linux" }, async () => {
  const { path, desk } = await servedSandboxed();
  asked(desk, { pid: 2, jobs: 12, memoryBytes: 1 });
  const client = await connectJobserver(path);
  let isWaiting = false;
  const pending = client.acquire({ pid: 21, name: "suite", jobs: 4, wait: true }, () => { isWaiting = true; });
  const dropped = assert.rejects(pending, JobserverUnreachable);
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
