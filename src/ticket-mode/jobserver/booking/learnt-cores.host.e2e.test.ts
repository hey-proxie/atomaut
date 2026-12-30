/**
 * HEY-581, ON THE HOST: after three runs of a command that keeps about one core busy, the next start of it books 2 cores and its scope is held to them; the same command then keeps many processes busy, and its lease grows.
 * Run with ATOMAUT_HOST_TESTS=1 on a Linux host with a user systemd bus and at least 8 CPUs. It takes about 3 minutes.
 *
 * THE SCOPES, THEIR USE AND THEIR cpu.max ARE REAL, in a slice of the test's own.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { cpus } from "node:os";
import { test, type TestContext } from "node:test";

import type { Lease } from "../index.types.ts";
import { busy, directoryOf, looks, looksUntil, quotaCoresOf, rigOf, whyNotOnHost } from "../lease.host.test.support.ts";
import type { Rig } from "../lease.host.types.ts";
import type { LearntRun } from "./learnt-cores.host.types.ts";

const RUN_UNIT = "agent-org-run-HOSTTEST_581";
const NAME = "one-core-command";
const RUNS_BEFORE = 3;
const RUN_MS = 14_000;
/** A wide lease's scope keeps the quota it started with for 10 s. */
const AFTER_START_MS = 14_000;
const SECONDS = 150;
const MANY = 8;
const GROWTH_WITHIN_MS = 100_000;

const TEST = { skip: whyNotOnHost(), timeout: 290_000 };

test("HEY-581: a command seen to use one core books 2 at its fourth start, is held to them, and grows when it gets busy", TEST, async (context) => {
  const rig = await rigOf(context, { slice: "agent-org-hosttest581", unit: RUN_UNIT });
  for (let ran = 0; ran < RUNS_BEFORE; ran++) await ranAndEnded(context, rig, 1);
  const fourth = await started(context, rig, 1);
  assert.deepEqual([fourth.lease.jobs, fourth.lease.learnt?.runs], [2, RUNS_BEFORE], JSON.stringify(fourth.lease));
  const other = await rig.client.acquire({ pid: process.pid, name: "other", jobs: cpus().length - 5 }, () => {});
  assert.ok(other.ok);
  await looks(rig, AFTER_START_MS);
  context.diagnostic(`books ${fourth.lease.jobs} of ${fourth.lease.learnt?.had}; cpu.max allows ${quotaCoresOf(fourth.directory)} cores`);
  assert.ok(quotaCoresOf(fourth.directory) < (fourth.lease.learnt?.had ?? 0), "cpu.max follows the cores booked and what is free");
  await ended(rig, fourth);
  const fifth = await started(context, rig, MANY);
  assert.equal(fifth.lease.jobs, 2);
  await looksUntil(rig, () => held(rig) > 2, GROWTH_WITHIN_MS);
  context.diagnostic(`the busy command's lease grew to ${held(rig)} cores, cpu.max ${quotaCoresOf(fifth.directory)}`);
});

/** One run of `count` busy processes on the `rig`, long enough to be counted, then ended; its processes are of the test of `context`. */
async function ranAndEnded(context: TestContext, rig: Rig, count: number): Promise<void> {
  const run = await started(context, rig, count);
  await looks(rig, RUN_MS);
  await ended(rig, run);
}

/** Start `NAME` with `count` busy processes under a lease the `client` takes as `budget run` takes one for a command that named no cores, in a scope of `slice` starting at a core a worker, killed with the test of `context`. */
async function started(context: TestContext, { client, slice }: Rig, count: number): Promise<LearntRun> {
  const unit = `${RUN_UNIT}-cmd-${Date.now()}1.scope`;
  const answer = await client.acquire({ pid: process.pid, name: NAME, scope: unit, learnCores: true, capsApart: true, wait: true }, () => {});
  assert.ok(answer.ok);
  const { lease } = answer;
  const child = busy(context, { slice, unit, count, seconds: SECONDS, properties: ["-p", `CPUQuota=${(lease.elastic?.workers ?? lease.jobs) * 100}%`] });
  return { lease, unit, child, directory: await directoryOf(child, slice) };
}

/** End the run of the scope `unit` at `directory` and its `lease`, and have the `rig` look once the scope is gone, so that its use is kept. */
async function ended(rig: Rig, { lease, unit, directory }: LearntRun): Promise<void> {
  execFileSync("systemctl", ["--user", "stop", unit]);
  await looksUntil(rig, () => !existsSync(directory));
  await rig.jobserver.tick();
  const released = await rig.client.release(lease.id);
  assert.ok(released.ok);
}

/** The cores the `jobserver` has leased to `NAME`. */
const held = ({ jobserver }: Rig): Lease["jobs"] => jobserver.hostView().ledger.find((lease) => lease.name === NAME)?.jobs ?? 0;
