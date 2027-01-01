/**
 * What the end-to-end tests of the check-in burst (HEY-660) share: a throwaway board, a stand-in `ssh` that runs the command here, and the reading of a run.
 */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmodSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtempDisposable } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { readRun, report } from "../../../scripts/check-in-burst/host/analyse-program.ts";
import { CHECKOUT } from "../../../scripts/loop/loop-load-stand-ins.ts";
import { startThrowawayInstance } from "../../../scripts/loop-load-program/instance.ts";
import { freePorts } from "../../../scripts/loop-load-program/ports.ts";
import { timedRead } from "../../../scripts/loop-load-program/reads.ts";
import { waitFor } from "../../../scripts/loop-load-program/wait.ts";
import type { Asserted, BurstRun, Form } from "./check-in-burst.e2e.types.ts";

const SEEN = ["check-in", "ticket-0", "ticket-1", "host-read"];
/** A unit with no process and no journal, so that no hold of a board this host does run is read. */
const UNIT = "--unit=check-in-burst-test.service";

/** A board started in a directory of its own, burst against it as `asserted` says, and stopped. */
export async function assertBurstOf(asserted: Asserted): Promise<void> {
  await using folder = await mkdtempDisposable(join(tmpdir(), "check-in-burst-"));
  await assertBurstIn(folder.path, asserted);
}

/** A board started in `directory`, burst against it as `asserted` says, and stopped. */
async function assertBurstIn(directory: string, asserted: Asserted): Promise<void> {
  const { port: inspectPort } = await freePorts();
  const board = await boardInspectedOn(directory, inspectPort);
  await using running = { board, [Symbol.asyncDispose]: board.stop };
  await waitFor("the board having started and settled", () => board.hasSettled("started"));
  await asserted({ board: running.board, directory, inspectPort });
}

/** A throwaway board in `directory` that makes no pass by itself, so that a slower run starts no more programs; its inspector opens on `inspectPort` when signalled, in place of Node's own port. */
async function boardInspectedOn(directory: string, inspectPort: number): Promise<BurstRun["board"]> {
  const options = process.env.NODE_OPTIONS ?? "";
  process.env.NODE_OPTIONS = `${options} --inspect-port=${inspectPort}`;
  const board = await startThrowawayInstance(directory, { holdsBoardThread: true, quiet: true, passes: "asked" });
  process.env.NODE_OPTIONS = options;
  return board;
}

/** The bursts of the `directory`'s board with the `asked` options of a form, ending as `ends` says, its inspector on `inspectPort`; answers the results' folder. */
export async function burst({ directory, inspectPort }: BurstRun, { options: asked, ends }: Form): Promise<string> {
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

/** No inspector answers on `port`. The port was let go before the board started, so the board may have taken it: that it refuses is not asked. */
export async function assertUninspectedPort(port: number): Promise<void> {
  const { status } = await timedRead(port, "/json/list");
  assert.notEqual(status, 200, "an inspector answers");
}

/** The run of `folder` timed each call's requests, and its report says what `verdict` does. */
export function assertRead(folder: string, verdict: RegExp): void {
  const bursts = readRun(folder);
  const [first] = bursts;
  assert.deepEqual(first.calls.map(({ id }) => id), SEEN);
  assert.deepEqual(first.calls.filter(({ span }) => span === null), []);
  assert.match(report(bursts), verdict);
}
