/** HEY-249: a trace job holds a lease of what it was measured to need, or is put off */
import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { GB, hostSample } from "../../ticket-mode/host-pressure/samples.test.support.ts";
import { closedAfter, madeUpDesk, socketPath, until } from "../../ticket-mode/jobserver/desk.test.support.ts";
import { serveJobserver } from "../../ticket-mode/jobserver/socket.ts";
import { connectJobserver } from "../../ticket-mode/jobserver/socket/client.ts";
import { leaseTrace, needOf, recordPeak } from "./memory-share.ts";
import type { TraceShareDependencies, WorldOptions } from "./memory-share.types.ts";

const DAY = 86_400_000;
const NOW = Date.parse("2026-12-21T12:00:00Z");
/** A local estimate that reads the host as calm, with 4 jobs and 1 GB of memory and no state. */
const local = async () => ({ jobs: 4, memoryBytes: GB, state: null, reason: "local" });

/** The dependencies over a made-up desk on a real socket (none when `served` is false), for a process in `environment`, with `localBytes` for the local estimate. */
async function world({ served = true, env: environment = {}, localBytes = 20 * GB }: WorldOptions = {}) {
  const path = socketPath();
  const made = madeUpDesk();
  if (served) {
    const server = await serveJobserver(path, made.desk);
    closedAfter(() => server.close());
  }
  const dependencies: TraceShareDependencies = {
    env: environment, pid: 3, now: () => NOW, totalBytes: 32 * GB, file: join(temporaryDirectory("trace-memory-"), "trace-memory.json"),
    seams: { connect: () => connectJobserver(path), local: async () => ({ jobs: 4, memoryBytes: localBytes, state: "calm", reason: "local" }), err: () => {}, pause: async () => {} },
  };
  return { ...made, deps: dependencies };
}

test("HEY-565: with no history the ingest asks for 1 GB and the publisher for 2 GB, and never more than half the host", async () => {
  const { deps } = await world();
  assert.equal(needOf("trace-ingest", deps), GB);
  assert.equal(needOf("trace-publish", deps), 2 * GB);
  assert.equal(needOf("trace-publish", { ...deps, totalBytes: 3 * GB }), 1.5 * GB);
});

test("HEY-565: the publisher's peaks from before it read through the index do not size its lease", async () => {
  const { deps } = await world();
  const today = new Date(NOW).toISOString().slice(0, 10);
  for (const job of ["map", "row"]) writeFileSync(deps.file.replace(/\.json$/, () => `-${job}.json`), JSON.stringify({ [today]: 7.9 * GB }));
  assert.equal(needOf("trace-publish", deps), 2 * GB);
  recordPeak("map", 2.5 * GB, { file: deps.file, now: NOW });
  recordPeak("row", 1 * GB, { file: deps.file, now: NOW });
  assert.deepEqual(["map", "row"].map((job) => existsSync(deps.file.replace(/\.json$/, () => `-${job}-indexed.json`))), [true, true]);
  assert.equal(needOf("trace-publish", deps), 3 * GB);
});

test("HEY-403: the ingest's peaks from before it had an index do not size its lease", async () => {
  const { deps } = await world();
  writeFileSync(deps.file.replace(/\.json$/, "-ingest.json"), JSON.stringify({ [new Date(NOW).toISOString().slice(0, 10)]: 7.7 * GB }));
  assert.equal(needOf("trace-ingest", deps), GB);
});

test("HEY-249: the need is the largest daily peak of the last 7 days plus a fifth, at least 1 GB; the publisher's covers the map and the rows", async () => {
  const { deps } = await world();
  const at = (daysAgo: number) => ({ file: deps.file, now: NOW - daysAgo * DAY });
  recordPeak("ingest", 9 * GB, at(8));
  recordPeak("ingest", 5 * GB, at(2));
  recordPeak("ingest", 1 * GB, at(0));
  assert.equal(needOf("trace-ingest", deps), 6 * GB);
  assert.equal(needOf("trace-publish", deps), 2 * GB, "no history of its own");
  recordPeak("row", 0.2 * GB, at(0));
  assert.equal(needOf("trace-publish", deps), GB);
  recordPeak("map", 2.5 * GB, at(0));
  recordPeak("map", 1 * GB, at(0));
  assert.equal(needOf("trace-publish", deps), 3 * GB, "a lighter run later in the day keeps the day's largest");
});

test("HEY-249: the lease is for the need, ends on close, and a killed job makes the next one larger", async () => {
  const { deps, desk } = await world();
  const share = await leaseTrace("trace-publish", deps);
  assert.ok("close" in share);
  assert.deepEqual(desk.leases().map(({ name, jobs, memoryBytes }) => [name, jobs, memoryBytes]), [["trace-publish", 1, 2 * GB]]);
  share.killed("map");
  share.close();
  await until(() => desk.leases().length === 0);
  assert.equal(needOf("trace-publish", deps), 3 * GB);
});

test("HEY-249: a job that does not fit is put off with the board's reason", async () => {
  const { deps, world: host, desk } = await world();
  host.sample = hostSample({ availableBytes: 6.1 * GB });
  assert.deepEqual(await leaseTrace("trace-publish", deps), { putOff: "waits for memory: needs about 2.0 GB, 1.0 GB free" });
  assert.equal(desk.leases().length, 0);
});

test("HEY-249: with a silent board a job goes ahead when the local estimate holds it, and is put off when it does not", async () => {
  const offline = await world({ served: false });
  const share = await leaseTrace("trace-publish", offline.deps);
  assert.ok("close" in share);
  share.close();
  const tightWorld = await world({ served: false, localBytes: GB });
  const tight = await leaseTrace("trace-publish", tightWorld.deps);
  assert.deepEqual(tight, { putOff: "board not answering, and the local estimate has 1.0 GB of the 2.0 GB needed" });
});

test("HEY-339: a job put off on a silent board's estimate leaves no share that a board would later take on", async () => {
  const { deps, desk } = await world({ served: false, localBytes: GB });
  const path = socketPath();
  let isUp = false;
  const connect = () => connectJobserver(isUp ? path : `${path}-none`);
  assert.ok("putOff" in await leaseTrace("trace-publish", { ...deps, seams: { ...deps.seams, connect } }));
  const server = await serveJobserver(path, desk);
  closedAfter(() => server.close());
  isUp = true;
  await new Promise((done) => setTimeout(done, 50));
  assert.equal(desk.leases().length, 0);
});

test("HEY-249: inside a budget run the trace takes no lease of its own", async () => {
  const { deps, desk } = await world({ env: { ATOMAUT_BUDGET_RUN: "1:x" } });
  assert.ok("close" in await leaseTrace("trace-publish", deps));
  assert.equal(desk.leases().length, 0);
});

test("HEY-249: with a silent board a host that cannot be read holds no trace back", async () => {
  const { deps } = await world({ served: false });
  const share = await leaseTrace("trace-publish", { ...deps, seams: { ...deps.seams, local } });
  assert.ok("close" in share);
  share.close();
});
