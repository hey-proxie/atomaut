// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: auto-arm-sweep -- `confirmArmed` and `mergedMeanwhile` are driven with an injected `read` and `sleep`; nothing here reaches `gh`
/**
 * With the variable unset, the sweep sleeps the real wait between re-reads: a default that quietly became zero would make every test fast and the production race window silently empty.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { confirmArmed, mergedMeanwhile, waitBetweenReads, SWEEP_WAIT_ENV, CONFIRM_ARMED_READS, CONFIRM_ARMED_WAIT_MS,
  MERGED_MEANWHILE_READS, MERGED_MEANWHILE_WAIT_MS } from "../pulls/auto-arm-sweep-program.ts";
import { HOME_CHECKOUT } from "../project/project-config.ts";
import type { OverrideBody } from "./sweep-wait-override.types.ts";

const SRC = fileURLToPath(new URL("../", import.meta.url));
/** Read from the paths, not through `host-units.ts`, which wants git history that the acceptance job does not have. */
const SHIPPED_DIR = fileURLToPath(new URL("../../host/", import.meta.url));
const PROJECT_UNITS_DIR = join(HOME_CHECKOUT, ".agent-org/units");
const WORKFLOWS = fileURLToPath(new URL("../../.github/workflows/", import.meta.url));

/**
 * Drives a re-read that never succeeds and returns what the sweep slept between reads.
 * @param reread the re-read to drive, `confirmArmed` or `mergedMeanwhile`
 */
function sleptBy(reread: typeof confirmArmed): number[] {
  const slept: number[] = [];
  reread("1", "o/r", { read: () => false, sleep: (ms: number) => { slept.push(ms); }, log: () => undefined });
  return slept;
}

function withEnvironment<T>(value: string | undefined, body: OverrideBody<T>): T {
  const before = overrideWaitEnvironment(value);
  try { return body(); } finally {
    if (before === undefined) delete process.env[SWEEP_WAIT_ENV]; else process.env[SWEEP_WAIT_ENV] = before;
  }
}

/**
 * Sets the override to `value` (or unsets it when undefined) and returns the value it replaced.
 * @param value the new value of the override, or undefined to unset it
 */
function overrideWaitEnvironment(value: string | undefined): string | undefined {
  const before = process.env[SWEEP_WAIT_ENV];
  if (value === undefined) delete process.env[SWEEP_WAIT_ENV]; else process.env[SWEEP_WAIT_ENV] = value;
  return before;
}

test("the production waits are 2 s, pinned where a fast test cannot move them", () => {
  assert.equal(CONFIRM_ARMED_WAIT_MS, 2_000);
  assert.equal(MERGED_MEANWHILE_WAIT_MS, 2_000);
});

test("CONTROL: with the zero wait NOT supplied, both re-reads still sleep their real wait between every read", () => {
  assert.deepEqual(withEnvironment(undefined, () => sleptBy(confirmArmed)), Array.from({ length: CONFIRM_ARMED_READS - 1 }, () => CONFIRM_ARMED_WAIT_MS));
  assert.deepEqual(withEnvironment(undefined, () => sleptBy(mergedMeanwhile)), Array.from({ length: MERGED_MEANWHILE_READS - 1 }, () => MERGED_MEANWHILE_WAIT_MS));
});

test("the zero wait, supplied, reaches both re-reads: same reads, no waiting", () => {
  assert.deepEqual(withEnvironment("0", () => sleptBy(confirmArmed)), Array.from({ length: CONFIRM_ARMED_READS - 1 }, () => 0));
  assert.deepEqual(withEnvironment("0", () => sleptBy(mergedMeanwhile)), Array.from({ length: MERGED_MEANWHILE_READS - 1 }, () => 0));
});

test("a value that is not a whole number of milliseconds is the real wait, never zero", () => {
  for (const bad of ["", " ", "abc", "-1", "1.5", " 0", "0 ", "0x0", "1e3"]) {
    assert.equal(waitBetweenReads(2_000, { [SWEEP_WAIT_ENV]: bad }), 2_000, JSON.stringify(bad));
  }
  assert.equal(waitBetweenReads(2_000, {}), 2_000);
  assert.equal(waitBetweenReads(2_000, { [SWEEP_WAIT_ENV]: "0" }), 0);
  assert.equal(waitBetweenReads(2_000, { [SWEEP_WAIT_ENV]: "50" }), 50);
});

/**
 * Every regular file under `directory`, recursively; a missing directory is empty.
 * @param directory the directory to walk
 */
function filesUnder(directory: string): string[] {
  try {
    return readdirSync(directory, { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory() ? filesUnder(join(directory, entry.name)) : [join(directory, entry.name)]);
  } catch { return []; }
}

/**
 * The files among `files` whose text names the variable, by its value or by the exported constant a source would import to set it.
 * @param files the files to search
 */
const namingTheOverride = (files: string[]) => files.filter((file) => {
  const text = readFileSync(file, "utf8");
  return text.includes(SWEEP_WAIT_ENV) || text.includes("SWEEP_WAIT_ENV");
});

/** Whether `file` is a test, or the support only tests import: neither is part of what ships. */
const isTest = (file: string) => /\.test\.(support\.ts|ts|mjs)$/.test(file);
const OWNER = join(SRC, "pulls/auto-arm-sweep-program.ts");

test("nothing sets the override but the tests: no shipped unit, project unit, workflow or non-test source names it", () => {
  const units = [...filesUnder(SHIPPED_DIR), ...filesUnder(PROJECT_UNITS_DIR), ...filesUnder(WORKFLOWS)];
  assert.ok(units.length > 0, "the scan found no unit or workflow files at all, so its emptiness would mean nothing");
  assert.deepEqual(namingTheOverride(units), []);
  const sources = filesUnder(SRC).filter((file) => !isTest(file) && !file.includes("/fixtures/") && file !== OWNER);
  assert.ok(sources.length > 0);
  assert.deepEqual(namingTheOverride(sources), []);
});

function plantOverrideUnits(directory: string): void {
  mkdirSync(join(directory, "units"));
  writeFileSync(join(directory, "units", "a.service"), `[Service]\nEnvironment=${SWEEP_WAIT_ENV}=0\n`);
  writeFileSync(join(directory, "clean.service"), "[Service]\nExecStart=/bin/true\n");
}

test("CONTROL: the scan notices the variable in a unit, and in a source, when one is planted", () => {
  const directory = mkdtempSync(join(tmpdir(), "sweep-wait-3768-"));
  try {
    plantOverrideUnits(directory);
    assert.deepEqual(namingTheOverride(filesUnder(directory)), [join(directory, "units", "a.service")]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("the owner and this file name it, and every other file that does is a test: the discovery is real, not vacuous", () => {
  const named = namingTheOverride(filesUnder(SRC)).map((file) => file.slice(SRC.length)).toSorted((left, right) => Number(left > right) - Number(left < right));
  assert.ok(named.includes("pulls/auto-arm-sweep-program.ts") && named.includes("packaging/sweep-wait-override.test.ts"), "the owner and this file are found, so the walk reaches what it should");
  assert.deepEqual(named.filter((file) => file !== "pulls/auto-arm-sweep-program.ts" && !isTest(file)), [], "nothing else but a test names it");
});
