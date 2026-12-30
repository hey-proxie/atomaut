/** `check:changed` STARTS NO MORE TEST WORKERS THAN ITS COMMAND'S MEMORY HOLDS, AND LINTS IN ONE PROCESS UNDER A LIMIT (HEY-416): the toolchain's 8 test workers, or ESLint's own, passed a worker command's cap on their own. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { workerArguments } from "../../../scripts/check-changed/test-workers.ts";
import { eslintArguments } from "../../../scripts/lint/lint-cache.ts";
import { memoryLimit } from "../../../scripts/lint/memory-limit.ts";

const GIB = 1024 ** 3;

test("a command under a memory limit starts as many workers as fit in it, and never more than the toolchain would", () => {
  assert.deepEqual(workerArguments(4 * GIB, 16, { jobs: null, held: null }), ["--pool.maxWorkers=2"]);
  assert.deepEqual(workerArguments(6_115_295_232, 16, { jobs: null, held: null }), ["--pool.maxWorkers=4"]);
  assert.deepEqual(workerArguments(1 * GIB, 16, { jobs: null, held: null }), ["--pool.maxWorkers=1"]);
  assert.deepEqual(workerArguments(32 * GIB, 16, { jobs: null, held: null }), []);
  assert.deepEqual(workerArguments(4 * GIB, 4, { jobs: null, held: null }), []);
  assert.deepEqual(workerArguments(null, 16, { jobs: null, held: null }), []);
});

test("under budget run the workers are half the jobs of the share, and fewer where the memory holds fewer", () => {
  assert.deepEqual(workerArguments(32 * GIB, 16, { jobs: "6", held: null }), ["--pool.maxWorkers=3"]);
  assert.deepEqual(workerArguments(null, 16, { jobs: "16", held: null }), ["--pool.maxWorkers=8"]);
  assert.deepEqual(workerArguments(4 * GIB, 16, { jobs: "16", held: null }), ["--pool.maxWorkers=2"]);
  assert.deepEqual(workerArguments(null, 16, { jobs: "1", held: null }), ["--pool.maxWorkers=1"]);
});

test("HEY-552: a wide run starts 4 workers or its jobs, though its memory holds one heavy one and it holds one core", () => {
  assert.deepEqual(workerArguments(3.4 * GIB, 16, { jobs: "4", held: "1" }), ["--pool.maxWorkers=4"]);
  assert.deepEqual(workerArguments(3 * GIB, 16, { jobs: "8", held: "1" }), ["--pool.maxWorkers=4"]);
  assert.deepEqual(workerArguments(3 * GIB, 16, { jobs: "2", held: "1" }), ["--pool.maxWorkers=2"]);
  assert.deepEqual(workerArguments(32 * GIB, 16, { jobs: "16", held: "1" }), ["--pool.maxWorkers=8"]);
});

test("the limit is the smallest memory.max of the command's control group and the groups above it", () => {
  const files: Record<string, string> = { "/proc/self/cgroup": "0::/a/b/c\n", "/cg/a/memory.max": "max\n", "/cg/a/b/memory.max": "4294967296\n", "/cg/a/b/c/memory.max": "8589934592\n" };
  assert.equal(memoryLimit((path) => files[path] ?? null, "/cg"), 4 * GIB);
});

test("no limit is named by any group, or there is no control group: there is no limit", () => {
  assert.equal(memoryLimit((path) => (path === "/proc/self/cgroup" ? "0::/a\n" : "max\n"), "/cg"), null);
  assert.equal(memoryLimit(() => null, "/cg"), null);
});

/** The value ESLint is given for `--concurrency` in a command that may use `limit` bytes. */
function concurrencyUnder(limit: number | null): string {
  const given = eslintArguments({ root: "/r", eslintEntry: "eslint.js", targets: ["src"] }, "key", limit);
  return given[given.indexOf("--concurrency") + 1];
}

test("a command under a memory limit lints in one process, and one with no limit lets ESLint choose: each of its workers holds its own plugins", () => {
  assert.equal(concurrencyUnder(4 * GIB), "off");
  assert.equal(concurrencyUnder(null), "auto");
});

test("HEY-528: inside a budget run the jobs are read from its environment", () => {
  assert.deepEqual(underBudgetOf("6"), ["--pool.maxWorkers=3"]);
});

/** The arguments for 16 cores and no memory limit while the environment names `jobs`, and put back as it was. */
function underBudgetOf(jobs: string): string[] {
  const before = process.env.ATOMAUT_BUDGET_JOBS;
  try {
    process.env.ATOMAUT_BUDGET_JOBS = jobs;
    return workerArguments(null, 16);
  } finally {
    restore(before);
  }
}

/** Put `ATOMAUT_BUDGET_JOBS` back as it was `before`. */
function restore(before: string | undefined): void {
  if (before === undefined) delete process.env.ATOMAUT_BUDGET_JOBS;
  else process.env.ATOMAUT_BUDGET_JOBS = before;
}

test("HEY-546: inside a budget run both rstest configs start half its jobs", async () => {
  const before = process.env.ATOMAUT_BUDGET_JOBS;
  try {
    process.env.ATOMAUT_BUDGET_JOBS = "2";
    for (const config of ["scripts/rstest/rstest.config.ts", "ui/rstest.config.ts"]) {
      const { default: loaded } = await import(`${new URL(`../../../${config}`, import.meta.url).href}?budget`);
      assert.equal(loaded.pool.maxWorkers, 1, config);
    }
  } finally {
    if (before === undefined) delete process.env.ATOMAUT_BUDGET_JOBS;
    else process.env.ATOMAUT_BUDGET_JOBS = before;
  }
});
