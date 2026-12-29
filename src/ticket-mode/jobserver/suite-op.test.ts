/** HEY-552: a suite under a lease that was not asked for as one asks over the socket, and waits its turn with nothing booked */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { connectJobserver } from "./client.ts";
import { closedAfter, madeUpDesk, socketPath, until } from "./desk.test.support.ts";
import type { Answer, Ask, JobserverClient, Lease } from "./index.types.ts";
import { serveJobserver } from "./socket.ts";
import type { OnWaiting } from "./suite-op.test.types.ts";

async function served(settleMs: number = 0) {
  const path = socketPath();
  const made = madeUpDesk();
  const server = await serveJobserver(path, made.desk, { settleMs });
  closedAfter(() => server.close());
  const connect = async (): Promise<JobserverClient> => {
    const client = await connectJobserver(path);
    closedAfter(() => client.close());
    return client;
  };
  return { ...made, connect };
}

type Served = Awaited<ReturnType<typeof served>>;

const press = ({ world }: Served): void => void Object.assign(world, { state: { state: "pressure", why: "memory stalls", quiet: 0 } });
const calm = ({ world, desk }: Served): void => {
  Object.assign(world, { state: { state: "calm", why: "nothing is stalling", quiet: 0 } });
  desk.sweep();
};
const leaseOf = (answer: Answer): Lease => {
  assert.ok(answer.ok, JSON.stringify(answer));
  return answer.lease;
};

const onlyLease = ({ desk }: Served): Lease => present(desk.leases()[0], "the lease of the desk");

/** What a new client that `connect` gives is answered when it asks for a suite of the process 1, told by `onWaiting` why it waits. */
async function suiteOf({ connect }: Served, onWaiting: OnWaiting): Promise<Answer> {
  const client = await connect();
  return client.suite(1, onWaiting);
}

/** What a new client that `connect` gives is answered when it asks for the lease of `ask`. */
async function acquireOf({ connect }: Served, ask: Ask): Promise<Answer> {
  const client = await connect();
  return client.acquire(ask, () => {});
}

/** A lease of 2 jobs for the process 1, not asked for as a suite's, taken by a client that `connect` gives. */
async function plainLease({ connect }: Served): Promise<void> {
  const client = await connect();
  leaseOf(await client.acquire({ pid: 1, name: "script", jobs: 2 }, () => {}));
}

test("HEY-552: a lease that was not asked for as a suite's is parked while the suite waits, then booked on 3 cores", async () => {
  const made = await served();
  await plainLease(made);
  press(made);
  const reasons: string[] = [];
  const pending = suiteOf(made, (reason) => { reasons.push(reason); });
  await until(() => reasons.length === 1);
  assert.match(present(reasons[0], "why it waits"), /under pressure/);
  assert.equal(onlyLease(made).jobs, 0);
  calm(made);
  const lease = leaseOf(await pending);
  assert.deepEqual([lease.jobs, lease.suite], [2, 2], "it named --jobs=2, which is not raised");
});

test("HEY-552: a lease that named no cores is booked again raised to the least", async () => {
  const made = await served();
  const client = await made.connect();
  leaseOf(await client.acquire({ pid: 1, name: "script", memoryBytes: 1, single: false }, () => {}));
  const before = onlyLease(made);
  press(made);
  const pending = suiteOf(made, () => {});
  await until(() => onlyLease(made).jobs === 0);
  calm(made);
  const lease = leaseOf(await pending);
  assert.equal(lease.jobs, Math.max(3, before.jobs));
  assert.equal(lease.suite, 3);
});

test("HEY-552: a second suite under a suite's lease starts at once, and one beside a running one waits for the host without parking", async () => {
  const made = await served();
  await plainLease(made);
  leaseOf(await suiteOf(made, () => assert.fail("there is room")));
  leaseOf(await suiteOf(made, () => assert.fail("the lease is a suite's")));
  press(made);
  const reasons: string[] = [];
  const pending = suiteOf(made, (reason) => { reasons.push(reason); });
  await until(() => reasons.length === 1);
  assert.equal(onlyLease(made).jobs, 2);
  calm(made);
  leaseOf(await pending);
});

test("HEY-552: a suite's lease with no suite running under it is parked under pressure", async () => {
  const made = await served();
  await plainLease(made);
  const first = await made.connect();
  leaseOf(await first.suite(1, () => {}));
  first.close();
  await first.closed;
  press(made);
  const pending = suiteOf(made, () => {});
  await until(() => onlyLease(made).jobs === 0);
  calm(made);
  assert.equal(leaseOf(await pending).suite, 2);
});

test("HEY-552: a suite that stops waiting is withdrawn, and its lease is booked as it was", async () => {
  const made = await served();
  await plainLease(made);
  press(made);
  const client = await made.connect();
  const rejected = assert.rejects(client.suite(1, () => {}));
  await until(() => onlyLease(made).jobs === 0);
  client.close();
  await until(() => onlyLease(made).jobs === 2);
  await rejected;
  assert.deepEqual(made.desk.waiting(), []);
  assert.equal(onlyLease(made).suite, undefined);
});

test("HEY-552: a suite of a process with no lease is told so", async () => {
  const made = await served();
  assert.deepEqual(await suiteOf(made, () => {}), { ok: false, reason: "no lease of process 1" });
});

test("HEY-552: the asks kept while the board settles are served in the order they first asked", async () => {
  const made = await served(200);
  const whole = { jobs: 12, minJobs: 12, suite: true, wait: true };
  const later = acquireOf(made, { ...whole, pid: 1, name: "later", askedAt: 900 });
  await new Promise((done) => setTimeout(done, 30));
  const earlier = acquireOf(made, { ...whole, pid: 2, name: "earlier", askedAt: 500 });
  assert.equal(leaseOf(await earlier).name, "earlier");
  assert.deepEqual(made.desk.leases().map(({ name }) => name), ["earlier"]);
  void Promise.allSettled([later]);
});

test("HEY-552: a suite that was asked for first passes no ask of another kind that the board kept before it", async () => {
  const made = await served(50);
  const whole = { jobs: 12, wait: true, wide: true };
  const plain = acquireOf(made, { ...whole, pid: 1, name: "plain" });
  await new Promise((done) => setTimeout(done, 10));
  const suite = acquireOf(made, { ...whole, pid: 2, name: "suite", suite: true, askedAt: 500 });
  const answer = await plain;
  assert.equal(answer.ok, true);
  assert.deepEqual(made.desk.leases().map(({ name }) => name), ["plain"]);
  void Promise.allSettled([suite]);
});

test("HEY-552: a fixed lease is booked again with all the cores it had, never cut to the free ones", async () => {
  const made = await served();
  leaseOf(await acquireOf(made, { pid: 1, name: "script", jobs: 8 }));
  press(made);
  const pending = suiteOf(made, () => {});
  await until(() => onlyLease(made).jobs === 0);
  made.world.units[3] = "agent-org-run-HEY_3";
  made.desk.hold({ pid: 3, name: "other", jobs: 7, memoryBytes: 1, at: 0 });
  calm(made);
  assert.equal(onlyLease(made).jobs, 0, "5 cores are free, and the command runs 8");
  made.world.dead.add(3);
  made.desk.sweep();
  assert.equal(leaseOf(await pending).jobs, 8);
});

test("HEY-552: a lease a resume books while its suite waits is marked a suite's", async () => {
  const made = await served();
  await plainLease(made);
  press(made);
  const parker = await made.connect();
  await parker.park(1);
  const pending = suiteOf(made, () => {});
  await until(() => made.desk.waiting().length === 1);
  calm(made);
  made.desk.resume(1, () => {});
  made.desk.sweep();
  assert.equal(leaseOf(await pending).suite, 2);
});
