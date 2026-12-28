/** HEY-477: the board writes a scope's CPU limit only when it differs from the quota the scope has, and a refused write stops nothing */
import assert from "node:assert/strict";
import { test } from "node:test";
import { hostSample, scopeSample } from "../host-pressure/samples.test.support.ts";
import type { Lease } from "../jobserver/index.types.ts";
import { cpuQuotaArguments } from "../run-scope/scope.ts";
import { CpuLimits } from "./apply.ts";
import type { Failing, Loaded, Refusing } from "./apply.test.types.ts";
import type { LimitsLook } from "./limits.types.ts";

const UNIT = "agent-org-run-HEY_1";
const OWN = `${UNIT}-100.scope`;
const COMMAND = `${UNIT}-cmd-1.scope`;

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
    isLoaded: async () => true,
  });
  return { limits, written, logged };
}

/** How many lines are `logged` once `limits` have been applied again. */
async function saidAfter(limits: CpuLimits, logged: readonly string[]): Promise<number> {
  await limits.apply(look());
  return logged.length;
}

/** A look at a full host: a command of 16 jobs, its scope held to `commandQuota`, beside its run's own scope held to `ownQuota`. */
function look(ownQuota?: number, commandQuota?: number): LimitsLook {
  const scope = (name: string, quota: number | undefined) => scopeSample({ unit: UNIT, scope: name, bytes: 1, ...(quota === undefined ? {} : { quota }) });
  const lease: Lease = { id: "a", unit: UNIT, name: "work", jobs: 16, memoryBytes: 1, pid: 1, at: 0, baselineBytes: 0, scope: COMMAND };
  return { leases: [lease], waiting: 0, now: 60_000, sample: hostSample({ scopes: [scope(OWN, ownQuota), scope(COMMAND, commandQuota)] }) };
}

test("HEY-477: a scope is written its quota in microseconds a second, and one with no limit systemd's infinity", async () => {
  const { limits, written } = made();
  await limits.apply(look(undefined, 4));
  assert.deepEqual(written, [["SetUnitProperties", OWN, "CPUQuotaPerSecUSec", "1000000"], ["SetUnitProperties", COMMAND, "CPUQuotaPerSecUSec", "18446744073709551615"]]);
});

test("HEY-477: the call sets the quota alone, until the next boot", () => {
  assert.deepEqual(cpuQuotaArguments(OWN, 2).slice(5), ["SetUnitProperties", "sba(sv)", OWN, "true", "1", "CPUQuotaPerSecUSec", "t", "2000000"]);
});

test("HEY-477: a scope that already has its limit is not written", async () => {
  const { limits, written } = made();
  await limits.apply(look(1));
  assert.deepEqual(written, []);
});

test("HEY-477: a refused write is said once while it lasts, and again after it has stopped", async () => {
  let isRefused = true;
  const { limits, logged } = made(() => isRefused);
  const said: number[] = [];
  for (const isNowRefused of [false, true, true, false, true]) {
    isRefused = isNowRefused;
    said.push(await saidAfter(limits, logged));
  }
  assert.deepEqual([said, logged[0]], [[0, 1, 1, 1, 2], `cpu limits: a scope cannot be held to its cores: ${OWN}: Access denied`]);
});

test("HEY-477: a refusal of the very first write is said", async () => {
  const { limits, logged } = made(() => true);
  assert.equal(await saidAfter(limits, logged), 1);
});

/** Limits whose write to each scope of `failing` fails with its text, the manager answering for each as `loaded` says: a scope it does not name cannot be asked about. */
function failingFor(failing: Failing, loaded: Loaded) {
  const logged: string[] = [];
  const limits = new CpuLimits({
    log: (line) => void logged.push(line),
    busctl: async (commandArguments) => {
      const why = failing[commandArguments[7]!];
      if (why !== undefined) throw new Error(why);
    },
    isLoaded: async (scope) => {
      const answer = loaded[scope];
      if (answer === undefined) throw new Error("Failed to connect to bus");
      return answer;
    },
  });
  return { limits, logged };
}

const REFUSED = `cpu limits: a scope cannot be held to its cores: ${COMMAND}: Access denied`;
const NOT_FOUND = `Call failed: Unit ${OWN} not found.`;

test("HEY-484: one scope gone and one refused in the same look gives one line, about the refused one", async () => {
  const { limits, logged } = failingFor({ [OWN]: NOT_FOUND, [COMMAND]: "Access denied" }, { [OWN]: false, [COMMAND]: true });
  await limits.apply(look(undefined, 4));
  assert.deepEqual(logged, [REFUSED]);
});

test("HEY-484: one scope gone alone gives no line, and a refusal at the next look is said", async () => {
  const failing: Failing = { [OWN]: NOT_FOUND };
  const { limits, logged } = failingFor(failing, { [OWN]: false, [COMMAND]: true });
  await limits.apply(look());
  assert.deepEqual(logged, []);
  Reflect.deleteProperty(failing, OWN);
  failing[COMMAND] = "Access denied";
  await limits.apply(look(1, 4));
  assert.deepEqual(logged, [REFUSED]);
});

test("HEY-484: a look with only a gone scope leaves a refusal that was said as said", async () => {
  const failing: Failing = { [COMMAND]: "Access denied" };
  const { limits, logged } = failingFor(failing, { [OWN]: false, [COMMAND]: true });
  await limits.apply(look(1, 4));
  failing[OWN] = NOT_FOUND;
  await limits.apply(look(undefined));
  await limits.apply(look(1, 4));
  assert.deepEqual(logged, [REFUSED]);
});

test("HEY-484: a write that was made beside one to a gone scope ends the refusal that was said", async () => {
  const failing: Failing = { [COMMAND]: "Access denied" };
  const { limits, logged } = failingFor(failing, { [OWN]: false, [COMMAND]: true });
  await limits.apply(look(1, 4));
  Reflect.deleteProperty(failing, COMMAND);
  failing[OWN] = NOT_FOUND;
  await limits.apply(look(undefined, 4));
  failing[COMMAND] = "Access denied";
  await limits.apply(look(1, 4));
  assert.deepEqual(logged, [REFUSED, REFUSED]);
});

test("HEY-484: a look with nothing to write ends the refusal that was said", async () => {
  const { limits, logged } = failingFor({ [COMMAND]: "Access denied" }, { [COMMAND]: true });
  await limits.apply(look(1, 4));
  await limits.apply(look(1));
  await limits.apply(look(1, 4));
  assert.deepEqual(logged, [REFUSED, REFUSED]);
});

test("HEY-484: a failed write is said with its own error when the scope cannot be asked about", async () => {
  const { limits, logged } = failingFor({ [COMMAND]: "Access denied" }, {});
  await limits.apply(look(1, 4));
  assert.deepEqual(logged, [REFUSED]);
});

test("HEY-484: a failed write whose error holds \"not found\" is said while the scope is loaded", async () => {
  const { limits, logged } = failingFor({ [OWN]: NOT_FOUND }, { [OWN]: true });
  await limits.apply(look());
  assert.deepEqual(logged, [`cpu limits: a scope cannot be held to its cores: ${OWN}: ${NOT_FOUND}`]);
});
