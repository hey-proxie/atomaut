/**
 * The `measure` command (HEY-643), against a stand-in code host that has only the two reads it may make.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { BranchCiRun } from "../plugins/contracts/code-host.ts";
import type { DayCache } from "../ticket-mode/retro-figures/day-cache.types.ts";
import { mergeBatchCommand, queueHostOf } from "./merge-batch-command.ts";
import type { QueueHost, Seams } from "./merge-batch-command.types.ts";

const DAYS: DayCache = { "2026-12-20": { "o/one": [], "o/two": [] } };

async function assertUsage(argv: readonly string[]): Promise<void> {
  const { seams, asked, text } = standIn();
  assert.equal(await mergeBatchCommand(argv, seams), 2, argv.join(" "));
  assert.match(text(), /^usage: /);
  assert.deepEqual(asked, []);
}

const runOn = (id: number, headSha: string): BranchCiRun => ({ id, headSha, createdAt: "2026-12-20T10:00:00Z", status: "completed", jobs: [] });

/** `queue/pr-1` was queued twice, and `queue/pr-2` lists no run. */
const BRANCHES: Readonly<Record<string, readonly BranchCiRun[]>> = { "queue/pr-1": [runOn(1, "first"), runOn(2, "first"), runOn(3, "second")], "queue/pr-2": [] };
const LISTED = ["queue/pr-1", "queue/pr-1", "queue/pr-2", "queue/pr-3"];

/** Seams over the stored `days` that keep what is printed and what is asked of the host; `o/two` refuses its list. */
function standIn(days: DayCache = DAYS) {
  const printed: string[] = [];
  const asked: string[] = [];
  const host: QueueHost = {
    queueBranches: (repository) => {
      asked.push(`list ${repository}`);
      if (repository === "o/two") throw new Error("refused");
      return LISTED;
    },
    branchRuns: async (repository, branch) => {
      asked.push(`runs ${repository} ${branch}`);
      return BRANCHES[branch] ?? null;
    },
  };
  const seams: Seams = {
    out: (line) => void printed.push(line),
    stateDir: () => "/live",
    days: (stateDirectory) => {
      asked.push(`days ${stateDirectory}`);
      return days;
    },
    host: async () => host,
  };
  return { seams, asked, text: () => printed.join("\n") };
}

test("measure reads each branch once, counts a group for each head on it and none for a branch with no run or not read, and says why a repository was refused", async () => {
  const { seams, asked, text } = standIn();
  assert.equal(await mergeBatchCommand(["measure"], seams), 0);
  assert.deepEqual(asked, ["days /live", "list o/one", "runs o/one queue/pr-1", "runs o/one queue/pr-2", "runs o/one queue/pr-3", "list o/two"]);
  assert.match(text(), /o\/one\n(.*\n)*? {2}merge groups read: 2 since \S+; 2 not read, 0 still running/);
  assert.match(text(), /o\/two: its merge_group runs were not read: refused/);
  assert.match(text(), /o\/two\n(.*\n)*? {2}merge group cost: not read/);
});

test("--offline asks the code host nothing, and a named state folder is the one read", async () => {
  const { seams, asked, text } = standIn();
  assert.equal(await mergeBatchCommand(["measure", "--offline", "/elsewhere"], seams), 0);
  assert.deepEqual(asked, ["days /elsewhere"]);
  assert.match(text(), /merge group cost: not read/);
});

test("a state folder with no stored day is said, and nothing is asked of the code host", async () => {
  const { seams, asked, text } = standIn({});
  assert.equal(await mergeBatchCommand(["measure"], seams), 1);
  assert.deepEqual(asked, ["days /live"]);
  assert.match(text(), /\/live holds no stored day/);
});

test("arguments that are not understood print the usage and read nothing", async () => {
  for (const argv of [[], ["shadow"], ["measure", "--offlin"], ["measure", "/one", "/two"]]) await assertUsage(argv);
});

test("a branch's runs are asked with every job, and a code host that cannot read them answers not read", async () => {
  const asked: unknown[][] = [];
  const reading = queueHostOf({ readBranchCi: async (...given) => (asked.push(given), []) }, () => []);
  assert.deepEqual(await reading.branchRuns("o/one", "queue/pr-1"), []);
  assert.deepEqual(asked, [["o/one", "queue/pr-1", new Map()]]);
  assert.equal(await queueHostOf({}, () => []).branchRuns("o/one", "queue/pr-1"), null);
});
