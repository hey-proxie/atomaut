/**
 * HEY-528, ON THE HOST: a wide lease of 6 workers that started on 1 core holds more once cores are free, and its scope uses them; an ask of a round that started on those cores takes them back. Run with
 * ATOMAUT_HOST_TESTS=1 on a Linux host with a user systemd bus and at least 8 CPUs. It takes about 3 minutes, most of them the 60 s of calm before a lease grows.
 *
 * THE SCOPES, THEIR USE AND THEIR cpu.max ARE REAL, in a slice of the test's own. The host's pressure, load and memory figures are given as calm, since other work on the host decides the real ones.
 */
import assert from "node:assert/strict";
import { cpus } from "node:os";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { admit } from "../host-pressure/admission.ts";
import { busy, directoryOf, looks, looksUntil, quotaCoresOf, rigOf, statOf, whyNotOnHost } from "./lease.host.test.support.ts";
import type { Jobserver } from "./service.ts";

const WORKERS = 6;
const SECONDS = 150;
const CALM_MS = 65_000;
const RUN_UNIT = "agent-org-run-HOSTTEST_528";

const TEST = { skip: whyNotOnHost(), timeout: 240_000 };

test("HEY-528: a wide lease that began at 1 core holds more within 30 s of cores being free, and gives them back when a round's command asks", TEST, async (context) => {
  const rig = await rigOf(context, { slice: "agent-org-hosttest528", unit: RUN_UNIT });
  const { jobserver, client, slice } = rig;
  const other = await client.acquire({ pid: process.pid, name: "other", jobs: cpus().length - 3 }, () => {});
  assert.ok(other.ok);
  const unit = `${RUN_UNIT}-cmd-${Date.now()}1.scope`;
  const wide = await client.acquire({ pid: process.pid, name: "suite", jobs: WORKERS, minJobs: 1, scope: unit, wide: true }, () => {});
  assert.ok(wide.ok);
  assert.equal(wide.lease.jobs, 1);
  const directory = await directoryOf(busy(context, { slice, unit, count: WORKERS, seconds: SECONDS, properties: ["-p", `CPUQuota=${WORKERS * 100}%`] }), slice);
  await looks(rig, CALM_MS);
  const before = quotaCoresOf(directory);
  assert.ok(before < WORKERS, `held to ${before} cores, its lease and the free ones, once its runner has sized its pool`);
  const released = await client.release(other.lease.id);
  assert.ok(released.ok);
  const freed = Date.now();
  await looksUntil(rig, () => held(jobserver) > 1 && quotaCoresOf(directory) > before);
  context.diagnostic(`held ${held(jobserver)} cores ${(Date.now() - freed) / 1000} s after they were free`);
  const used = await coresOver(directory, 4000);
  context.diagnostic(`the scope used ${used.toFixed(2)} cores, throttled periods ${throttledOf(directory)}`);
  assert.ok(used > before, `it used ${used} cores, and was held to ${before} before`);
  const grown = held(jobserver);
  const view = jobserver.hostView();
  const admission = admit({ role: "round", keys: ["run:round:atomaut"] }, { sample: view.sample, state: view.state, ledger: view.ledger, peaks: view.peaks, runs: 0 }, { runs: 0, claims: [] });
  assert.ok("start" in admission, "a round starts on the cores the lease grew by");
  const round = `${RUN_UNIT}-cmd-${Date.now()}2.scope`;
  await directoryOf(busy(context, { slice, unit: round, count: 2, seconds: SECONDS, properties: [] }), slice);
  const free = cpus().length - 2 - grown;
  const quota = quotaCoresOf(directory);
  const asked = client.acquire({ pid: process.pid, name: "round-command", jobs: free + 2, scope: round, wait: true }, () => {});
  await looksUntil(rig, () => jobserver.hostView().ledger.some((lease) => lease.name === "round-command"));
  const answer = await asked;
  assert.ok(answer.ok);
  const left = held(jobserver);
  assert.ok(left < grown && left >= 1, `the wide lease holds ${left} of ${grown}`);
  await looksUntil(rig, () => quotaCoresOf(directory) < quota);
  context.diagnostic(`asked: the lease fell from ${grown} to ${left} cores and cpu.max from ${quota} to ${quotaCoresOf(directory)}`);
});

/** The cores the wide lease of `jobserver` holds. */
const held = (jobserver: Jobserver): number => jobserver.hostView().ledger.find((lease) => lease.name === "suite")?.jobs ?? 0;

const throttledOf = (directory: string): number => statOf(directory, "nr_throttled");

/** The cores the scope at `directory` uses over the next `ms`. */
async function coresOver(directory: string, ms: number): Promise<number> {
  const before = statOf(directory, "usage_usec");
  const at = performance.now();
  await sleep(ms);
  return (statOf(directory, "usage_usec") - before) / ((performance.now() - at) * 1000);
}
