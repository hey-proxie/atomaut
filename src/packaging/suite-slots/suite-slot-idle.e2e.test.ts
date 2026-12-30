/**
 * A HOLDER THAT DOES NOTHING LOSES ITS SLOT, AND ONE THAT COMPUTES KEEPS IT (HEY-506). Each case uses a private slot directory, never the host's, and an idle time of seconds.
 * A "run" here does what an rstest config does (`holdSuiteSlot`), so its holder is the shell that watches it.
 */
import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { after, afterEach, describe, test } from "node:test";

import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { needsProc } from "../../lib/test-runs/needs-proc.ts";
import { slotReport } from "../../suite-slots/suite-slot-hold-program/slot-report.ts";
import { HOLDER_NAME, IDLE_ENDS_LOG } from "../../suite-slots/suite-slot-record/slot-folder.ts";
import { IDLE_MS, runUnderSlot, watchArguments } from "../../suite-slots/suite-slots-program.ts";
import { environment, freed, freshIn, isGone, killAll, pause, procText, slotLock, until } from "../slot-ceiling/slot-ceiling.test.support.ts";
import { isLockFree } from "../slot-ceiling/slot-lock.test.support.ts";
import { idleRun, SHORT_IDLE_MS, stoppedFor } from "./suite-slot-idle.test.support.ts";

/** Longer than the idle time by enough looks that a run still there was judged. */
const PAST_IDLE_MS = 7000;
const SKIP = { skip: needsProc() };
/** The modes of a run that keeps its slot, and so is still there when its case has passed. */
const KEEPING = ["computes", "child-computes", "waits"];

const scratch = temporaryDirectoryForFile("suite-idle-");
const fresh = freshIn(scratch);
const started: ChildProcess[] = [];
after(() => killAll(started, scratch));
afterEach(() => killAll(started.splice(0), scratch));
/** The processes of the cases whose run keeps its slot, which would run on for their whole life. */
const kept: number[] = [];

const idle = (mode: string) => idleRun(mode, { directory: fresh(mode), started });

const idleEnds = (directory: string): string[][] => {
  const log = join(directory, IDLE_ENDS_LOG);
  return existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((line) => line.split("\t")) : [];
};

/** The shell that holds the slot of the run `pid`. */
const holderOf = (pid: number): number => Number(readdirSync("/proc").find((name) => {
  const stat = procText(name, "stat");
  return Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ", 2)[1]) === pid && procText(name, "cmdline").split("\0", 4)[3] === HOLDER_NAME;
}));

describe("a holder that does nothing is ended, and one that works or waits is not", () => {
  for (const mode of ["sleeps", "stale-record"]) {
    test(`${mode}: it and its child are gone, the slot is free, and the run and the log say why`, SKIP, async () => {
      const made = await idle(mode);
      assert.equal(isLockFree(slotLock(made.directory)), false, "CONTROL: held at first");
      await until("the run to be ended", () => isGone(made.run.pid as number));
      await until("the child to be gone", () => isGone(made.child));
      await freed(made.directory);
      const [[, pid, heldMs, slot, label], ...more] = idleEnds(made.directory);
      assert.deepEqual([more.length, pid, slot, label], [0, String(made.run.pid), "0", `ticket HEY-TEST · ${mode}`]);
      assert.ok(Number(heldMs) >= SHORT_IDLE_MS - 1000, `held ${heldMs} ms`);
      assert.match(made.said(), new RegExp(String.raw`^suite-slots: this run held slot 0 and used next to no CPU for 0m03s, so it is being ended to let others run \(HEY-506\): ticket HEY-TEST · ${mode}; the test files that had not finished are named in the run's VERDICT line below; no such line means the run is red$`, "m"));
      assert.match(slotReport({ dir: made.directory, hours: 1 }), new RegExp(`runs ended idle: 1\\nended idle: .+, pid ${made.run.pid}, slot 0, \`ticket HEY-TEST · ${mode}\``));
    });
  }

  for (const mode of KEEPING) {
    test(`${mode}: the run keeps its slot past the idle time`, SKIP, async () => {
      const made = await idle(mode);
      kept.push(made.run.pid as number, made.child);
      await pause(PAST_IDLE_MS);
      assert.deepEqual([isGone(made.run.pid as number), isLockFree(slotLock(made.directory)), idleEnds(made.directory)], [false, false, []]);
    });
  }

  test("a run that kept its slot is ended with its case, and takes no core from the cases after it", SKIP, async () => {
    await until("the processes of the cases above to be gone", () => kept.every(isGone));
    assert.equal(kept.length, 2 * KEEPING.length, "CONTROL: each of those cases left a run and a child");
  });

  test("a run and its watch that were both stopped for longer than the idle time are not ended at the first look after", SKIP, async () => {
    const made = await idle("sleeps");
    const holder = holderOf(made.run.pid as number);
    await stoppedFor({ pids: [holder, made.run.pid as number], ms: PAST_IDLE_MS, started });
    await pause(1500);
    assert.deepEqual([isGone(made.run.pid as number), idleEnds(made.directory)], [false, []]);
    await until("the run to be ended a whole idle time later", () => isGone(made.run.pid as number));
  });

  test("a command that exits 0 when it is ended idle did not pass", SKIP, async () => {
    const directory = fresh("command");
    const status = await runUnderSlot({ command: "sh", args: ["-c", 'trap "exit 0" TERM; sleep 60 & wait'], dir: directory, env: environment(directory), output: "ignore", idleMs: SHORT_IDLE_MS, graceMs: 500, label: "idle" });
    assert.deepEqual([status, idleEnds(directory).length], [143, 1]);
    await freed(directory);
  });
});

test("the idle time is 180 seconds, looked at every 15, unless a test says otherwise", () => {
  assert.equal(IDLE_MS, 180_000);
  assert.deepEqual(watchArguments({ pid: 1, slot: 0, slotDir: "/s", label: "x", since: 0, maxHoldMs: 1000, graceMs: 1000 }).slice(8, 11), ["180", "15", "240"]);
  assert.deepEqual(watchArguments({ pid: 1, slot: 0, slotDir: "/s", label: "x", since: 0, maxHoldMs: 1000, graceMs: 1000, idleMs: 3000 }).slice(8, 11), ["3", "1", "63"]);
});
