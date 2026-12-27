/** HEY-477: the board writes a scope's CPU limit only when it differs from the quota the scope has, and a refused write stops nothing */
import assert from "node:assert/strict";
import { test } from "node:test";
import { hostSample, scopeSample } from "../host-pressure/samples.test.support.ts";
import type { Lease } from "../jobserver/index.types.ts";
import { CpuLimits } from "./apply.ts";
import type { Refusing } from "./apply.test.types.ts";
import type { LimitsLook } from "./limits.types.ts";

const UNIT = "agent-org-run-HEY_1";
const OWN = `${UNIT}-100.scope`;
const COMMAND = `${UNIT}-cmd-1.scope`;

/** A look at a full host: a command of 16 jobs, its scope held to `commandQuota`, beside its run's own scope held to `ownQuota`. */
function look(ownQuota?: number, commandQuota?: number): LimitsLook {
  const scope = (name: string, quota: number | undefined) => scopeSample({ unit: UNIT, scope: name, bytes: 1, ...(quota === undefined ? {} : { quota }) });
  const lease: Lease = { id: "a", unit: UNIT, name: "work", jobs: 16, memoryBytes: 1, pid: 1, at: 0, baselineBytes: 0, scope: COMMAND };
  return { leases: [lease], waiting: 0, sample: hostSample({ scopes: [scope(OWN, ownQuota), scope(COMMAND, commandQuota)] }) };
}

/** Limits whose writes are kept, each refused while `isRefusing` says so. */
function made(isRefusing: Refusing = () => false) {
  const written: (string | undefined)[][] = [];
  const logged: string[] = [];
  const limits = new CpuLimits({
    log: (line) => void logged.push(line),
    busctl: async (commandArguments) => {
      written.push([commandArguments[5], commandArguments[7], commandArguments.at(-3), commandArguments.at(-1)]);
      if (isRefusing()) throw new Error("Access denied\nmore");
    },
  });
  return { limits, written, logged };
}

test("HEY-477: a scope is written its quota in microseconds a second, and one with no limit systemd's infinity", async () => {
  const { limits, written } = made();
  await limits.apply(look(undefined, 4));
  assert.deepEqual(written, [["SetUnitProperties", OWN, "CPUQuotaPerSecUSec", "1000000"], ["SetUnitProperties", COMMAND, "CPUQuotaPerSecUSec", "18446744073709551615"]]);
});

test("HEY-477: a scope that already has its limit is not written", async () => {
  const { limits, written } = made();
  await limits.apply(look(1));
  assert.deepEqual(written, []);
});

test("HEY-477: a refused write is said once while it lasts, and again after it has stopped", async () => {
  let isRefused = true;
  const { limits, written, logged } = made(() => isRefused);
  await limits.apply(look());
  await limits.apply(look());
  assert.deepEqual([written.length, logged], [2, [`cpu limits: a scope cannot be held to its cores: ${OWN}: Access denied`]]);
  isRefused = false;
  await limits.apply(look());
  isRefused = true;
  await limits.apply(look());
  assert.equal(logged.length, 2);
});
