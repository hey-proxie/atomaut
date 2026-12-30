/**
 * HEY-616, ON THE HOST: a lease with no named cores, over a scope with one busy process, is booked less after 60 seconds; a second ask gets the cores it lent, and it may use them again once the second ends, and is booked them again when it gets busy. Both leases are ended by the test.
 * Run with ATOMAUT_HOST_TESTS=1 on a Linux host with a user systemd bus and at least 8 CPUs. It takes about 2 minutes.
 *
 * THE SCOPE, ITS USE AND ITS cpu.max ARE REAL, in a slice of the test's own.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";

import type { Lease } from "../index.types.ts";
import { directoryOf, looksUntil, quotaCoresOf, rigOf, whyNotOnHost } from "../lease.host.test.support.ts";
import type { Rig } from "../lease.host.types.ts";
import type { IdleScope } from "./loans.host.e2e.types.ts";

const RUN_UNIT = "agent-org-run-HOSTTEST_616";
const NAME = "idle-command";
const SECONDS = 180;
const MANY = 16;
const LENT_WITHIN_MS = 90_000;

const TEST = { skip: whyNotOnHost(), timeout: 290_000 };

test("HEY-616: an idle lease is booked lower after 60 s, a second ask gets the cores, and the first gets them back once the second ends", TEST, async (context) => {
  const rig = await rigOf(context, { slice: "agent-org-hosttest616", unit: RUN_UNIT });
  const unit = `${RUN_UNIT}-cmd-${Date.now()}1.scope`;
  const answer = await rig.client.acquire({ pid: process.pid, name: NAME, scope: unit }, () => {});
  assert.ok(answer.ok);
  const { id, jobs: had } = answer.lease;
  const busier = join(rig.stateDirectory, "busier");
  const directory = await directoryOf(oneThenMany(context, { slice: rig.slice, unit, busier }), rig.slice);
  const since = Date.now();
  await looksUntil(rig, () => booked(rig).jobs < had, LENT_WITHIN_MS);
  const lender = booked(rig);
  const lentAfter = Math.round((Date.now() - since) / 1000);
  assert.ok(lentAfter >= 55, `lent after ${lentAfter} s`);
  const second = await rig.client.acquire({ pid: process.pid, name: "second" }, () => {});
  assert.ok(second.ok);
  assert.ok(second.lease.jobs >= (lender.lent ?? 0), `the second got ${second.lease.jobs} of the ${lender.lent} lent`);
  await looksUntil(rig, () => quotaCoresOf(directory) < had);
  const held = quotaCoresOf(directory);
  context.diagnostic(`had ${had} of ${cpus().length}; after ${lentAfter} s booked ${lender.jobs}, lent ${lender.lent}; the second got ${second.lease.jobs}; cpu.max then allows ${held} cores`);
  const freed = await rig.client.release(second.lease.id);
  assert.ok(freed.ok);
  await looksUntil(rig, () => quotaCoresOf(directory) >= had);
  context.diagnostic(`with the second ended cpu.max allows ${quotaCoresOf(directory)} cores, booked ${booked(rig).jobs}, lent ${booked(rig).lent}`);
  writeFileSync(busier, "");
  await looksUntil(rig, () => booked(rig).lent === undefined);
  context.diagnostic(`busy again: booked ${booked(rig).jobs}`);
  assert.equal(booked(rig).jobs, had);
  const released = await rig.client.release(id);
  assert.ok(released.ok);
  assert.deepEqual(rig.jobserver.hostView().ledger, []);
});

/** The lease of `NAME` in the `jobserver`'s ledger. */
function booked({ jobserver }: Rig): Lease {
  const lease = jobserver.hostView().ledger.find((each) => each.name === NAME);
  assert.ok(lease);
  return lease;
}

/** In the scope `unit` of `slice`, one busy process, and {@link MANY} more once the file `busier` is there; killed with the test of `context`. */
function oneThenMany(context: TestContext, { slice, unit, busier }: IdleScope): ReturnType<typeof spawn> {
  const spin = `timeout ${SECONDS} sh -c 'while :; do :; done' &`;
  const script = `${spin} for second in $(seq ${SECONDS}); do [ -e "$0" ] && break; sleep 1; done; for i in $(seq ${MANY}); do ${spin} done; wait`;
  const child = spawn("systemd-run", ["--user", "--scope", "--quiet", `--slice=${slice}`, `--unit=${unit}`, "--", "sh", "-c", script, busier], { stdio: "ignore" });
  context.after(() => void child.kill());
  return child;
}
