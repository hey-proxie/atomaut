import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate as turn } from "node:timers/promises";

import { FLEET_READ_SLOTS, RETRY_PAUSE_MS, sharedFleetReads } from "./fleet-reads.ts";
import type { FleetReads, OpenRead } from "./fleet-reads.types.ts";

const DROPPED = "fleet job status fj-1 failed: could not reach the fleet job service: kex_exchange_identification: read: Connection reset by peer";

async function answerAll(reads: ReturnType<typeof openReads>): Promise<void> {
  await turn();
  while (reads.open.length > 0) await answerNext(reads);
}

async function answerNext(reads: ReturnType<typeof openReads>): Promise<void> {
  reads.open[0].answer();
  await turn();
}

/** Raw reads that stay open until the test answers them, with what was asked and the most open together. */
function openReads() {
  const asked: string[] = [];
  const open: OpenRead[] = [];
  const counted = { most: 0 };
  const hold = (question: string): Promise<string> => new Promise((resolve, reject) => {
    asked.push(question);
    const entry = {
      answer: () => { open.splice(open.indexOf(entry), 1); resolve(question); },
      refuse: (why: string) => { open.splice(open.indexOf(entry), 1); reject(new Error(why)); },
    };
    open.push(entry);
    counted.most = Math.max(counted.most, open.length);
  });
  const raw: FleetReads = { fleetJobStatus: (id) => hold(id), fleetLeases: () => hold("leases"), fleetTrial: (trialArguments) => hold(trialArguments.join(" ")) };
  return { raw, asked, open, most: () => counted.most };
}

test("HEY-401: 32 jobs asked at once run at most 3 reads together, in the order asked, and all are answered", async () => {
  const held = openReads();
  const reads = sharedFleetReads(held.raw);
  const ids = Array.from({ length: 32 }, (_, index) => `fj-${index}`);
  const answers = Promise.all(ids.map((id) => reads.fleetJobStatus(id)));
  await answerAll(held);
  assert.deepEqual(await answers, ids);
  assert.deepEqual(held.asked, ids);
  assert.equal(FLEET_READ_SLOTS, 3);
  assert.equal(held.most(), 3);
});

test("HEY-401: the lease list takes one of the same slots", async () => {
  const held = openReads();
  const reads = sharedFleetReads(held.raw);
  const answers = Promise.all([...["a", "b", "c", "d"].map((id) => reads.fleetJobStatus(id)), reads.fleetLeases()]);
  await turn();
  assert.deepEqual(held.asked, ["a", "b", "c"]);
  await answerAll(held);
  await answers;
  assert.equal(held.most(), 3);
});

test("HEY-401: an ask made after a read has started gets a read of its own, so no answer is older than its ask", async () => {
  const held = openReads();
  const reads = sharedFleetReads(held.raw);
  const before = reads.fleetLeases();
  await turn();
  const after = reads.fleetLeases();
  await turn();
  assert.deepEqual(held.asked, ["leases", "leases"]);
  await answerAll(held);
  await Promise.all([before, after]);
});

test("HEY-401: a question still queued is not asked again, and is asked afresh once answered", async () => {
  const held = openReads();
  const reads = sharedFleetReads(held.raw);
  const both = Promise.all([reads.fleetJobStatus("fj-1"), reads.fleetJobStatus("fj-1"), reads.fleetLeases(), reads.fleetLeases()]);
  await answerAll(held);
  assert.deepEqual(await both, ["fj-1", "fj-1", "leases", "leases"]);
  assert.deepEqual(held.asked, ["fj-1", "leases"]);
  const again = reads.fleetJobStatus("fj-1");
  await answerAll(held);
  await again;
  assert.deepEqual(held.asked, ["fj-1", "leases", "fj-1"]);
});

test("HEY-401: a rejected read frees its slot and its question", async () => {
  const held = openReads();
  const reads = sharedFleetReads(held.raw);
  const first = ["a", "b", "c"].map((id) => assert.rejects(reads.fleetJobStatus(id), /no such job/));
  await turn();
  const openNow = [...held.open];
  for (const read of openNow) read.refuse("no such job");
  await Promise.all(first);
  const again = Promise.all(["a", "b", "c"].map((id) => reads.fleetJobStatus(id)));
  await answerAll(held);
  assert.deepEqual(await again, ["a", "b", "c"]);
  assert.equal(held.asked.length, 6);
});

async function assertTriedAgain(why: string): Promise<void> {
  const { reads, counted } = failingReads(why);
  assert.equal(await reads.fleetJobStatus("fj-1"), "answer", why);
  assert.deepEqual(counted, { calls: 2, pauses: [RETRY_PAUSE_MS] }, why);
}

async function assertNotTriedAgain(why: string): Promise<void> {
  const { reads, counted } = failingReads(why);
  await assert.rejects(reads.fleetJobStatus("fj-1"), { message: why });
  assert.deepEqual(counted, { calls: 1, pauses: [] }, why);
}

/** Raw job reads that fail with each of `failures` in turn and then answer, with the calls made and the pauses waited. */
function failingReads(...failures: string[]) {
  const counted = { calls: 0, pauses: [] as number[] };
  const raw: FleetReads = {
    fleetJobStatus: async () => {
      counted.calls += 1;
      const why = failures.shift();
      if (why !== undefined) throw new Error(why);
      return "answer";
    },
    fleetLeases: async () => "",
    fleetTrial: async () => "",
  };
  const reads = sharedFleetReads(raw, async (ms) => { counted.pauses.push(ms); });
  return { reads, counted };
}

test("HEY-401: a dropped connection is tried again once, after a pause", async () => {
  for (const why of [DROPPED, "failed: Connection closed by 192.0.2.1 port 22", "failed: Connection to control closed by remote host", "failed: read: connection reset"]) await assertTriedAgain(why);
});

test("HEY-401: a connection dropped twice is the caller's after 2 calls", async () => {
  const { reads, counted } = failingReads(DROPPED, DROPPED);
  await assert.rejects(reads.fleetJobStatus("fj-1"), { message: DROPPED });
  assert.equal(counted.calls, 2);
});

test("HEY-401: any other failure is not tried again", async () => {
  for (const why of ["fleet job status fj-1 did not answer in 30 s", "fleet job status fj-1 failed: spawn fleet ENOENT", "failed: ssh: connect to host control port 22: Connection refused", "failed: no job fj-1", "failed: "]) await assertNotTriedAgain(why);
});

test("HEY-401: with no pause given, the retry really waits about a second", async () => {
  const at: number[] = [];
  const read = async (): Promise<string> => {
    at.push(performance.now());
    if (at.length === 1) throw new Error(DROPPED);
    return "answer";
  };
  assert.equal(await sharedFleetReads({ fleetJobStatus: read, fleetLeases: async () => "", fleetTrial: async () => "" }).fleetJobStatus("fj-1"), "answer");
  assert.ok(at[1] - at[0] >= RETRY_PAUSE_MS - 50, `the retry came after ${at[1] - at[0]} ms`);
});

test("HEY-558: a trial command takes one of the same slots, and the same command already queued is not run twice", async () => {
  const held = openReads();
  const reads = sharedFleetReads(held.raw);
  const jobs = ["fj-1", "fj-2", "fj-3"].map((id) => reads.fleetJobStatus(id));
  const told = [reads.fleetTrial(["told", "ta-1"]), reads.fleetTrial(["told", "ta-1"]), reads.fleetTrial(["told", "ta-2"])];
  await turn();
  assert.deepEqual(held.asked, ["fj-1", "fj-2", "fj-3"], "no fourth program while three run");
  await answerAll(held);
  await Promise.all(jobs);
  assert.deepEqual(await Promise.all(told), ["told ta-1", "told ta-1", "told ta-2"]);
  assert.deepEqual(held.asked.slice(3), ["told ta-1", "told ta-2"]);
});
