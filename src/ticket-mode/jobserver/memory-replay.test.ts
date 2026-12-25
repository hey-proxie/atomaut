// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a desk over a made-up host in memory
/** HEY-249: the replay of a reading beside the trace jobs on a 30 GB host: with the floor and the trace leases free memory stays above 3 GB and both traces run, and without them it does not */
import assert from "node:assert/strict";
import { test } from "node:test";
import { GB, hostSample } from "../host-pressure/samples.test.support.ts";
import { asked, madeUpDesk } from "./desk.test.support.ts";
import type { Desk } from "./desk.ts";
import type { Ask } from "./index.types.ts";

const HOST = 30 * GB;
/** What the host has available before anything of the replay runs. */
const IDLE = 24 * GB;
const DONE_WHEN = 3 * GB;
const READER = 3.2 * GB;
/** A job goes past what it declared, which is what the floor is kept for: no lease counts everything. */
const OVERSHOOT = 1.15;
const TRACES = [{ pid: 3, name: "trace-ingest", bytes: 5.4 * GB }, { pid: 4, name: "trace-publish", bytes: 2.9 * GB }] as const;
const READING: Ask = { pid: 1, name: "reading", jobs: 8, memoryBytes: 8 * READER, wait: true };

/** A 30 GB host under `desk`, on which every admitted job grows to its size. */
function host() {
  const { desk, world } = madeUpDesk();
  world.units = { 1: "agent-org-run-HEY_1" };
  world.runs = 1;
  const growing = new Map<number, number>();
  const seen = { lowest: IDLE };
  const look = (): void => {
    const availableBytes = IDLE - growing.values().reduce((sum, bytes) => sum + bytes, 0);
    seen.lowest = Math.min(seen.lowest, availableBytes);
    world.sample = hostSample({ totalBytes: HOST, availableBytes });
  };
  look();
  return { desk, growing, seen, look };
}

/** Ask `desk` for the lease of the trace `name`, of the process `pid`, for its `bytes`, as its timer does: one that does not fit is put off. */
const askTrace = (desk: Desk, { pid, name, bytes }: (typeof TRACES)[number]) => asked(desk, { pid, name, memoryBytes: bytes, single: true });

type Replay = ReturnType<typeof host>;

/** Start `trace` on a replay's `desk` when it is not among those that `ran` and its lease is given: it joins the `growing` jobs and the host is looked at with `look`. */
function startTrace({ desk, growing, look }: Replay, trace: (typeof TRACES)[number], ran: string[]): void {
  if (ran.includes(trace.name) || !askTrace(desk, trace).answers[0]!.ok) return;
  ran.push(trace.name);
  growing.set(trace.pid, trace.bytes);
  look();
}

test("HEY-249: the reading is cut to what the floor leaves, a trace that does not fit is put off, and free memory never goes under 3 GB", () => {
  const replay = host();
  const { desk, growing, seen, look } = replay;
  const reading = asked(desk, READING).answers.at(-1)!;
  assert.ok(reading.ok);
  growing.set(1, reading.lease.jobs * READER * OVERSHOOT);
  look();
  const ran: string[] = [];
  const tick = (): void => {
    for (const trace of TRACES) startTrace(replay, trace, ran);
  };
  tick();
  assert.deepEqual(ran, [], "both put off while the reading holds the memory");
  growing.delete(1);
  look();
  desk.release(reading.lease.id);
  tick();
  assert.deepEqual(ran, ["trace-ingest", "trace-publish"]);
  assert.ok(seen.lowest >= DONE_WHEN, `lowest ${seen.lowest / GB} GB`);
});

test("HEY-249: CONTROL: the reading as it declared itself beside the two traces with no lease takes free memory under 3 GB", () => {
  const { growing, seen, look } = host();
  growing.set(1, 6 * READER * OVERSHOOT);
  for (const { pid, bytes } of TRACES) growing.set(pid, bytes);
  look();
  assert.ok(seen.lowest < DONE_WHEN, `lowest ${seen.lowest / GB} GB`);
});
