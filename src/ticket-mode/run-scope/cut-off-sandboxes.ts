// @ts-check
/**
 * The board ends a review's sandbox whose outside has gone (HEY-610). Ctrl-C in a reviewer ends the outer side of `codex sandbox` and `bwrap`, and what runs inside lives on, adopted by the user manager: on 2026-12-30 two such
 * acceptance blocks went on without a lease and took the host out of memory. No signal reaches them, so the board looks: the first process of a pid namespace in a review's scope whose parent is outside that scope gets
 * SIGKILL, and the kernel ends everything in its namespace. What `budget run` in it held is given back as its connection closes.
 *
 * A READ THAT FAILS ENDS NOTHING: the next look asks again.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { attemptAsync } from "../../lib/attempt.ts";
import { signalProcess } from "../host-pressure/run-processes.ts";
import type { SliceDirectory } from "../host-pressure/run-processes.types.ts";
import type { Sample } from "../host-pressure/sample.types.ts";
import { innermostPid } from "../jobserver/sandbox-pid.ts";
import type { CutOffSeams, Reading } from "./cut-off-sandboxes.types.ts";

/** What the unit of a review starts with. */
export const REVIEWER_UNIT = "agent-org-run-reviewer_";

/** End the cut-off sandboxes in the review scopes that `sample` shows, over `seams`. It never rejects. */
export async function endCutOffSandboxes(seams: CutOffSeams, sample: Sample): Promise<void> {
  if ("unavailable" in sample) return;
  const reviews = sample.scopes.filter((each) => each.unit.startsWith(REVIEWER_UNIT));
  if (reviews.length === 0) return;
  const directory = await textOf(() => seams.sliceDir());
  if (directory === null) return;
  for (const { scope } of reviews) await endIn(seams, join(directory, scope), scope);
}

/** This machine's reads and kill, for the runs' slice at `sliceDirectory`, saying what was ended to `log`. */
export const liveCutOffSeams = (sliceDirectory: SliceDirectory, log: CutOffSeams["log"]): CutOffSeams => ({ sliceDir: sliceDirectory, read: (path) => readFile(path, "utf8"), kill: (pid) => signalProcess(pid, "SIGKILL"), log });

/** What `read` answers, or null when it fails. */
async function textOf<T>(read: Reading<T>): Promise<T | null> {
  const done = await attemptAsync(read);
  return done.ok ? done.value : null;
}

/** End, over `seams`, the cut-off sandboxes of the `scope` whose cgroup is at `directory`. */
async function endIn(seams: CutOffSeams, directory: string, scope: string): Promise<void> {
  const listed = await textOf(() => seams.read(join(directory, "cgroup.procs")));
  const pids = (listed ?? "").split("\n").filter(Boolean).map(Number);
  for (const pid of pids) {
    if (await isCutOff(seams, pid, scope)) end(seams, pid, scope);
  }
}

/** Whether `seams` show that `pid` is the first process of a pid namespace and its parent is outside `scope`. */
async function isCutOff(seams: CutOffSeams, pid: number, scope: string): Promise<boolean> {
  const status = await textOf(() => seams.read(`/proc/${pid}/status`));
  if (status === null || !isFirstOfNamespace(status)) return false;
  const parent = /^PPid:\s+(\d+)$/m.exec(status)?.[1];
  const cgroup = await textOf(() => seams.read(`/proc/${parent}/cgroup`));
  return cgroup !== null && !cgroup.trim().split("/").includes(scope);
}

/** Whether `status` is that of the process 1 of a namespace below the host's. PURE. */
const isFirstOfNamespace = (status: string): boolean => innermostPid(status) === 1 && /^NSpid:\s+\d+\s+\d/m.test(status);

function end({ kill, log }: CutOffSeams, pid: number, scope: string): void {
  kill(pid);
  log(`jobserver: ended the sandbox of process ${pid} in ${scope}: what started it is gone`);
}
