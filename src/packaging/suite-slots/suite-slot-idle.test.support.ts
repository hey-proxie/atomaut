/**
 * The runs of `suite-slot-idle.e2e.test.ts`, shared with the proof that none is left (`suite-slot-idle-leftovers.e2e.test.ts`). NO PROCESS OF A RUN OUTLIVES ITS TEST (HEY-596): each run leads a process group of its
 * own and is registered when it is spawned, so the cleanup ends the group; and each process ends by itself after its life, for a test worker that is killed and runs no cleanup.
 */
import { spawn } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { environment, pidIn, until } from "../slot-ceiling/slot-ceiling.test.support.ts";
import type { IdleRunOptions, StopOptions } from "./suite-slot-idle.test.support.types.ts";

const HOLD = fileURLToPath(new URL("../../suite-slots/suite-slot-hold-program.ts", import.meta.url));
const RECORD = fileURLToPath(new URL("../../suite-slots/suite-slot-record.ts", import.meta.url));
export const SHORT_IDLE_MS = 3000;
/** About three times the longest case. */
const LIFE_SECONDS = 60;

/** A run that takes a slot and then does what its mode says, leaving the pid of the child it started in the file it was given. */
const RUN = String.raw`
import { spawn } from "node:child_process";
import { writeFileSync, renameSync } from "node:fs";
import { holdSuiteSlot } from ${JSON.stringify(pathToFileURL(HOLD).href)};
import { startTimeOf } from ${JSON.stringify(pathToFileURL(RECORD).href)};
const [childFile, mode, life] = process.argv.slice(2);
await holdSuiteSlot({ label: mode, pollMs: 20, idleMs: ${SHORT_IDLE_MS}, graceMs: 500 });
const deadline = Date.now() + Number(life) * 1000;
const busy = "end=$(($(date +%s)+" + life + ")); while [ $(date +%s) -lt $end ]; do i=0; while [ $i -lt 100000 ]; do i=$((i+1)); done; done";
const computing = mode === "child-computes";
const child = spawn("sh", ["-c", computing ? busy : "exec sleep " + life], { stdio: "ignore" });
if (mode === "waits" || mode === "stale-record") {
  const at = mode === "waits" ? startTimeOf(child.pid) : "1";
  writeFileSync(process.env.ATOMAUT_SUITE_SLOT_DIR + "/on-lease-" + child.pid, at + "\n");
}
writeFileSync(childFile + ".tmp", String(child.pid));
renameSync(childFile + ".tmp", childFile);
if (mode === "computes") {
  while (Date.now() < deadline) {}
}
setTimeout(() => process.exit(0), deadline - Date.now());
`;

/**
 * Start a run that does what `mode` says, and answer it once its child has started. It runs in `directory`, is added to `started` as soon as it is spawned, lives at most `lifeSeconds`, and has
 * `environment_` over the usual environment of a run.
 */
export async function idleRun(mode: string, { directory, started, lifeSeconds = LIFE_SECONDS, env: environment_ = {} }: IdleRunOptions) {
  const script = join(directory, "run.mjs");
  writeFileSync(script, RUN);
  const childFile = join(directory, "child");
  const run = spawn(process.execPath, [script, childFile, mode, String(lifeSeconds)], { env: { ...environment(directory), ...environment_ }, stdio: ["ignore", "ignore", "pipe"], detached: true });
  started.push(run);
  let said = "";
  run.stderr?.on("data", (chunk) => { said += String(chunk); });
  await until("the run's child to start", () => existsSync(childFile));
  return { directory, run, child: pidIn(childFile), said: () => said };
}

/**
 * Stop `pids` in order for `ms`, then resume them in the opposite order, with the helper added to `started`. A stopped process cannot end itself, so a helper of its own, started first and registered like a run, does the resuming even when this
 * process is killed in between. Resolves once the helper has ended.
 */
export function stoppedFor({ pids, ms, started }: StopOptions): Promise<void> {
  const resume = pids.toReversed().map((pid) => `kill -CONT ${pid}`).join("; ");
  const helper = spawn("sh", ["-c", `sleep ${ms / 1000}; ${resume}`], { stdio: "ignore", detached: true });
  started.push(helper);
  for (const pid of pids) process.kill(pid, "SIGSTOP");
  return new Promise((done) => { helper.once("close", () => done()); });
}
