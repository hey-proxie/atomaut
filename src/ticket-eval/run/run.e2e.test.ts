/**
 * `atomaut eval run` over a real repository, sandbox and processes, with a fake builder or a script standing for `claude`.
 */
import assert from "node:assert/strict";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { runOptions } from "./command.ts";
import { leftIn, NO_SANDBOX, resultsIn, runWorld, SOLVE_WHEN_BETTER, writeCase } from "./run.test.support.ts";
import type { RunWorld } from "./run.test.support.types.ts";
import { runEvaluation } from "./run.ts";
import type { RunHost } from "./run.types.ts";

const skip = NO_SANDBOX;

async function run(world: RunWorld, words: readonly string[], host: RunHost = world.host) {
  const out = join(world.root, "out");
  let printed = "";
  const options = runOptions(["--repo", world.atomaut.repository, "--plan", world.plan, "--out", out, ...words], {});
  const code = await runEvaluation(options, host, { write: (text) => { printed += text; }, cancelled: new AbortController().signal });
  return { code, printed, out, results: resultsIn(out) };
}

const VERSIONS = (world: RunWorld) => ["--baseline", world.atomaut.plain, "--candidate", world.atomaut.better];

test("each arm is briefed by its own checkout, works on identical task code, and the held-out test decides", { skip }, async () => {
  const world = runWorld();
  writeCase(world, { key: "ABC-1" });
  writeCase(world, { key: "ABC-2", isWithoutPreWork: true });
  const { code, results, printed } = await run(world, [...VERSIONS(world), "--fake", SOLVE_WHEN_BETTER]);
  assert.equal(code, 0);
  const rows = Object.fromEntries(results.trials.map((trial) => [`${trial.case} ${trial.arm}`, trial.outcome]));
  assert.deepEqual(rows, { "ABC-1 baseline": "failed", "ABC-1 candidate": "passed", "ABC-2 baseline": "missing-revision", "ABC-2 candidate": "missing-revision" });
  assert.equal(new Set(results.trials.flatMap((trial) => trial.taskCommit ?? [])).size, 1);
  assert.equal(results.mode, "simulated");
  assert.match(printed, /Simulated results/);
  assert.deepEqual(leftIn(world), []);
});

test("a revision that does not exist and one too old to be driven are each reported, and one revision for both arms is refused", { skip }, async () => {
  const world = runWorld();
  writeCase(world, { key: "ABC-1" });
  const { results } = await run(world, ["--baseline", "no-such-ref", "--candidate", world.atomaut.old]);
  assert.equal(results.baseline.sha, null);
  assert.deepEqual(results.trials.map(({ arm, outcome }) => `${arm} ${outcome}`).toSorted((a, b) => a.localeCompare(b)), ["baseline missing-revision", "candidate not-started"]);
  assert.match(results.trials.find(({ arm }) => arm === "candidate")?.reason ?? "", /too old to be driven/);
  await assert.rejects(run(world, ["--baseline", "main", "--candidate", world.atomaut.better]), /both arms are the same revision/);
});

test("a run on a holdout case needs a hypothesis, which is logged, and the report says how often the set was used", { skip }, async () => {
  const world = runWorld();
  writeCase(world, { key: "ABC-3", split: "holdout" });
  const words = [...VERSIONS(world), "--set", "holdout"];
  await assert.rejects(run(world, words), /needs --hypothesis/);
  const { results, printed } = await run(world, [...words, "--hypothesis", "the new brief passes more"]);
  assert.equal(results.holdoutUses, 1);
  assert.match(printed, /holdout set has been used 1 times/);
  assert.match(readFileSync(join(world.stateDir, "evals", "holdout-uses.jsonl"), "utf8"), /"hypothesis":"the new brief passes more","cases":\["ABC-3"\]/);
});

const liveHost = (world: RunWorld, changes: Partial<RunHost>): RunHost => ({ ...world.host, isLiveOn: () => true, claude: fakeClaude(world), ...changes });

/** A script in `world` standing for `claude`: it answers a result of 100 tokens and one dollar. */
function fakeClaude(world: RunWorld): string {
  const path = join(world.root, "claude");
  writeFileSync(path, `#!/bin/sh\necho '{"type":"result","is_error":false,"total_cost_usd":1,"modelUsage":{"m":{"inputTokens":60,"outputTokens":40}}}'\n`);
  chmodSync(path, 0o755);
  return path;
}

const reasons = ({ trials }: ReturnType<typeof resultsIn>) => trials.map(({ outcome, reason }) => (outcome === "not-started" ? reason : outcome));

test("a live run stops new starts at the dollar cap, and counts what a trial spent", { skip }, async () => {
  const world = runWorld();
  writeCase(world, { key: "ABC-1" });
  const { results } = await run(world, [...VERSIONS(world), "--live", "--max-usd", "1"], liveHost(world, {}));
  assert.deepEqual(reasons(results), ["failed", "the dollar cap of 1 was reached (--max-usd)"]);
  assert.deepEqual([results.mode, results.trials[0].costUsd, results.trials[0].tokens], ["live", 1, 100]);
});

test("a live run stops new starts at the token cap", { skip }, async () => {
  const world = runWorld();
  writeCase(world, { key: "ABC-1" });
  const { results } = await run(world, [...VERSIONS(world), "--live", "--max-usd", "9"], liveHost(world, { tokenCap: 100 }));
  assert.deepEqual(reasons(results), ["failed", "the token cap of 100 was reached (tickets.evalTokenCap)"]);
});

test("turning tickets.evalLive off stops a run before its next trial", { skip }, async () => {
  const world = runWorld();
  writeCase(world, { key: "ABC-1" });
  const answers = [true, true];
  const { results } = await run(world, [...VERSIONS(world), "--live", "--max-usd", "9"], liveHost(world, { isLiveOn: () => answers.pop() ?? false }));
  assert.deepEqual(reasons(results), ["failed", "tickets.evalLive was turned off"]);
});

test("a builder that runs past the trial's time is a timeout, and a failed count", { skip }, async () => {
  const world = runWorld();
  writeCase(world, { key: "ABC-1", trialMinutes: 0.03 });
  const { results } = await run(world, [...VERSIONS(world), "--fake", "sleep 60"]);
  assert.deepEqual(results.trials.map(({ outcome }) => outcome), ["timeout", "timeout"]);
});
