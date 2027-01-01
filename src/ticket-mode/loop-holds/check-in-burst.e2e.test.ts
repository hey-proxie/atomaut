/**
 * The whole check-in burst (HEY-660) against a throwaway board, with a stand-in `ssh` that runs the command here: the inspector is opened, both threads are profiled, a hold made during a burst
 * is named, and the inspector is closed again.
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
import type { BurstRun, ProfiledThread } from "./check-in-burst.e2e.types.ts";

const SEEN = ["check-in", "ticket-0", "ticket-1", "host-read"];

test("a burst profiles the board, names what held it and leaves no inspector open", { skip: process.platform !== "linux" }, async () => {
  await using folder = await mkdtempDisposable(join(tmpdir(), "check-in-burst-"));
  await assertBurstIn(folder.path);
});

/** A board started in `directory`, burst against it, and stopped. */
async function assertBurstIn(directory: string): Promise<void> {
  const { port: inspectPort } = await freePorts();
  const board = await boardInspectedOn(directory, inspectPort);
  await using running = { board, [Symbol.asyncDispose]: board.stop };
  await assertBurst({ board: running.board, directory, inspectPort });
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
  const { board, directory, inspectPort } = run;
  const folder = await burst(run, standInSsh(directory));
  assertProfiled(folder);
  assertRead(folder);
  const inspector = await timedRead(inspectPort, "/json/list");
  const queue = await timedRead(board.port, "/api/queue");
  assert.deepEqual([inspector.status, queue.status], [0, 200]);
}

/** An `ssh` in `directory` that runs the command here. The board thread is held as the direct read of `/api/host` starts, so that read is late. */
function standInSsh(directory: string): string {
  const ssh = join(directory, "ssh");
  const held = join(directory, "board-thread.start");
  writeFileSync(ssh, `#!/bin/sh\nshift 5\nexport ATOMAUT_HOST='${join(directory, "host.json")}'\ncase "$1" in *read-host*) touch '${held}';; esac\nexec sh -c "$1"\n`);
  chmodSync(ssh, 0o755);
  return ssh;
}

/** One profiled burst and one quiet one of the `directory`'s board over `ssh`, its inspector on `inspectPort`; answers the results' folder. */
async function burst({ directory, inspectPort }: BurstRun, ssh: string): Promise<string> {
  const options = ["--host=here", `--ssh=${ssh}`, `--node=${process.execPath}`, `--tool=${join(CHECKOUT, "src/bin.ts")}`, `--checkout=${CHECKOUT}`, `--out=${join(directory, "out")}`,
    `--pid=${launcherIn(directory)}`, `--inspect-port=${inspectPort}`, "--keys=HEY-1", "--tickets=2", "--bursts=1", "--quiet=1", "--every=8"];
  const { stdout } = await promisify(execFile)(process.execPath, [join(CHECKOUT, "scripts/check-in-burst/burst.ts"), ...options]);
  const folder = /^2 bursts, inspector closed\nresults: (.+)$/m.exec(stdout)?.[1];
  assert.ok(folder, stdout);
  return folder;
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

/** The run of `folder` timed each call's requests, and names the hold. */
function assertRead(folder: string): void {
  const bursts = readRun(folder);
  const [first] = bursts;
  assert.deepEqual(first.calls.map(({ id }) => id), SEEN);
  assert.deepEqual(first.calls.filter(({ span }) => span === null), []);
  assert.match(report(bursts), /^The board thread was held: .*loop-load-hold.*, during a late call\./);
}
