/**
 * HEY-634, ON THE HOST: a lease that named a `--min-jobs` is counted at it as soon as it is given, and a command that moves itself to a scope of its own with `systemd-run --scope` still has a use figure, and lends.
 * Run with ATOMAUT_HOST_TESTS=1 on a Linux host with a user systemd bus and at least 8 CPUs. It takes about 80 seconds, and ends its own leases.
 *
 * THE SCOPES AND THEIR USE ARE REAL, in a slice of the test's own.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { test, type TestContext } from "node:test";

import { budgetSamples } from "../../board-figures/budget-figures.ts";
import type { Lease } from "../index.types.ts";
import { directoryOf, looksUntil, rigOf, whyNotOnHost } from "../lease.host.test.support.ts";
import type { Rig } from "../lease.host.types.ts";
import type { MovedScope } from "./stated-least.host.e2e.types.ts";

const RUN_UNIT = "agent-org-run-HOSTTEST_634";
const NAME = "stated-least";
const SECONDS = 150;
const LENT_WITHIN_MS = 120_000;

const TEST = { skip: whyNotOnHost(), timeout: 240_000 };

test("HEY-634: an idle lease with --min-jobs is counted at its least at once", TEST, async (context) => {
  const rig = await rigOf(context, { slice: "agent-org-hosttest634a", unit: RUN_UNIT });
  const unit = `${RUN_UNIT}-cmd-${Date.now()}1.scope`;
  const answer = await rig.client.acquire({ pid: process.pid, name: NAME, scope: unit, jobs: 6, minJobs: 2 }, () => {});
  assert.ok(answer.ok);
  assert.equal(answer.lease.jobs, 6);
  const counted = figureOf(rig, "atomaut_cores_leased");
  context.diagnostic(`told ${answer.lease.jobs}; counted ${counted}, lent ${leaseOf(rig).lent}`);
  assert.equal(counted, 2);
  assert.equal(leaseOf(rig).lent, 4);
  await released(rig, answer.lease.id);
});

test("HEY-634: a command that systemd-run --scope moved gets a use figure and lends", TEST, async (context) => {
  const rig = await rigOf(context, { slice: "agent-org-hosttest634b", unit: RUN_UNIT });
  const unit = `${RUN_UNIT}-cmd-${Date.now()}1.scope`;
  const answer = await rig.client.acquire({ pid: process.pid, name: NAME, scope: unit }, () => {});
  assert.ok(answer.ok);
  const { id, jobs: had } = answer.lease;
  const own = await directoryOf(movedCommand(context, { slice: rig.slice, unit, moved: `hosttest634-moved-${Date.now()}.scope` }), rig.slice);
  const since = Date.now();
  await looksUntil(rig, () => leaseOf(rig).lent !== undefined, LENT_WITHIN_MS);
  const used = figureOf(rig, "atomaut_cores_lease_used");
  context.diagnostic(`had ${had}; after ${Math.round((Date.now() - since) / 1000)} s booked ${leaseOf(rig).jobs}, lent ${leaseOf(rig).lent}, used ${used}; the lease's own scope is ${existsSync(own) ? "there" : "gone"}`);
  assert.equal(existsSync(own), false, "the command left the lease's own scope, which is what hid its use");
  assert.ok(used !== undefined && used > 0.5 && used < 1.5, `one busy process, read as ${used}`);
  assert.ok(leaseOf(rig).jobs < had);
  await released(rig, id);
});

/** The lease of `NAME` in the ledger of the `jobserver`. */
function leaseOf({ jobserver }: Rig): Lease {
  const lease = jobserver.hostView().ledger.find((each) => each.name === NAME);
  assert.ok(lease);
  return lease;
}

/** The value of `figure` for the one lease, as the board of the `jobserver` would send it now. */
function figureOf({ jobserver }: Rig, figure: string): number | undefined {
  const samples = budgetSamples((name, value, labels = {}) => ({ labels: { __name__: name, ...labels }, value }), { host: jobserver.hostView(), waits: [], earlier: new Map(), teams: new Set() });
  return samples.find((sample) => sample.labels.__name__ === figure && sample.labels.name === NAME)?.value;
}

/** End the lease `id` through the `client`, and see that the `jobserver` has none left. */
async function released({ client, jobserver }: Rig, id: string): Promise<void> {
  const answer = await client.release(id);
  assert.ok(answer.ok);
  assert.deepEqual(jobserver.hostView().ledger, []);
}

/** A command started in the scope `unit` of `slice`, which moves itself to the scope `moved` and keeps one process busy there; killed with the test of `context`. */
function movedCommand(context: TestContext, { slice, unit, moved }: MovedScope): ReturnType<typeof spawn> {
  const scope = (name: string): string[] => ["--user", "--scope", "--quiet", "--collect", `--slice=${slice}`, `--unit=${name}`, "--"];
  const busy = `sleep 3; exec systemd-run ${scope(moved).join(" ")} timeout ${SECONDS} sh -c 'while :; do :; done'`;
  const child = spawn("systemd-run", [...scope(unit), "sh", "-c", busy], { stdio: "ignore" });
  context.after(() => void child.kill());
  return child;
}
