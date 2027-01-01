/**
 * What `eval run` refuses before anything starts, the words it takes, its two caps and the arguments of a live builder. No program is started here.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { liveArguments } from "./builders.ts";
import { runOptions } from "./command.ts";
import { runEvaluation } from "./run.ts";
import type { RunHost } from "./run.types.ts";
import { spendOf } from "./spend.ts";

const VERSIONS = ["--baseline", "main", "--candidate", "HEAD"];

const HOST: RunHost = {
  stateDir: "/nowhere", isLiveOn: () => false, tokenCap: 100, sourceOf: () => "/nowhere", toolRoot: "/nowhere", claude: "claude", model: "opus", effort: "high", env: {}, now: () => 0,
};

const refusalOf = (words: readonly string[], host: RunHost = HOST) =>
  runEvaluation(runOptions([...VERSIONS, ...words], {}), host, { write: () => {}, cancelled: new AbortController().signal });

test("a live run is refused while tickets.evalLive is off, whatever else it is given", async () => {
  await assert.rejects(refusalOf(["--live", "--max-usd", "5"]), /live runs are off: set tickets\.evalLive to true/);
});

test("a live run without a dollar cap is refused", async () => {
  await assert.rejects(refusalOf(["--live"], { ...HOST, isLiveOn: () => true }), /--live needs --max-usd/);
});

test("with nothing more said the builder is a fake one, no model is called and one trial runs at a time", () => {
  const { fake, isLive, maxUsd, jobs, cases, set } = runOptions(VERSIONS, {});
  assert.deepEqual({ fake, isLive, maxUsd, jobs, cases, set }, { fake: "true", isLive: false, maxUsd: null, jobs: 1, cases: [], set: null });
});

const jobsUnder = (words: readonly string[], leased?: string) => runOptions([...VERSIONS, ...words], { ATOMAUT_BUDGET_JOBS: leased }).jobs;

const assertRefused = (words: readonly string[], message: RegExp) => assert.throws(() => runOptions(words, {}), message);

test("--jobs is held to the cores leased from atomaut budget, which are also what it is when not said", () => {
  assert.deepEqual([jobsUnder([], "4"), jobsUnder(["--jobs", "9"], "4"), jobsUnder(["--jobs", "2"], "4"), jobsUnder(["--jobs", "3"])], [4, 4, 2, 3]);
});

test("words a run cannot be made from are refused by name", () => {
  assertRefused(["--baseline", "main"], /needs --baseline and --candidate/);
  assertRefused([...VERSIONS, "--set", "all"], /--set is development or holdout/);
  assertRefused([...VERSIONS, "--live", "--fake", "true"], /two builders/);
  assertRefused([...VERSIONS, "--max-usd", "0"], /--max-usd is a number above 0/);
  assertRefused([...VERSIONS, "--jobs", "1.5"], /--jobs is a whole number/);
  assertRefused([...VERSIONS, "--evil"], /evil/);
});

test("trials that run together share what is left of the dollar cap, and one whose cost is unknown is counted at its share", () => {
  const spend = spendOf({ maxUsd: 10, tokenCap: 1000, jobs: 2 });
  assert.deepEqual([spend.allot(), spend.allot()], [{ maxUsd: 5 }, { maxUsd: 5 }]);
  assert.deepEqual(spend.allot(), { stop: "the dollar cap of 10 was reached (--max-usd)" });
  spend.settle(5, { tokens: null, costUsd: null });
  spend.settle(5, { tokens: 10, costUsd: 1 });
  assert.deepEqual(spend.allot(), { maxUsd: 4 });
});

test("the token cap stops new starts, with and without a dollar cap", () => {
  const spend = spendOf({ maxUsd: null, tokenCap: 100, jobs: 1 });
  assert.deepEqual(spend.allot(), { maxUsd: null });
  spend.settle(null, { tokens: 100, costUsd: null });
  assert.deepEqual(spend.allot(), { stop: "the token cap of 100 was reached (tickets.evalTokenCap)" });
});

test("a live builder loads no settings of the task tree's, has Bash alone and is held to its share of the dollars", () => {
  const arguments_ = liveArguments({ ticketDir: "/box/ticket", model: "opus", effort: "high", maxUsd: 2.5 });
  const after = (flag: string) => arguments_[arguments_.indexOf(flag) + 1];
  assert.deepEqual(["--setting-sources", "--tools", "--model", "--effort", "--max-budget-usd"].map(after), ["", "Bash", "opus", "high", "2.50"]);
  assert.ok(arguments_.includes("--strict-mcp-config"));
  assert.equal(liveArguments({ ticketDir: "/box/ticket", model: "opus", effort: "high", maxUsd: null }).includes("--max-budget-usd"), false);
});

test("a slot that starts again while another trial runs takes what that one does not hold, and leaves it its own", () => {
  const spend = spendOf({ maxUsd: 12, tokenCap: 1000, jobs: 3 });
  const shares = [spend.allot(), spend.allot(), spend.allot()];
  spend.settle(4, { tokens: 0, costUsd: 1 });
  spend.settle(4, { tokens: 0, costUsd: 1 });
  assert.deepEqual([...shares, spend.allot(), spend.allot()], [{ maxUsd: 4 }, { maxUsd: 4 }, { maxUsd: 4 }, { maxUsd: 3 }, { maxUsd: 3 }]);
});
