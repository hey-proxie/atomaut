// @ts-check
/** HEY-143: the peaks the jobserver learns */
import assert from "node:assert/strict";
import { test } from "node:test";

import { loadPeaks } from "../../host-pressure/resource-use/peaks.ts";
import { closedAfter,UNIT_A } from "../desk.test.support.ts";
import { jobserverSocket } from "../socket.ts";
import { connectJobserver } from "../socket/client.ts";
import { made } from "./made-host.test.support.ts";

/** What a second run of a command is given on a host of `cores`, after a first run of it, under another name, peaked at 5 GB. */
async function secondRunBytes(cores: number): Promise<number> {
  const scope = `${UNIT_A}-cmd-2.scope`;
  const host = { some: 0, scopes: {} as Record<string, number>, clock: 0, cores };
  const { jobserver, stateDirectory } = made(host);
  await jobserver.start();
  closedAfter(() => jobserver.close());
  const client = await connectJobserver(jobserverSocket(stateDirectory));
  closedAfter(() => client.close());
  const first = await client.acquire({ pid: 1, name: "first", command: "o/r:.:abc", scope }, () => {});
  assert.ok(first.ok);
  host.scopes = { [scope]: 5 * 1024 ** 3 };
  await jobserver.tick();
  host.scopes = {};
  await jobserver.tick();
  await client.release(first.lease.id);
  const second = await client.acquire({ pid: 1, name: "second", command: "o/r:.:abc" }, () => {});
  assert.ok(second.ok);
  return second.lease.memoryBytes;
}

test("HEY-143: when a run's scopes are gone its peak is written under its kind, and a command's under its name", async () => {
  const run = `${UNIT_A}-1.scope`;
  const command = `${UNIT_A}-cmd-2.scope`;
  const host = { some: 0, scopes: { [run]: 1000 } as Record<string, number>, clock: 0 };
  const { jobserver, stateDirectory } = made(host);
  await jobserver.start();
  closedAfter(() => jobserver.close());
  const client = await connectJobserver(jobserverSocket(stateDirectory));
  closedAfter(() => client.close());
  await client.acquire({ pid: 1, name: "suite", jobs: 1, memoryBytes: 10, scope: command }, () => {});
  host.scopes = { [run]: 1000, [command]: 5000 };
  await jobserver.tick();
  host.scopes = {};
  await jobserver.tick();
  const peaks = loadPeaks(stateDirectory);
  assert.deepEqual(Object.keys(peaks).toSorted((a, b) => a.localeCompare(b)), ["cmd:suite", "run:worker:atomaut/Feature"]);
  assert.deepEqual([peaks["cmd:suite"][0].memoryBytes, peaks["run:worker:atomaut/Feature"][0].memoryBytes], [5000, 1000]);
  assert.deepEqual([peaks["cmd:suite"][0].jobs, peaks["run:worker:atomaut/Feature"][0].jobs], [1, undefined]);
});

test("HEY-467: a run's peak is learnt, and a second run of the same command under another --name is given it with 20% over, with 1 core free and with 8", async () => {
  for (const cores of [1, 8]) assert.equal(await secondRunBytes(cores), 6 * 1024 ** 3, `${cores} cores`);
});
