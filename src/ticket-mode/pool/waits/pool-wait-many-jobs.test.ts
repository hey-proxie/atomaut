import assert from "node:assert/strict";
import { utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { compareCodeUnits } from "../../../lib/code-unit-order.ts";
import { present } from "../../../lib/present.ts";
import { createFakeCodeHost } from "../../../plugins/fakes/code-host.ts";
import { workingNote } from "../../board-view/pull-status-and-notes/run-notes.ts";
import { until } from "../../pool-settle/pool-settled-fixture.ts";
import type { Named } from "../../pool-settle/pool-settled-fixture.types.ts";
import { ticketDirectory } from "../../ticket-source/ticket-paths.ts";
import type { Release, StderrAct } from "../index.types.ts";
import { herdrName } from "../pool.ts";
import { poolFixture } from "../pool-fixture.ts";
import type { WaitingOutcome } from "./pool-wait-many-jobs.types.ts";

const T0 = Date.UTC(2026, 9, 25, 10, 0, 0);
const MIN = 60_000;
const DROPPED = "fleet job status failed: could not reach the fleet job service: kex_exchange_identification: read: Connection reset by peer";

const jobs = (from: number, count: number): string[] => Array.from({ length: count }, (_, index) => `fj-${from + index}`);

/** What the board writes to its log while `act` runs. */
async function loggedDuring(act: StderrAct): Promise<string> {
  const write = process.stderr.write;
  const lines: string[] = [];
  process.stderr.write = (line: string | Uint8Array): boolean => { lines.push(String(line)); return true; };
  await restoringStderr(act, write);
  return lines.join("");
}

/** Runs `act`, then puts `write` back on stderr, whether `act` settles or throws. */
async function restoringStderr(act: StderrAct, write: typeof process.stderr.write): Promise<void> {
  try {
    await act();
  } finally {
    process.stderr.write = write;
  }
}

/** Yields until `service` holds a read of a declared wait open, or `pool` has no such read under way any more. */
const nextRead = (service: ReturnType<typeof jobService>, pool: Named): Promise<void> =>
  until(() => service.open.length > 0 || pool.workNames().every((name) => !name.endsWith("the read of its declared wait")), "the next read of a declared wait");

async function looks(service: ReturnType<typeof jobService>, run: Awaited<ReturnType<typeof waitingRuns>>, count: number): Promise<void> {
  for (let look = 0; look < count; look += 1) await oneLook(service, run);
}

async function oneLook(service: ReturnType<typeof jobService>, run: Awaited<ReturnType<typeof waitingRuns>>): Promise<void> {
  await answerAll(service, run.pool);
  await run.pass();
}

async function answerAll(service: ReturnType<typeof jobService>, pool: ReturnType<typeof poolFixture>["pool"]): Promise<void> {
  await nextRead(service, pool);
  while (service.open.length > 0) await answerNext(service, pool);
}

async function answerNext(service: ReturnType<typeof jobService>, pool: ReturnType<typeof poolFixture>["pool"]): Promise<void> {
  present(service.open.shift(), "the next open job to answer")();
  await nextRead(service, pool);
}

/**
 * A board whose runs have each written `working` on their own jobs and gone idle. No read is answered yet.
 * @param service the job service the board reads
 * @param waits the jobs each ticket's run waits on, by ticket key
 */
async function waitingRuns(service: ReturnType<typeof jobService>, waits: Readonly<Record<string, readonly string[]>>) {
  let clock = T0;
  const keys = Object.keys(waits);
  const made = poolFixture({ keys, now: () => clock });
  const pool = made.restart({ codeHost: createFakeCodeHost(), waitSeams: { fleetJobStatus: service.read, fleetRetryPause: async () => {} } });
  await pool.tick();
  for (const key of keys) made.status.set(herdrName(key), "working");
  await pool.tick();
  for (const key of keys) writeWaiting(made, key, { jobs: waits[key], at: clock });
  await pool.tick();
  const pass = async () => { clock += MIN; service.nextLook(); await pool.tick(); await nextRead(service, pool); };
  const prompts = () => made.herdr.calls.filter((commandArguments) => commandArguments.includes("prompt") && String(commandArguments.at(-1)).startsWith("What you waited on has finished")).length;
  return { ...made, pool, pass, prompts };
}

function writeWaiting(made: ReturnType<typeof poolFixture>, key: string, { jobs: waited, at }: WaitingOutcome): void {
  const file = join(ticketDirectory(made.settings, key), "outcome.json");
  writeFileSync(file, JSON.stringify({ kind: "working", reason: "waiting for the comparison", waitingOn: waited.map((fleetJob) => ({ fleetJob })) }));
  utimesSync(file, new Date(at), new Date(at));
  made.status.set(herdrName(key), "idle");
}

/** A job service whose reads stay open until the test answers them. With `dropsFirst`, the first read of a job in each look loses its connection. */
function jobService({ dropsFirst = false } = {}) {
  const asked: string[] = [];
  const open: Release[] = [];
  const dropped = new Set<string>();
  const world = { state: "running", most: 0, look: 0 };
  const answer = (id: string): string => {
    const first = `${id} in look ${world.look}`;
    if (!dropsFirst || dropped.has(first)) return JSON.stringify({ id, state: world.state });
    dropped.add(first);
    throw new Error(DROPPED);
  };
  const read = (id: string): Promise<string> => new Promise((resolve) => {
    asked.push(id);
    open.push(() => resolve(Promise.try(() => answer(id))));
    world.most = Math.max(world.most, open.length);
  });
  return { read, asked, world, open, nextLook: () => { world.look += 1; } };
}

test("HEY-401: a run waiting on 32 jobs has 3 reads started at once, and is woken once when all are done", async () => {
  const service = jobService();
  const run = await waitingRuns(service, { "NBF-1": jobs(0, 32) });
  await until(() => service.asked.length >= 3, "the first three reads");
  assert.equal(service.asked.length, 3);
  await answerAll(service, run.pool);
  assert.deepEqual(service.asked, jobs(0, 32));
  service.world.state = "done";
  await run.pass();
  await answerAll(service, run.pool);
  await run.pass();
  await run.pass();
  await answerAll(service, run.pool);
  assert.equal(service.world.most, 3);
  assert.equal(run.prompts(), 1);
});

test("HEY-401: two runs share the 3 slots, and a job both wait on is read once while its read is queued", async () => {
  const service = jobService();
  const run = await waitingRuns(service, { "NBF-1": jobs(0, 32), "NBF-2": jobs(16, 32) });
  await answerAll(service, run.pool);
  assert.equal(service.world.most, 3);
  assert.deepEqual([...service.asked].toSorted(compareCodeUnits), jobs(0, 48).toSorted(compareCodeUnits));
});

test("HEY-401: a job whose first try loses its connection on every look is never said to be unreadable", async () => {
  const service = jobService({ dropsFirst: true });
  let note = "";
  const logged = await loggedDuring(async () => {
    const run = await waitingRuns(service, { "NBF-1": jobs(0, 4) });
    await looks(service, run, 5);
    note = workingNote(run.entry("NBF-1"))?.text ?? "";
    await answerAll(service, run.pool);
  });
  assert.doesNotMatch(logged, /cannot read its wait/);
  assert.doesNotMatch(note, /could not read/);
  assert.match(note, /fj-0 \(running/);
});
