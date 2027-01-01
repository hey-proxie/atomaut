/** HEY-642: the host's evaluator asks `eval run` of the installed tool, and says why it cannot before anything is made. */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { runOptions } from "../../ticket-eval/run/command.ts";
import type { RunHost } from "../../ticket-eval/run/run.types.ts";
import { evaluatedIn, evaluationWords, hostEvaluator } from "./evaluator.ts";

const ask = { repo: "/clone", base: "b", candidate: "c", cases: ["H-1", "H-2"], hypothesis: "--live is not meant", plan: "/p/plan.json", folder: "/p", maxUsd: null };

test("the words name both commits, the cases, the plan and the folder, and say live only with a limit", () => {
  const simulated = runOptions(evaluationWords(ask), {});
  assert.deepEqual([simulated.baseline, simulated.candidate, simulated.cases, simulated.repo, simulated.out, simulated.plan], ["b", "c", ["H-1", "H-2"], "/clone", "/p", "/p/plan.json"]);
  assert.deepEqual([simulated.hypothesis, simulated.isLive, simulated.maxUsd], ["--live is not meant", false, null]);
  const live = runOptions(evaluationWords({ ...ask, maxUsd: 5 }), {});
  assert.deepEqual([live.isLive, live.maxUsd], [true, 5]);
});

test("no evaluation is run on a host with no sandbox, and no live one while tickets.evalLive is off", () => {
  const host = { isLiveOn: () => false } as RunHost;
  const { refusal } = hostEvaluator(host, () => {}, () => null);
  assert.equal(refusal(false), null);
  assert.match(refusal(true) as string, /tickets\.evalLive/);
  assert.equal(hostEvaluator(host, () => {}, () => "no bwrap").refusal(false), "no bwrap");
  assert.equal(hostEvaluator({ isLiveOn: () => true } as RunHost, () => {}, () => null).refusal(true), null);
});

test("the results are read from the folder, and only the exit of a cancelled run says it was cancelled", () => {
  const folder = temporaryDirectory("improve-evaluated-");
  const results = { version: 1, mode: "simulated", planSha: "p", baseline: { ref: "b", sha: "b" }, candidate: { ref: "c", sha: "c" }, model: "m", effort: "high", cases: [], trials: [] };
  writeFileSync(join(folder, "results.json"), JSON.stringify(results));
  assert.deepEqual(evaluatedIn(folder, 130), { results, isCancelled: true });
  for (const code of [0, 2]) assert.equal(evaluatedIn(folder, code).isCancelled, false);
});
