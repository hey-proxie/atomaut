/**
 * module: A11-245, HEY-248 -- the real exec seam of the two fleet reads a wait is made of. The scripts are run, so these start programs; what a wait does with an answer is unit tested in `pool-wait.test.ts` and
 * `pool-wait-lease.test.ts`.
 */
import assert from "node:assert/strict";
import { chmodSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import { createFakeCodeHost } from "../../../plugins/fakes/code-host.ts";
import { workingNote } from "../../board-view/pull-status-and-notes/run-notes.ts";
import { clockOf } from "../../board-view/run-view/update-banner.ts";
import { deadlineOf } from "../../board-view/waits/wait-deadline.ts";
import { poolWorkSettled } from "../../pool-settle/pool-settled-fixture.ts";
import { ticketDirectory } from "../../ticket-source/ticket-paths.ts";
import { fleetJobStatusVia, fleetLeasesVia } from "../../wait-on/wait-read/fleet-client.ts";
import { herdrName } from "../pool.ts";
import { poolFixture } from "../pool-fixture.ts";
import type { PoolDependencies } from "../pool-seams.types.ts";
import type { UntilDone, UntilStep } from "./fleet-exec-seam.e2e.types.ts";

const NAME = herdrName("NBF-1");
const PANE = "w1:p1";
const MIN = 60_000;
const T0 = Date.UTC(2026, 11, 21, 16, 0, 0);
const flush = () => poolWorkSettled();
const lease = (over: Record<string, unknown> = {}) => ({ id: "l-1", holder: "fleet-jobs:fj-9", kind: "capture", boxes: ["a11y-worker-1", "a11y-worker-2"], label: "A11-794", takenAt: "2026-12-21T15:00:00Z", ...over });
const listing = (...leases: object[]): string => JSON.stringify({ at: "2026-12-21T16:00:00Z", leases, queue: [] });
const job = (state: string, over: Record<string, unknown> = {}): string => JSON.stringify({ id: "fj-1", state, progress: { done: 4, total: 6 }, ...over });

/**
 * NBF-1 wrote `working` declaring `waitingOn`, and went idle.
 * @param waitingOn the items the outcome declares
 * @param waitSeams the reads of the fleet the pool is given
 * @returns the pool, its prompts and the clock a test moves
 */
async function waitingRun(waitingOn: unknown, waitSeams: PoolDependencies["waitSeams"]) {
  let clock = T0;
  const made = poolFixture({ now: () => clock });
  const pool = made.restart({ codeHost: createFakeCodeHost(), waitSeams });
  await pool.tick();
  made.status.set(NAME, "working");
  await pool.tick();
  const file = join(ticketDirectory(made.settings, "NBF-1"), "outcome.json");
  writeFileSync(file, JSON.stringify({ kind: "working", reason: "waiting for the capture", waitingOn }));
  utimesSync(file, new Date(clock), new Date(clock));
  made.status.set(NAME, "idle");
  await pool.tick();
  await flush();
  const prompts = () => made.herdr.calls.filter((commandArguments) => commandArguments.includes("prompt") && commandArguments.includes(PANE)).map((commandArguments) => String(commandArguments.at(-1)));
  const pass = async () => { clock += MIN; await pool.tick(); await flush(); };
  const note = () => workingNote(made.entry("NBF-1"));
  const due = () => {
    const working = present(made.entry("NBF-1").working, "the working state of the NBF-1 run");
    return `, until ${clockOf(deadlineOf(working))}`;
  };
  return { pool, prompts, pass, note, due };
}

test("A11-245: the real exec seam: a stub `fleet` on the PATH answers `job status fj-1 --json`, and one that outlives its timeout is unreadable without holding a tick", async () => {
  const bin = temporaryDirectory("fleet-stub-");
  const script = join(bin, "fleet");
  writeFileSync(script, `#!/bin/sh\n[ "$1 $2 $3 $4" = "job status fj-1 --json" ] || { echo "unexpected: $*" >&2; exit 2; }\n[ -f "${bin}/slow" ] && exec sleep 5\ncat "${bin}/status.json"\n`);
  chmodSync(script, 0o755);
  writeFileSync(join(bin, "status.json"), job("done", { results: "/srv/fleet/jobs/fj-1" }));
  const environment = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
  const via = fleetJobStatusVia({ env: environment, timeoutMs: 300 });
  const woken = await waitingRun([{ fleetJob: "fj-1" }], { fleetJobStatus: via });
  await until(() => woken.prompts().length > 0, () => woken.pass());
  assert.equal(woken.prompts().length, 1);
  assert.match(woken.prompts()[0], /fleet job fj-1 is done; its results are at \/srv\/fleet\/jobs\/fj-1/);
  writeFileSync(join(bin, "slow"), "");
  const slow = await waitingRun([{ fleetJob: "fj-1" }], { fleetJobStatus: via });
  const started = Date.now();
  await slow.pool.tick();
  assert.ok(Date.now() - started < 250, "a tick does not wait for the program");
  await until(() => /could not read it/.test(slow.note()?.text ?? ""), () => slow.pass());
  assert.equal(slow.note()?.text, `Waiting on fleet job fj-1 (could not read it: fleet job status fj-1 did not answer in 0.3 s)${slow.due()}`);
  assert.deepEqual(slow.prompts(), [], "a program that outlives its timeout is pending, not a failure");
});

test("HEY-248: the real exec seam: a stub `fleet` runs `lease list --json` through the command prefix, and a failing one is unreadable", async () => {
  const bin = temporaryDirectory("fleet-lease-stub-");
  const script = join(bin, "fleet");
  writeFileSync(script, `#!/bin/sh\n[ "$1 $2 $3 $4" = "--prefix lease list --json" ] || { echo "unexpected: $*" >&2; exit 2; }\n[ -f "${bin}/broken" ] && { echo "control plane unreachable" >&2; exit 1; }\ncat "${bin}/leases.json"\n`);
  chmodSync(script, 0o755);
  writeFileSync(join(bin, "leases.json"), `pnpm banner\n${listing(lease())}`);
  const read = fleetLeasesVia({ command: [script, "--prefix"], timeoutMs: 2000 });
  assert.match(await read(), /"leases"/);
  writeFileSync(join(bin, "broken"), "");
  await assert.rejects(read(), /fleet lease list failed: control plane unreachable/);
  rmSync(join(bin, "broken"));
  const run = await waitingRun([{ fleetLease: "A11-794" }], { fleetLeases: () => read() });
  for (let attempt = 0; attempt < 60 && !/boxes held/.test(run.note()?.text ?? ""); attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    await run.pass();
  }
  assert.equal(run.note()?.text, `Waiting on the fleet lease of A11-794 (2 boxes held by A11-794)${run.due()}`, "a banner before the JSON is tolerated");
});

/** Calls `step` until `isDone` holds, waiting for real processes between: at most three seconds. */
async function until(isDone: UntilDone, step: UntilStep): Promise<void> {
  for (let attempt = 0; attempt < 60 && !isDone(); attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    await step();
  }
}

test("HEY-523: the error of a lease list on a host with no fleet client keeps ENOENT as its cause", async () => {
  const missing = join(temporaryDirectory("fleet-none-"), "fleet");
  await assert.rejects(fleetLeasesVia({ command: [missing] })(), (error: Error) => (error.cause as NodeJS.ErrnoException).code === "ENOENT");
});
