/** HEY-477: the board's pressure guard writes the CPU limits: a look of its jobserver reaches `busctl`, here a stand-in over a made-up runs' slice */
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { RUNS_CGROUP_ENV } from "../host-memory/reading.ts";
import { closedAfter, socketStateDirectory } from "../jobserver/desk.test.support.ts";
import { emptyQueue } from "../queue-store/queue.ts";
import { pressureGuardOf } from "../server/pressure-guard.ts";
import type { BoardRead, PressureGuardGiven } from "../server/pressure-guard.types.ts";

const SCOPE = "agent-org-run-HEY_1-100.scope";

/** Why this test cannot run here, or false. */
const whyNot = (): string | false => (existsSync("/proc/pressure/cpu") && availableParallelism() > 1 ? false : "it needs a host with pressure figures and more than one core");

/** A runs' slice with one run's scope held to 1 core, which an idle ledger gives more. */
function madeUpSlice(): string {
  const slice = temporaryDirectory("cpu-limits-slice-");
  mkdirSync(join(slice, SCOPE));
  const files = { "memory.current": "1", "memory.stat": "anon 1", "cpu.max": "100000 100000" };
  for (const [file, text] of Object.entries(files)) writeFileSync(join(slice, SCOPE, file), `${text}\n`);
  return slice;
}

/** A `busctl` first on `PATH` that only notes its arguments, in the file answered. */
function standInBusctl(): string {
  const directory = temporaryDirectory("cpu-limits-bin-");
  const calls = join(directory, "calls");
  writeFileSync(join(directory, "busctl"), `#!/bin/sh\necho "$@" >> '${calls}'\n`);
  chmodSync(join(directory, "busctl"), 0o755);
  process.env.PATH = `${directory}${delimiter}${process.env.PATH}`;
  return calls;
}

/** Wait until the file at `path` holds a whole line, which the looks after the jobserver has settled write. The shell makes the file before it writes to it, so a file that is only there says nothing yet. */
async function written(path: string): Promise<void> {
  const deadline = Date.now() + 30_000;
  while (!hasWholeLine(path)) await pauseBefore(deadline);
}

/** Whether the file at `path` is there and holds a line that has ended. */
const hasWholeLine = (path: string): boolean => existsSync(path) && readFileSync(path, "utf8").includes("\n");

/** Wait a moment, unless the `deadline` has passed. */
async function pauseBefore(deadline: number): Promise<void> {
  assert.ok(Date.now() < deadline, "no limit was written");
  await sleep(250);
}

test("HEY-477: the board's jobserver writes the limit of a run's scope once it has settled", { skip: whyNot(), timeout: 60_000 }, async () => {
  const calls = standInBusctl();
  process.env[RUNS_CGROUP_ENV] = madeUpSlice();
  const board = (() => ({ pool: {} })) as unknown as BoardRead;
  const load = { look: async () => [], noteSetAside: () => {} } as unknown as PressureGuardGiven["load"];
  const { jobserver } = pressureGuardOf(socketStateDirectory(), board, { keys: () => ({ queue: emptyQueue(1), clones: [], plans: false }), fleetCommand: () => [], load });
  closedAfter(() => jobserver.close());
  await jobserver.start();
  await written(calls);
  assert.match(readFileSync(calls, "utf8"), new RegExp(String.raw`SetUnitProperties sba\(sv\) ${SCOPE} true 1 CPUQuotaPerSecUSec t \d+`));
});
