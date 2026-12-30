/**
 * The test process that `suite-slot-idle-leftovers.e2e.test.ts` makes fail, or kills, on purpose (HEY-596). It starts a run of the idle file's own kind, writes down who is who, and then does what
 * `LEFTOVERS_CASE` says: `fail` fails an assertion once told to go on, `hang` waits to be killed, and `stopped` waits to be killed with the run under `SIGSTOP`.
 * The run has `CI` set, so it takes no suite slot and has no idle rule, on Linux as on a Mac: nothing but the cleanup and each process's own life ends a process.
 * Its cleanup is given no `/proc` to search, so that it ends on Linux only what it would end on a Mac.
 */
import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { existsSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";

import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { freshIn, killAll, pause, until } from "../slot-ceiling/slot-ceiling.test.support.ts";
import { idleRun, stoppedFor } from "./suite-slot-idle.test.support.ts";

const { LEFTOVERS_CASE: how, LEFTOVERS_MODE: mode = "child-computes", LEFTOVERS_LIFE: life, LEFTOVERS_REPORT: report = "", LEFTOVERS_STOP_MS: stopMs } = process.env;

const scratch = temporaryDirectoryForFile("idle-leftovers-run-");
const started: ChildProcess[] = [];
after(() => killAll(started, scratch, join(scratch, "no-proc")));

test("the case of the proof", async () => {
  const made = await idleRun(mode, { directory: freshIn(scratch)(mode), started, lifeSeconds: life === undefined ? undefined : Number(life), env: { CI: "true" } });
  if (how === "stopped") void stoppedFor({ pids: [made.run.pid as number], ms: Number(stopMs), started });
  writeFileSync(`${report}.part`, JSON.stringify({ worker: process.pid, run: made.run.pid, child: made.child, mode }));
  renameSync(`${report}.part`, report);
  if (how !== "fail") return void (await pause(60_000));
  await until("the proof to have seen both processes", () => existsSync(`${report}.go`));
  assert.fail("on purpose: the cleanup has to end the processes of a failed test");
});
