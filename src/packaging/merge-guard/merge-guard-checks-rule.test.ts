/**
 * RULE: did every required context actually run and conclude? Four distinct states -- empty, missing, still running, failing -- each needing a different sentence and a different fix.
 * NODE_TEST_CONTEXT is removed from the child's environment: a child that sees it emits the v8 serialiser whatever the reporter, so the count could not be read.
 * The reporter is pinned to tap because node's default reporter differs by version.
 * Do not import mergeReadiness here: it puts gh in this file's import closure, and the acceptance job that runs this file has no token.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { checkReasons, newestPerName, SATISFIED } from "../../merge-guard/checks-rule.ts";
import { execFileSync, spawnSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { reasonKind } from "../../merge-guard/reason-kind.ts";
import { lookupCheckRuns } from "../../merge-guard/lookups.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import type { CheckRunWithOptionalId } from "./merge-guard-checks-rule.types.ts";

/**
 * The tool's own root. The project's checkout holds no `src/` of this tool's, and does not resolve in a worktree with no host declaration.
 * Every property swept below belongs to the files this repository tracks.
 */
const REPO = fileURLToPath(new URL("../../../", import.meta.url));

/**
 * Every `.test.*` specifier a source imports from. A test file that imports another runs that file's tests inside the importer, which inflates the counts it reports.
 * @param text the source text of one file
 */
function testFileImportsIn(text: string): string[] {
  return text.matchAll(/^\s*import\s[^;]*?from\s+"([^"]+)"/gm)
    .map(([, spec]) => spec).filter((spec) => /\.test\.(ts|mts|mjs|js)$/.test(spec)).toArray();
}

/**
 * Tracked files matching a pathspec, from git rather than a walk — the tree's own list.
 * @param pathspec the git pathspec to list, such as a glob over the test files
 */
function tracked(pathspec: string): string[] {
  return execFileSync("git", ["ls-files", pathspec],
    { cwd: REPO, encoding: "utf8", env: sandboxGitEnvironment() }).split("\n").filter(Boolean);
}

import { LIVE_SHAPE } from "../check-changed/check-run-fixtures.ts";

const REQUIRED = ["changed", "ts", "python", "ansible", "docs", "changeset"];
const pr = { headRefOid: "d5c2436601abcdef" };
const green = () => REQUIRED.map((name) => (
  { name, status: "completed", conclusion: name === "ts" ? "success" : "skipped" }));

test("THE #148 CASE: not one check run, ever -- distinct from a present-and-failing context", () => {
  const reasons = checkReasons(pr, REQUIRED, []);
  assert.equal(reasons.length, 1);
  assert.match(reasons[0], /NO CHECK RUNS EXIST for head d5c2436601/);
  assert.match(reasons[0], /never ran is not a failing check/,
    "must name the distinction the field cannot express, or the reader mistakes this for a red gate");
});

test("every required context present and satisfied raises nothing", () => {
  assert.deepEqual(checkReasons(pr, REQUIRED, green()), []);
});

test("`skipped` and `neutral` are SATISFIED, not failures -- a path filter declining is not a defect", () => {
  assert.ok(SATISFIED.has("skipped"));
  assert.ok(SATISFIED.has("neutral"));
  assert.ok(SATISFIED.has("success"));
  assert.ok(!SATISFIED.has("failure"));
});

test("a required context that never ran is distinct from an empty list and from a failure", () => {
  const runs = green().filter((run) => run.name !== "changeset");
  const reasons = checkReasons(pr, REQUIRED, runs);
  assert.equal(reasons.length, 1);
  assert.match(reasons[0], /REQUIRED CONTEXT NEVER RAN: changeset/);
  assert.match(reasons[0], /Present-and-failing and never-ran are different states/);
});

test("a failing context and a still-running one are separate sentences", () => {
  const failing = green().map((r) => (r.name === "ts" ? { ...r, conclusion: "failure" } : r));
  assert.match(checkReasons(pr, REQUIRED, failing).join("\n"), /FAILING: ts \(failure\)/);

  const running = green().map((r) => (r.name === "ts"
    ? { ...r, status: "in_progress", conclusion: null } : r));
  const reasons = checkReasons(pr, REQUIRED, running);
  assert.match(reasons.join("\n"), /STILL RUNNING: ts/);
  assert.match(reasons.join("\n"), /ask again/, "in-flight is not a defect and must not read as one");
});

test("MUTATION target: multiple independent faults are reported as multiple sentences, not merged into one", () => {
  const runs = green().filter((run) => run.name !== "changeset")
    .map((r) => (r.name === "ts" ? { ...r, conclusion: "failure" } : r));
  const reasons = checkReasons(pr, REQUIRED, runs);
  assert.equal(reasons.length, 2, "missing-context and failing must stay two sentences");
});

/**
 * The `ts` check, twice: an older run and a newer one, in the order the API returns them (oldest first).
 * @param older the earlier run's fields, which override the defaults
 * @param newer the later run's fields, which override the defaults
 */
const twice = (older: Record<string, unknown>, newer: Record<string, unknown>) => [
  { id: 100, name: "ts", status: "completed", conclusion: null, ...older },
  { id: 200, name: "ts", status: "completed", conclusion: null, ...newer },
];

test("#902: a SUPERSEDED failure does not speak -- the newest run of that name concluded success", () => {
  const runs = [...green().filter((r) => r.name !== "ts"), ...twice({ conclusion: "failure" }, { conclusion: "success" })];
  assert.deepEqual(checkReasons(pr, REQUIRED, runs), [],
    "an older failing run of a name whose newest run succeeded is the exact reading that made a green PR red");
});

test("#902: and the other direction -- an older SUCCESS does not hide the newest run's failure", () => {
  const runs = [...green().filter((r) => r.name !== "ts"), ...twice({ conclusion: "success" }, { conclusion: "failure" })];
  assert.deepEqual(checkReasons(pr, REQUIRED, runs), ["FAILING: ts (failure)."],
    "taking the newest must not become taking the friendliest");
});

test("#902: a cancelled older run beside a running newer one reports STILL RUNNING, not a failure", () => {
  const runs = [...green().filter((r) => r.name !== "ts"),
    ...twice({ conclusion: "cancelled" }, { status: "in_progress", conclusion: null })];
  const reasons = checkReasons(pr, REQUIRED, runs);
  assert.equal(reasons.length, 1, `expected the wait alone, got:\n${reasons.join("\n")}`);
  assert.match(reasons[0], /^STILL RUNNING: ts\./);
});

test("#902: ordering is by ID, never by array order -- the API does not promise oldest first", () => {
  const newestFirst = [
    { id: 200, name: "ts", status: "completed", conclusion: "success" },
    { id: 100, name: "ts", status: "completed", conclusion: "failure" },
  ];
  assert.deepEqual(newestPerName(newestFirst).map((r) => r.id), [200]);
  assert.deepEqual(checkReasons(pr, ["ts"], newestFirst), []);
});

test("#902: a run carrying NO id keeps the previous behaviour -- last in array order wins", () => {
  const noIds = [
    { name: "ts", status: "completed", conclusion: "failure" },
    { name: "ts", status: "completed", conclusion: "success" },
  ];
  assert.deepEqual(newestPerName(noIds).map((r) => r.conclusion), ["success"]);
});

function assertMutationTarget(host: ReturnType<typeof seededMutationHost>) {
  try {
    assertNewestGateRuns(host);
  } finally {
    forgetActivation();
  }
}

function assertNewestGateRuns(host: ReturnType<typeof seededMutationHost>) {
  const runs = lookupCheckRuns(pr.headRefOid);
  assert.deepEqual(runs?.map((run) => (run as CheckRunWithOptionalId).id), [11, 12], "lookupCheckRuns no longer carries `id`, so newest-per-name has no ordering key and silently reverts");
  assert.deepEqual(checkReasons(pr, ["gate"], runs!), [], "the newer attempt of `gate` is the verdict");
  host.rowsWorld.failures.set("checkRunsOfCommit", new Error("HTTP 502"));
  assert.equal(lookupCheckRuns(pr.headRefOid), null, "a refused read is null -- could not ask -- and never an empty list of runs");
}

function seededMutationHost() {
  const host = createFakeCodeHost();
  host.rowsWorld.pulls.set(1, { number: 1, body: "", headRefName: "b", labels: [], isDraft: false, armed: false, merged: false, mergedAt: null, createdAt: "2026-09-07T00:00:00Z", comments: [], headRefOid: pr.headRefOid,
    checkRuns: [{ id: 11, name: "gate", status: "completed", conclusion: "failure", completedAt: "2026-09-07T00:10:00Z" }, { id: 12, name: "gate", status: "completed", conclusion: "success", completedAt: "2026-09-07T00:20:00Z" }] });
  substituteCodeHost(host);
  return host;
}

test("#902 MUTATION TARGET: the fix is in the RULE, and `lookupCheckRuns` must carry the id it needs", () => {
  const host = seededMutationHost();
  assertMutationTarget(host);
});

/**
 * #1007: A CANCELLED RUN REACHED NO VERDICT, SO IT IS A WAIT — NOT A FAILURE, AND NOT SATISFIED EITHER.
 *
 * Measured on #1005 at 2026-09-11T23:14Z and it cost two claims in one hour. `gh pr ready` triggers CI,
 * `cancel-in-progress` kills the run already going, and that run's `gate` job leaves a check-run whose
 * conclusion is `cancelled`. It was the NEWEST `gate` on the head — the replacement run's had not reported
 * yet — so #902's newest-per-name rule was working exactly as designed and could not help. `row-claim`
 * turned it into "RED (a required check is failing)" and refused the author's next claim.
 *
 * THE SHAPE OF THE FIXTURE IS THE LIVE ONE, not a minimal pair: newest `gate` cancelled, `ts / run` still
 * in flight, everything else success or skipped. A minimal pair would have proved the classification and
 * missed what made this expensive — that the two halves arrive together, and the sentence a reader acts on
 * is the one naming what to do about both.
 */
const LIVE_1005 = [
  { id: 103452318218, name: "gate", status: "completed", conclusion: "cancelled" },
  { id: 103452318300, name: "ts / run", status: "in_progress", conclusion: null },
  { id: 103452318301, name: "changed", status: "completed", conclusion: "success" },
  { id: 103452318302, name: "docs", status: "completed", conclusion: "skipped" },
];

test("#1007: a required context whose newest run is CANCELLED is a WAIT, naming it, never FAILING", () => {
  const reasons = checkReasons(pr, ["gate"], LIVE_1005);
  assert.equal(reasons.length, 1, `expected one sentence, got: ${JSON.stringify(reasons)}`);
  assert.match(reasons[0], /^STILL RUNNING:/,
    "a cancelled context sends the reader where a still-running one does -- the replacement run is already "
    + "going -- so it must carry that sentence, which is the one `own-pr-health-rule` reads as a wait");
  assert.match(reasons[0], /gate \(cancelled: superseded, so it reached no verdict\)/,
    "and it must say WHICH and WHY, or a reader looks for a job that is still in flight and finds none");
  assert.ok(reasons.every((reason) => !reason.startsWith("FAILING")),
    `a cancelled run is not a failure a claimant can go fix: ${JSON.stringify(reasons)}`);
});

test("#1007: but it still REFUSES -- cancelled is not satisfied, or a merge proceeds on a context that never decided", () => {
  assert.ok(!SATISFIED.has("cancelled"),
    "`cancelled` must never join SATISFIED -- it means no verdict, not a verdict of success");
  const onlyCancelled = [{ id: 1, name: "gate", status: "completed", conclusion: "cancelled" }];
  assert.notDeepEqual(checkReasons(pr, ["gate"], onlyCancelled), [],
    "a required context with nothing but a cancelled conclusion must still refuse the merge");
});

test("#1007: a GENUINE failure is still FAILING, and reads as red -- the distinction the fix rests on", () => {
  const failed = [{ id: 1, name: "gate", status: "completed", conclusion: "failure" }];
  const reasons = checkReasons(pr, ["gate"], failed);
  assert.deepEqual(reasons, ["FAILING: gate (failure)."]);
  const timedOut = [{ id: 1, name: "gate", status: "completed", conclusion: "timed_out" }];
  assert.match(checkReasons(pr, ["gate"], timedOut)[0], /^FAILING: gate \(timed_out\)/,
    "only `cancelled` moves: every other unsatisfied conclusion is still a failure somebody must go fix");
});

test("#1007: an OLDER cancelled run beside a newer conclusion is still #902's case, and does not speak", () => {
  const superseded = [
    { id: 100, name: "gate", status: "completed", conclusion: "cancelled" },
    { id: 200, name: "gate", status: "completed", conclusion: "success" },
  ];
  assert.deepEqual(checkReasons(pr, ["gate"], superseded), []);
});

test("#1009 ACCEPTANCE: a required context with no run, while something else is UNFINISHED, is a WAIT", () => {
  const reasons = checkReasons(pr, ["gate"], LIVE_SHAPE);
  const joined = reasons.join("\n");
  assert.match(joined, /STILL RUNNING:.*\bgate\b/,
    `the waiting context must be named in the WAIT: got ${JSON.stringify(reasons)}`);
  assert.match(joined, /no run has reported it yet/,
    "and annotated, so nobody mistakes it for a job that is actually executing");
  assert.doesNotMatch(joined, /NEVER RAN/,
    "this is the whole row: a healthy mid-run pull request must not be reported as an absence. `gate` "
    + "needs six other jobs, so this is the NORMAL state for most of every run");
  assert.match(joined, /ask again/, "and the remedy must be the waiting one, not the investigating one");
});

test("#1009: a required context with no run while every other run has CONCLUDED is still an ABSENCE", () => {
  const reasons = checkReasons(pr, ["gate"], [
    { id: 1, name: "changed", status: "completed", conclusion: "success" },
    { id: 2, name: "ts / run", status: "completed", conclusion: "success" },
  ]);
  const joined = reasons.join("\n");
  assert.match(joined, /REQUIRED CONTEXT NEVER RAN: gate/, "a genuine absence keeps its sentence");
  assert.match(joined, /removed, renamed, or/,
    "and now says WHY it is not 'not yet' -- every other run concluded, so waiting is not the remedy");
  assert.doesNotMatch(joined, /STILL RUNNING/, "with nothing running, there is nothing to wait for");
});

test("#1009: the #148 case is untouched — no runs at all is neither of the two never-rans", () => {
  const reasons = checkReasons(pr, ["gate"], []);
  assert.equal(reasons.length, 1);
  assert.match(reasons[0], /NO CHECK RUNS EXIST/);
  assert.doesNotMatch(reasons[0], /STILL RUNNING|NEVER RAN/,
    "nothing has tested this code at all, which is a third thing and already has its own sentence");
});

test("#1009: a SUPERSEDED run counts as unfinished — the replacement has not reported either", () => {
  const joined = checkReasons(pr, ["gate"], [
    { id: 1, name: "ts / run", status: "completed", conclusion: "cancelled" },
  ]).join("\n");
  assert.match(joined, /STILL RUNNING:.*\bgate\b/, "the missing required context waits on the replacement");
  assert.doesNotMatch(joined, /NEVER RAN/, "a cancelled sibling is not 'everything concluded'");
});

test("#1009: the waiting sentence CLASSIFIES as STILL_RUNNING, not UNCLASSIFIED", () => {
  const waiting = checkReasons(pr, ["gate"], LIVE_SHAPE)[0];
  assert.equal(reasonKind(waiting), "STILL_RUNNING",
    `the waiting reason classified as ${reasonKind(waiting)}; a new prefix needs a new REASON_KINDS entry `
    + "and the miss is silent");
  const absence = checkReasons(pr, ["gate"], [
    { id: 1, name: "ts", status: "completed", conclusion: "success" }]).join("\n");
  assert.equal(reasonKind(absence), "MISSING_REQUIRED_CONTEXT",
    "and the genuine absence keeps its own kind, or the two are indistinguishable in the log too");
});

test("#1101: NO test file imports another test file — the cause, not the symptom", () => {
  const files = tracked("src/**/*.test.ts");
  assert.ok(files.length > 200,
    `only ${files.length} tracked test files -- the ls-files scan is broken, not the tree clean`);
  const offenders = files
    .flatMap((file) => testFileImportsIn(readFileSync(join(REPO, file), "utf8"))
      .map((spec) => `${file} -> ${spec}`));
  assert.deepEqual(offenders, [],
    "these import a TEST file, so its tests run again inside the importer and every count that file "
    + "reports is inflated:\n  " + offenders.join("\n  ")
    + "\nPut the shared value in a plain module beside the tests -- `check-run-fixtures.ts` is the one "
    + "this row created, and `leak-patterns.ts` the pattern it follows.");

  const control = 'import { X } from "./other.test.ts";\nimport { Y } from "./plain.ts";\n';
  assert.deepEqual(testFileImportsIn(control), ["./other.test.ts"],
    "the predicate must FIND a test-file import and must not flag a plain one -- otherwise the sweep "
    + "above is empty by construction rather than because the tree is clean");
});

test("#1101: this file's reported test count equals what it declares", () => {
  const file = fileURLToPath(new URL("../workflow-runs/workflow-run-liveness.test.ts", import.meta.url));
  const declared = readFileSync(file, "utf8").split("\n")
    .filter((line) => line.startsWith("test(")).length;
  const { NODE_TEST_CONTEXT, ...environment } = process.env;
  void NODE_TEST_CONTEXT;
  const run = spawnSync(process.execPath,
    ["--test", "--test-reporter=tap", file],
    { encoding: "utf8", env: environment });
  const reported = /^# tests (\d+)$/m.exec(`${run.stdout}${run.stderr}`);
  assert.ok(reported, `could not read a TAP test count from the run:\n${run.stdout.slice(0, 300)}${run.stderr.slice(0, 300)}`);
  assert.equal(Number(reported[1]), declared,
    `workflow-run-liveness.test.ts declares ${declared} tests and reports ${reported[1]}. A gap means it is running somebody `
    + "else's -- which is what importing a `.test.ts` does");
});
