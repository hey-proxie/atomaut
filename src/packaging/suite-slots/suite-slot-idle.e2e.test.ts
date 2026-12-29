/**
 * A HOLDER THAT DOES NOTHING LOSES ITS SLOT, AND ONE THAT COMPUTES KEEPS IT (HEY-506). Each case uses a private slot directory, never the host's, and an idle time of seconds.
 * A "run" here does what an rstest config does (`holdSuiteSlot`), so its holder is the shell that watches it.
 */
import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { slotReport } from "../../suite-slots/suite-slot-hold-program.ts";
import { HOLDER_NAME, IDLE_ENDS_LOG } from "../../suite-slots/suite-slot-record.ts";
import { IDLE_MS, runUnderSlot, watchArguments } from "../../suite-slots/suite-slots-program.ts";
import { environment, freed, freshIn, isGone, killAll, pause, pidIn, procText, slotLock, until } from "../slot-ceiling/slot-ceiling.test.support.ts";
import { isLockFree } from "../slot-ceiling/slot-lock.test.support.ts";

const HOLD = fileURLToPath(new URL("../../suite-slots/suite-slot-hold-program.ts", import.meta.url));
const RECORD = fileURLToPath(new URL("../../suite-slots/suite-slot-record.ts", import.meta.url));
const SHORT_IDLE_MS = 3000;
/** Longer than the idle time by enough looks that a run still there was judged. */
const PAST_IDLE_MS = 7000;

const scratch = temporaryDirectoryForFile("suite-idle-");
const fresh = freshIn(scratch);
const started: ChildProcess[] = [];
after(() => killAll(started, scratch));

/** A run that takes a slot and then does what its mode says, leaving the pid of the child it started in the file it was given. */
const RUN = join(scratch, "run.mjs");
writeFileSync(RUN, String.raw`
import { spawn } from "node:child_process";
import { writeFileSync, renameSync } from "node:fs";
import { holdSuiteSlot } from ${JSON.stringify(pathToFileURL(HOLD).href)};
import { startTimeOf } from ${JSON.stringify(pathToFileURL(RECORD).href)};
const [childFile, mode] = process.argv.slice(2);
await holdSuiteSlot({ label: mode, pollMs: 20, idleMs: ${SHORT_IDLE_MS}, graceMs: 500 });
const busy = "while :; do :; done";
const computing = mode === "child-computes";
const child = spawn("sh", ["-c", computing ? busy : "exec sleep 60"], { stdio: "ignore" });
if (mode === "waits" || mode === "stale-record") {
  const at = mode === "waits" ? startTimeOf(child.pid) : "1";
  writeFileSync(process.env.ATOMAUT_SUITE_SLOT_DIR + "/on-lease-" + child.pid, at + "\n");
}
writeFileSync(childFile + ".tmp", String(child.pid));
renameSync(childFile + ".tmp", childFile);
if (mode === "computes") {
  for (;;) {}
}
setInterval(() => {}, 1000);
`);

async function idleRun(mode: string) {
  const directory = fresh(mode);
  const childFile = join(directory, "child");
  const run = spawn(process.execPath, [RUN, childFile, mode], { env: environment(directory), stdio: ["ignore", "ignore", "pipe"] });
  started.push(run);
  let said = "";
  run.stderr?.on("data", (chunk) => { said += String(chunk); });
  await until("the run's child to start", () => existsSync(childFile));
  return { directory, run, child: pidIn(childFile), said: () => said };
}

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
    test(`${mode}: it and its child are gone, the slot is free, and the run and the log say why`, async () => {
      const made = await idleRun(mode);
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

  for (const mode of ["computes", "child-computes", "waits"]) {
    test(`${mode}: the run keeps its slot past the idle time`, async () => {
      const made = await idleRun(mode);
      await pause(PAST_IDLE_MS);
      assert.deepEqual([isGone(made.run.pid as number), isLockFree(slotLock(made.directory)), idleEnds(made.directory)], [false, false, []]);
      made.run.kill("SIGKILL");
      process.kill(made.child, "SIGKILL");
    });
  }

  test("a run and its watch that were both stopped for longer than the idle time are not ended at the first look after", async () => {
    const made = await idleRun("sleeps");
    const holder = holderOf(made.run.pid as number);
    for (const pid of [holder, made.run.pid as number]) process.kill(pid, "SIGSTOP");
    await pause(PAST_IDLE_MS);
    for (const pid of [made.run.pid as number, holder]) process.kill(pid, "SIGCONT");
    await pause(1500);
    assert.deepEqual([isGone(made.run.pid as number), idleEnds(made.directory)], [false, []]);
    await until("the run to be ended a whole idle time later", () => isGone(made.run.pid as number));
  });

  test("a command that exits 0 when it is ended idle did not pass", async () => {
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
