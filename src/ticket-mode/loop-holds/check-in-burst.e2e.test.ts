/**
 * The whole check-in burst (HEY-660) against a throwaway board, with a stand-in `ssh` that runs the command here. With the inspector, on a board that is not the service's own: both threads are profiled, a hold made
 * during a burst is named, and the inspector is closed again. Without it: nothing is opened, and the samples say the thread was held.
 */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmodSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtempDisposable } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";

import { readRun, report } from "../../../scripts/check-in-burst/host/analyse-program.ts";
import { CHECKOUT } from "../../../scripts/loop/loop-load-stand-ins.ts";
import { startThrowawayInstance } from "../../../scripts/loop-load-program/instance.ts";
import { freePorts } from "../../../scripts/loop-load-program/ports.ts";
import { timedRead } from "../../../scripts/loop-load-program/reads.ts";
import type { Asserted, BurstRun, Form, ProfiledThread } from "./check-in-burst.e2e.types.ts";

const SEEN = ["check-in", "ticket-0", "ticket-1", "host-read"];
/** A unit with no process and no journal, so that no hold of a board this host does run is read. */
const UNIT = "--unit=check-in-burst-test.service";
const INSPECTED: Form = { options: ["--quiet=1", "--settle=0"], ends: String.raw`2 bursts, \d+ calls failed, inspector closed` };
const UNINSPECTED: Form = { options: ["--no-inspector", "--settle=4"], ends: String.raw`1 bursts, \d+ calls failed, inspector never opened` };

test("a burst profiles the board, names what held it and leaves no inspector open", { skip: process.platform !== "linux" }, async () => {
  await using folder = await mkdtempDisposable(join(tmpdir(), "check-in-burst-"));
  await assertBurstIn(folder.path, assertBurst);
});

test("a burst with no inspector opens none and says from the samples that the board thread was held", { skip: process.platform !== "linux" }, async () => {
  await using folder = await mkdtempDisposable(join(tmpdir(), "check-in-burst-"));
  await assertBurstIn(folder.path, assertUninspected);
});

/** A board started in `directory`, burst against it as `asserted` says, and stopped. */
async function assertBurstIn(directory: string, asserted: Asserted): Promise<void> {
  const { port: inspectPort } = await freePorts();
  const board = await boardInspectedOn(directory, inspectPort);
  await using running = { board, [Symbol.asyncDispose]: board.stop };
  await asserted({ board: running.board, directory, inspectPort });
}

/** A throwaway board in `directory`, whose inspector opens on `inspectPort` when signalled, in place of Node's own port. */
async function boardInspectedOn(directory: string, inspectPort: number): Promise<BurstRun["board"]> {
  const options = process.env.NODE_OPTIONS ?? "";
  process.env.NODE_OPTIONS = `${options} --inspect-port=${inspectPort}`;
  const board = await startThrowawayInstance(directory, { holdsBoardThread: true, quiet: true });
  process.env.NODE_OPTIONS = options;
  return board;
}

/** The `run` against its `board` in its `directory`, and what it must show; its `inspectPort` must be closed after it. */
async function assertBurst(run: BurstRun): Promise<void> {
  const { board, inspectPort } = run;
  const folder = await burst(run, INSPECTED);
  assertProfiled(folder);
  assertRead(folder, /^The board thread was held: .*loop-load-hold.*, during a late call\./);
  const inspector = await timedRead(inspectPort, "/json/list");
  const queue = await timedRead(board.port, "/api/queue");
  assert.deepEqual([inspector.status, queue.status], [0, 200]);
}

/** The `run` with no inspector, and what it must show. */
async function assertUninspected(run: BurstRun): Promise<void> {
  const folder = await burst(run, UNINSPECTED);
  assert.deepEqual(readdirSync(folder).filter((name) => name.startsWith("profile")), []);
  assertRead(folder, /^The board thread was held during a late call \(burst 1\) and the kept profile does not name what by\./);
  const inspector = await timedRead(run.inspectPort, "/json/list");
  assert.equal(inspector.status, 0);
}

/** The bursts of the `directory`'s board with the `asked` options of a form, ending as `ends` says, its inspector on `inspectPort`; answers the results' folder. */
async function burst({ directory, inspectPort }: BurstRun, { options: asked, ends }: Form): Promise<string> {
  const options = ["--host=here", `--ssh=${standInSsh(directory)}`, UNIT, `--node=${process.execPath}`, `--tool=${join(CHECKOUT, "src/bin.ts")}`, `--checkout=${CHECKOUT}`, `--out=${join(directory, "out")}`,
    `--pid=${launcherIn(directory)}`, `--inspect-port=${inspectPort}`, "--keys=HEY-1", "--tickets=2", "--bursts=1", "--every=8", ...asked];
  const { stdout } = await promisify(execFile)(process.execPath, [join(CHECKOUT, "scripts/check-in-burst/burst.ts"), ...options]);
  const folder = new RegExp(`^${ends}\nresults: (.+)$`, "m").exec(stdout)?.[1];
  assert.ok(folder, stdout);
  return folder;
}

/** An `ssh` in `directory` that runs the command here. The board thread is held as the direct read of `/api/host` starts, so that read is late. */
function standInSsh(directory: string): string {
  const ssh = join(directory, "ssh");
  const held = join(directory, "board-thread.start");
  writeFileSync(ssh, `#!/bin/sh\nshift 5\nexport ATOMAUT_HOST='${join(directory, "host.json")}'\ncase "$1" in *read-host*) touch '${held}';; esac\nexec sh -c "$1"\n`);
  chmodSync(ssh, 0o755);
  return ssh;
}

/** The process of the `ticket:serve` launcher of the throwaway board in `directory`: what a service manager would call the board's main process. */
function launcherIn(directory: string): number {
  const pids = readdirSync("/proc").filter((name) => /^\d+$/.test(name));
  return Number(pids.find((pid) => isLauncherOf(pid, directory)));
}

/** Whether process `pid` is the launcher of the board in `directory`; one that ended meanwhile is not. */
function isLauncherOf(pid: string, directory: string): boolean {
  try {
    return readFileSync(`/proc/${pid}/cmdline`, "utf8").includes("ticket:serve") && readFileSync(`/proc/${pid}/environ`, "utf8").includes(join(directory, "host.json"));
  } catch {
    return false;
  }
}

/** Both threads that serve the board were profiled in the run of `folder`. */
function assertProfiled(folder: string): void {
  const profiled = JSON.parse(readFileSync(join(folder, "profile-1.json"), "utf8")) as ProfiledThread[];
  const threads = profiled.map(({ thread }) => thread);
  assert.deepEqual(["main", "request-thread.ts"].filter((name) => !threads.includes(name)), [], `profiled: ${threads.join(", ")}`);
}

/** The run of `folder` timed each call's requests, and its report says what `verdict` does. */
function assertRead(folder: string, verdict: RegExp): void {
  const bursts = readRun(folder);
  const [first] = bursts;
  assert.deepEqual(first.calls.map(({ id }) => id), SEEN);
  assert.deepEqual(first.calls.filter(({ span }) => span === null), []);
  assert.match(report(bursts), verdict);
}
