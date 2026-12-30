/**
 * HEY-451, ON THE HOST: a run of 50 busy loops held to 2 CPUs takes the load past the cores, and does not stop a start. Run with ATOMAUT_HOST_TESTS=1 on a Linux host with a user systemd bus and `taskset`.
 *
 * THE LOOPS TOUCH NO REAL RUN: their scope is in a slice of the test's own, outside the runs' slice, and the jobserver under test reads that slice alone. They end by themselves after four minutes. A board on the host
 * that predates this rule may hold its starts meanwhile.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { present } from "../../lib/present.ts";
import { withSessionBus } from "../../lib/processes/session-bus.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { RUNS_CGROUP_ENV } from "../host-memory/reading.ts";
import { Jobserver } from "../jobserver/service.ts";
import { enqueue } from "../queue/queue-entries-and-outcomes.ts";
import { choice, ticket } from "../queue/queue-fixture.ts";
import { resumeQueue } from "../queue/queue-transitions.ts";
import { emptyQueue } from "../queue-store/queue.ts";
import { nextStarts } from "../queue-store/queue/starts.ts";
import type { Loops } from "./confined-load.host.types.ts";
import { FULL_SHARE, percentOf } from "./host-readings/processor-use.ts";
import { liveSampleSeams, SAMPLE_MS } from "./sample.ts";
import type { HostSample } from "./sample.types.ts";
import { CPU_SOME_MARK, cpuStall, heldLoad } from "./state.ts";

const LOOPS = 50;
const LOOP_SECONDS = 240;
const LOAD_WAIT_MS = 3 * 60_000;
/** The share in use the host must be under before the loops start, so their 2 CPUs do not fill it. */
const QUIET_SHARE = 0.6;

Object.assign(process.env, withSessionBus(process.env));

/** Why this test cannot run here, or false. */
function whyNot(): string | false {
  if (process.env.ATOMAUT_HOST_TESTS !== "1") return "it makes a real systemd scope and busy loops: set ATOMAUT_HOST_TESTS=1 to run it";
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

/** The loops in a scope of a slice named with `stamp`, pinned to CPUs 0 and 1. */
function startLoops(stamp: number): Loops {
  const slice = `agent-org-hosttest-${stamp}.slice`;
  const script = `for i in $(seq ${LOOPS}); do timeout ${LOOP_SECONDS} sh -c 'while :; do :; done' & done; wait`;
  const child = spawn("systemd-run", ["--user", "--scope", "--quiet", `--slice=${slice}`, `--unit=agent-org-run-HOSTTEST_1-${stamp}.scope`, "--", "taskset", "-c", "0,1", "sh", "-c", script], { stdio: "ignore" });
  return { child, slice };
}

/** Stops `slice` and the parent systemd made from its name and leaves up. */
function stopWithParent(slice: string): void {
  execFileSync("systemctl", ["--user", "stop", slice, "agent-org-hosttest.slice"]);
}

/** The cgroup directory of the slice that holds the process `pid`, once it is in `slice`, or null. */
function sliceDirectoryOf(pid: number, slice: string): string | null {
  const group = /^0::(.*)$/m.exec(readFileSync(`/proc/${pid}/cgroup`, "utf8"))?.[1] ?? "";
  const end = group.indexOf(`/${slice}/`);
  return end === -1 ? null : join("/sys/fs/cgroup", group.slice(0, end), slice);
}

/** A jobserver over the live host, reading the slice at `directory` alone. */
function jobserverOver(directory: string): Jobserver {
  return new Jobserver({ stateDir: temporaryDirectory("confined-"), log: () => {}, keys: () => ({ queue: emptyQueue(1), clones: [], plans: false }), seams: liveSampleSeams({ [RUNS_CGROUP_ENV]: directory }) });
}

/** The sample of `jobserver` after one more look, a look's time on. */
async function lookAgain(jobserver: Jobserver): Promise<HostSample> {
  await sleep(SAMPLE_MS);
  await jobserver.tick();
  const { sample } = jobserver.hostView();
  assert.ok(!("unavailable" in sample), "unavailable" in sample ? sample.unavailable : "");
  return sample;
}

test("HEY-451: 50 loops held to 2 CPUs take the load past the cores and do not stop a start", { skip: whyNot(), timeout: LOAD_WAIT_MS + 60_000 }, async (context) => {
  const before = jobserverOver(temporaryDirectory("confined-slice-"));
  await before.tick();
  const quiet = await lookAgain(before);
  if (quiet.inUse === undefined || quiet.inUse >= QUIET_SHARE) return context.skip(`the host has ${percentOf(quiet.inUse ?? 1)}% of its processors in use: run it again when it is calmer`);
  const { child, slice } = startLoops(Date.now());
  context.after(() => {
    child.kill("SIGKILL");
    stopWithParent(slice);
  });
  let directory: string | null = null;
  for (const deadline = Date.now() + 10_000; directory === null; await sleep(250)) {
    assert.ok(Date.now() < deadline, "the loops are not in their slice");
    directory = sliceDirectoryOf(present(child.pid, "the process id of the loop child"), slice);
  }
  const jobserver = jobserverOver(directory);
  await jobserver.tick();
  let sample = await lookAgain(jobserver);
  for (const deadline = Date.now() + LOAD_WAIT_MS; sample.load <= sample.cores; sample = await lookAgain(jobserver)) assert.ok(Date.now() < deadline, `the load stayed at ${sample.load}`);
  for (let looks = 0; looks < 3; looks += 1) sample = await lookAgain(jobserver);

  const { state } = jobserver.hostView();
  const scope = sample.scopes[0];
  context.diagnostic(`load ${sample.load.toFixed(1)} of ${sample.cores} cores, ${percentOf(present(sample.inUse, "the share in use in the sample"))}% in use, host cpu some ${sample.psi.cpu.some.avg10}%, judged ${cpuStall(sample)}%, the loops' ${scope.cpuSome}%, runnable ${scope.runnable} of ${sample.runnable}, state ${present(state, "the host state the jobserver reports").state} (${present(state, "the host state the jobserver reports").why})`);
  assert.ok(present(sample.inUse, "the share in use in the sample") < FULL_SHARE, "the host filled up beside the loops: run it again when it is calmer");
  assert.equal(scope.isHeld, true);
  assert.ok(cpuStall(sample) < CPU_SOME_MARK, present(state, "the host state the jobserver reports").why);
  const queue = resumeQueue(enqueue(emptyQueue(1), [ticket("A")], { choice, now: 1 }));
  assert.deepEqual(nextStarts(queue, heldLoad({ load: sample.load, cores: sample.cores }, state, sample.inUse)).map((entry) => entry.ticket.key), ["A"]);
});
