/**
 * HEY-501, ON THE HOST: two copies of a break check under a lease of 2, each starting 16 busy loops, use at most 2 cores together. Run with ATOMAUT_HOST_TESTS=1 on a Linux host with a user systemd bus and at least 4 CPUs.
 *
 * THE SCOPES ARE NO RUN'S: their names are the test's own, so the board counts nothing of them. Each loop ends by itself.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { cpus } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { present } from "../../lib/present.ts";
import { withSessionBus } from "../../lib/processes/session-bus.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { liveDependencies } from "../../ticket-mode/jobserver/live-dependencies.ts";
import { copyShare } from "../host-share/share.ts";
import { limitedRun } from "../one-run/limited-run.ts";

const COPIES = 2;
const HELD = "2";
const SECONDS = 7;
const MIN_CPUS = 4;
Object.assign(process.env, withSessionBus(process.env));

const TEST = { skip: whyNot(), timeout: 60_000 };

/** Why this test cannot run here, or false. */
function whyNot(): string | false {
  if (process.env.ATOMAUT_HOST_TESTS !== "1") return "it makes real systemd scopes and busy processes: set ATOMAUT_HOST_TESTS=1 to run it";
  if (cpus().length < MIN_CPUS) return `it needs at least ${MIN_CPUS} CPUs, and this machine has ${cpus().length}`;
  return hasUserBus() ? false : "this machine has no user bus that busctl reaches";
}

function hasUserBus(): boolean {
  try {
    execFileSync("busctl", ["--user", "status"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

test("HEY-501: two copies under a lease of 2, each with 16 busy loops, use at most 2 cores together", TEST, async (context) => {
  const used = await coresOfCopies(context, copyShare({ ATOMAUT_BUDGET_JOBS: HELD }, COPIES).quotaPercent);
  assert.ok(used <= 2.2, `the copies used ${used} cores`);
});

test("HEY-501: the control, the same two copies with no quota, take more than 2.5 cores", TEST, async (context) => {
  const used = await coresOfCopies(context);
  assert.ok(used > 2.5, `the copies used ${used} cores`);
});

/** The cores that the copies, each in a scope with a quota of `quotaPercent` when given, use together, said on `context`. */
async function coresOfCopies(context: TestContext, quotaPercent?: number): Promise<number> {
  const directory = temporaryDirectory("hosttest501-");
  const stop = new AbortController();
  const script = `cat /proc/self/cgroup > "$0"; for i in $(seq 16); do timeout ${SECONDS} sh -c 'while :; do :; done' & done; wait`;
  const said = Array.from({ length: COPIES }, (_, copy) => join(directory, `cgroup-${copy}`));
  const runs = said.map((file, copy) => limitedRun({
    command: ["sh", "-c", script, file], cwd: directory, environment: process.env, scope: `hosttest501-${process.pid}-${Date.now()}-${copy}.scope`, control: { systemctl: liveDependencies().systemctl },
    signal: stop.signal, memoryBytes: 512 * 1024 * 1024, timeLimitMs: 30_000, ...(quotaPercent !== undefined && { quotaPercent }),
  }));
  await sleep(1500);
  const used = await coresOver(said.map(directoryOf), 4000);
  await Promise.all(runs);
  context.diagnostic(`the ${COPIES} copies used ${used.toFixed(2)} cores together`);
  return used;
}

/** The cgroup directory that the file `said` names, as `/proc/self/cgroup` wrote it. */
const directoryOf = (said: string): string => {
  const written = readFileSync(said, "utf8");
  return join("/sys/fs/cgroup", present(/^0::(.*)$/m.exec(written), "the cgroup path the said file names")[1]);
};

/** The cores the scopes at `directories` use together over the next `ms`. */
async function coresOver(directories: readonly string[], ms: number): Promise<number> {
  const before = usedMicros(directories);
  const at = performance.now();
  await sleep(ms);
  return (usedMicros(directories) - before) / ((performance.now() - at) * 1000);
}

/** The CPU time the scopes at `directories` have used together, in microseconds. */
const usedMicros = (directories: readonly string[]): number => directories.reduce((sum, directory) => sum + usedBy(directory), 0);

/** The CPU time the scope at `directory` has used, in microseconds. */
function usedBy(directory: string): number {
  const text = readFileSync(join(directory, "cpu.stat"), "utf8");
  return Number(present(/^usage_usec (\d+)$/m.exec(text), "the usage_usec count in cpu.stat")[1]);
}
