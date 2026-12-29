/**
 * A TEST THAT FAILS, OR IS KILLED, LEAVES NO PROCESS OF THE IDLE FILE BEHIND (HEY-596). Each case runs `suite-slot-idle-leftovers-fixture.ts` as a test process of its own and makes it fail, or kills it, on
 * purpose. It reads processes with `ps`, which Linux and a Mac both have, so it runs on both as it is. A zombie is not counted as a process.
 */
import assert from "node:assert/strict";
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { freshIn, killAll, killIfThere, pause, waitsFor } from "../slot-ceiling/slot-ceiling.test.support.ts";
import type { ProcessRow, Report } from "./suite-slot-idle-leftovers.e2e.types.ts";

const SETUP = new URL("../../test-host/test-host-setup.ts", import.meta.url).href;
const FIXTURE = fileURLToPath(new URL("suite-slot-idle-leftovers-fixture.ts", import.meta.url));
/** The life of the processes of a case that kills its test process: long enough to be seen alive, short enough to wait for. */
const LIFE_SECONDS = 4;
/** Long enough that a busy machine sees the run stopped before the helper resumes it. */
const STOP_MS = 6000;
/** The time over a life that a process may take to be gone, on a busy machine. */
const SLACK_MS = 8000;
const LIFE_MS = LIFE_SECONDS * 1000;
/** How often `ps` is asked: a file may start 50 programs. */
const LOOK_MS = 1000;

const scratch = temporaryDirectoryForFile("idle-leftovers-");
const fresh = freshIn(scratch);
const started: ChildProcess[] = [];
/** The process groups of the fixtures' runs, ended here too: a case that fails must leave none either. */
const groups: number[] = [];
after(() => {
  killAll(started, scratch);
  for (const group of groups) killIfThere(-group);
});

const membersOf = (group: number): number[] => processes().filter((row) => row.group === group).map((row) => row.pid);

/** Every process of this machine that is not a zombie. */
function processes(): ProcessRow[] {
  const { status, stdout } = spawnSync("ps", ["-A", "-o", "pid=,pgid=,stat="], { encoding: "utf8" });
  assert.equal(status, 0, "ps runs");
  const rows = stdout.split("\n").map((line) => line.trim().split(/\s+/)).map(([pid, group, state = ""]) => ({ pid: Number(pid), group: Number(group), state }));
  return rows.filter((row) => row.state !== "" && !row.state.startsWith("Z"));
}

/** Wait until the group `group` has no process, and fail naming what is left when it still has one after {@link SLACK_MS}. */
async function emptied(group: number): Promise<void> {
  const stop = Date.now() + SLACK_MS;
  for (let left = membersOf(group); left.length > 0; left = membersOf(group)) {
    assert.ok(Date.now() < stop, `still running in group ${group}: ${left.join(", ")}`);
    await pause(LOOK_MS);
  }
}

/** Start the fixture's test process for the case `how`, with `variables` over its environment, and answer it once it has said who is who, with both processes seen alive. */
async function fixture(how: string, variables: NodeJS.ProcessEnv = {}) {
  const directory = fresh(how);
  const report = join(directory, "report");
  const environment: NodeJS.ProcessEnv = { ...process.env, NODE_TEST_CONTEXT: undefined, TMPDIR: directory, LEFTOVERS_CASE: how, LEFTOVERS_REPORT: report, ...variables };
  const runner = spawn(process.execPath, ["--import", SETUP, "--test", FIXTURE], { env: environment, stdio: ["ignore", "pipe", "pipe"] });
  started.push(runner);
  let said = "";
  for (const stream of [runner.stdout, runner.stderr]) stream.on("data", (chunk) => { said += String(chunk); });
  const exit = new Promise<number | null>((done) => runner.once("close", done));
  for (const stop = Date.now() + 30_000; !existsSync(report); await pause(50)) assert.ok(Date.now() < stop && runner.exitCode === null, `the fixture did not report:\n${said}`);
  const who = JSON.parse(readFileSync(report, "utf8")) as Report;
  groups.push(who.run);
  assert.equal(who.mode, variables.LEFTOVERS_MODE ?? "child-computes", "CONTROL: the run does what the case asks for");
  const alive = membersOf(who.run);
  assert.ok(alive.includes(who.run) && alive.includes(who.child), `CONTROL: the run ${who.run} and its child ${who.child} run in one group, not ${alive.join(", ")}`);
  return { ...who, exit, goOn: () => writeFileSync(`${report}.go`, ""), said: () => said };
}

/** Kill the test process of `made` in the middle of its test, so that no cleanup runs, and see that its run is still there. */
function killWorker(made: Report): void {
  process.kill(made.worker, "SIGKILL");
  assert.ok(membersOf(made.run).includes(made.run), "CONTROL: killing the test process ends no process of its run");
}

describe("no process of the idle file is left", () => {
  test("when an assertion fails, the cleanup ends the run and its busy child", { timeout: 60_000 }, async () => {
    const made = await fixture("fail");
    made.goOn();
    assert.notEqual(await made.exit, 0, made.said());
    assert.match(made.said(), /on purpose: the cleanup has to end the processes/);
    await emptied(made.run);
  });

  for (const mode of ["child-computes", "computes", "sleeps"]) {
    test(`when the test process is killed, a run that ${mode} ends by itself`, { timeout: 60_000 }, async () => {
      const made = await fixture("hang", { LEFTOVERS_MODE: mode, LEFTOVERS_LIFE: String(LIFE_SECONDS) });
      killWorker(made);
      await pause(LIFE_MS);
      await assert.doesNotReject(emptied(made.run));
    });
  }

  test("when the test process is killed while the run is stopped, the run is resumed and ends by itself", { timeout: 60_000 }, async () => {
    const made = await fixture("stopped", { LEFTOVERS_LIFE: String(LIFE_SECONDS), LEFTOVERS_STOP_MS: String(STOP_MS) });
    assert.match(processes().find((row) => row.pid === made.run)?.state ?? "", /^T/, "CONTROL: the run is stopped");
    killWorker(made);
    await pause(LIFE_MS);
    await emptied(made.run);
  });
});

describe("the cleanup and the waits of the slot tests", () => {
  test("`killAll` ends the group of a child it was given, with no `/proc` to search and no variable to know it by", async () => {
    const child = spawn("sh", ["-c", "sleep 30 & wait"], { stdio: "ignore", detached: true });
    started.push(child);
    const group = child.pid as number;
    for (const stop = Date.now() + SLACK_MS; membersOf(group).length < 2; await pause(LOOK_MS)) assert.ok(Date.now() < stop, "the shell did not start its child");
    killAll([child], scratch, join(scratch, "no-proc"));
    await emptied(group);
  });

  test("a wait for a file that never comes gives up with a status that is not 0, and one for a file that is there is 0", () => {
    const file = join(fresh("waits"), "file");
    const wait = () => spawnSync("sh", ["-c", waitsFor("$0", 3), file], { timeout: SLACK_MS }).status;
    assert.equal(wait(), 1);
    assert.equal(existsSync(file), false);
    writeFileSync(file, "");
    assert.equal(wait(), 0);
  });
});
