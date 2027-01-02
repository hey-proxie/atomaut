/**
 * #3867: THE ARMING STEP MUST NOT ARM A PULL REQUEST THAT CARRIES A `hold:` LABEL.
 *
 * `auto-arm-sweep.ts` and `arm-pr.ts` both read `armabilityOf` (src/pulls/pr-state/pr-hold-state.ts) and refuse a held PR. The workflow's arming step, the path that
 * fires first, once ran `gh pr merge --auto` on the event alone (measured on a11ign/agent-org#311: armed eight seconds after `ready_for_review`, hold on).
 * Since 2026-12-05 the one arming step is `arm-approved`'s (every pull-request event reaches it through `relay`), and it reads the labels from the pull
 * request itself, never from the event, so a hold lifted after the event is seen as lifted and one added after it is seen as held.
 *
 * The job runs no checkout and must stay that way (`arm-pr.ts`'s header), so it cannot import the predicate and mirrors its prefix in jq. A mirror that
 * nothing compares drifts, so this file RUNS the step's own `run:` text as the runner would (`bash -e`, the step's `env:` resolved by hand) and ties the
 * prefix to `HOLD_PREFIX`.
 * The step reads all the labels at once and holds on any one, so one run shows that none of these does.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { skipUnlessProgram } from "../../lib/test-runs/needs-program.ts";
import { HOLD_PREFIX } from "../../pulls/pr-state/pr-hold-state.ts";
import type { Outcome } from "./auto-arm-workflow-honours-hold.e2e.test.types.ts";
import { armStep } from "./auto-arm-workflow-honours-hold.test.support.ts";

const NEEDS_JQ = skipUnlessProgram("jq", "auto-arm.yml's arming step runs it");

/** The stub `gh`: `pr view` answers an approved, open, same-repository pull request against main carrying the labels in `$PR_JSON`; the stack read answers "not stacked" and the timeline read a pull request nobody holds; everything else is a write and is recorded. */
const GH_STUB = String.raw`#!/bin/sh
case "$1 $2" in
  "pr view") printf '%s\n' "$PR_JSON"; exit 0;;
  "api -H") exit 0;;
  "api graphql") printf '%s\n' '{"data":{"repository":{"pullRequest":{"headRefOid":"abc","timelineItems":{"nodes":[]}}}}}'; exit 0;;
esac
printf '%s\n' "$*" >> "$GH_RECORD"
`;

function assertHeldBesideTheHoldAlone(label: string): void {
  const held = runArmStep(["hold:board", label]);
  assert.deepEqual([held.writes, held.stdout.includes("held by hold:board")], [[], true], label);
  assert.equal(runArmStep([label]).writes.length, 1, `${label} alone is armed`);
}

/**
 * Run `arm-approved`'s arming step for an approved PR carrying `labels`, with the stub for `gh`.
 * The `${{ }}` expressions in its env belong to the runner, so they are left out and supplied here; the minted token only has to exist, since the stub never checks it.
 */
function runArmStep(labels: string[]): Outcome {
  return runArmStepIn(temporaryDirectory("auto-arm-hold-"), labels);
}

function runArmStepIn(directory: string, labels: string[]): Outcome {
  const record = join(directory, "gh-calls");
  writeFileSync(join(directory, "gh"), GH_STUB);
  chmodSync(join(directory, "gh"), 0o755);
  const step = armStep();
  const pr = { state: "OPEN", baseRefName: "main", isCrossRepository: false, reviewDecision: "APPROVED", isDraft: false, labels: labels.map((name) => ({ name })), headRefOid: "abc" };
  const result = spawnSync("bash", ["-e", "-c", step.run ?? ""], {
    cwd: directory,
    encoding: "utf8",
    env: {
      PATH: `${directory}:${process.env.PATH}`,
      ...Object.fromEntries(Object.entries(step.env ?? {}).filter(([, v]) => !String(v).includes("${{"))),
      GH_TOKEN: "minted",
      PULL_REQUEST: "311",
      REPOSITORY: "a11ign/agent-org",
      PR_JSON: JSON.stringify(pr),
      GH_RECORD: record,
    },
  });
  const writes = existsSync(record) ? readFileSync(record, "utf8").split("\n").filter(Boolean) : [];
  return { status: result.status, stdout: result.stdout + result.stderr, writes };
}

test("a PR carrying hold:<session> is not armed: nothing written, a line naming the hold, exit 0", { skip: NEEDS_JQ }, () => {
  const out = runArmStep(["lane:any", "hold:worker-1"]);
  assert.equal(out.status, 0, `a refusal is a DONE, not a red step:\n${out.stdout}`);
  assert.deepEqual(out.writes, [], "a held PR must not be written to");
  assert.match(out.stdout, /leaving #311 .* untouched/);
  assert.match(out.stdout, /held by hold:worker-1/, "the line names the hold");
});

test("every holder is named when a PR carries several holds", { skip: NEEDS_JQ }, () => {
  const out = runArmStep(["hold:worker-1", "hold:ceo"]);
  assert.deepEqual(out.writes, []);
  assert.match(out.stdout, /hold:worker-1, hold:ceo/);
});

test("a PR with no hold: label is armed exactly once, with --auto --merge", { skip: NEEDS_JQ }, () => {
  const out = runArmStep(["lane:any", "session:worker-1"]);
  assert.equal(out.status, 0, out.stdout);
  assert.deepEqual(out.writes, ["pr merge 311 --repo a11ign/agent-org --auto --merge"]);
});

test("a PR with no labels at all is armed (the positive control: the skip is not unconditional)", { skip: NEEDS_JQ }, () => {
  assert.equal(runArmStep([]).writes.length, 1);
});

test("a label that merely CONTAINS hold does not hold", { skip: NEEDS_JQ }, () => {
  const labels = ["on-hold", "holdout", "hold", "lane:hold:x", "Hold:worker-1"];
  const out = runArmStep(labels);
  assert.equal(out.writes.length, 1, `${labels.join(" ")}: none is a ${HOLD_PREFIX} label, so arming must not stop:\n${out.stdout}`);
});

test("a label name is data, never shell: a hostile hold: label neither runs nor arms", { skip: NEEDS_JQ }, () => {
  const out = runArmStep(['hold:x"; echo INJECTED; "', "hold:$(echo INJECTED)"]);
  assert.deepEqual(out.writes, []);
  assert.ok(!/^INJECTED/m.test(out.stdout), `a label reached the shell:\n${out.stdout}`);
});

test("HEY-694: beside hold:board no reason label changes the answer, and a reason label alone holds nothing", { skip: NEEDS_JQ }, () => {
  for (const label of REASON_LABELS) assertHeldBesideTheHoldAlone(label);
});

const REASON_LABELS = ["held by a person", "waits for an answer", "worker is fixing", "review asked for changes", "waits for review", "kept failing in the queue", "worker stopped"];
