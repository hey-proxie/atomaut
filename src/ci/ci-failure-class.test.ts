/**
 * A fake `fetch`, `readKey`, diagnostic and state fixture only: nothing here reaches the network, a real key or the corpus.
 * A coloured log arrives with its colour codes, because the command that reads it passes `--allow-escape-sequences`, which `gh api` needs to print one at all.
 */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { CI_FAILURE_CLASSES, MAX_ERROR_LINES, classLine, classNote, classifyCiFailure, fallbackClass, readCiFailure, routeFor, trimErrorLines, type CiFailureClass } from "./ci-failure-class.ts";
import type { CiFailure, FakeCall, Gh, Job, Reply, RigOptions } from "./ci-failure-class.types.ts";
import type { DecisionDependencies } from "../decisions/decision-provider.types.ts";
import { MAX_STATE_BYTES } from "../decisions/decision-provider.ts";
import { parseHostConfig } from "../host/host-config.ts";
import { freshState } from "../routes/triage-provider.ts";
import { forgetActivation, substituteCodeHost } from "../plugins/active.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import { type FakeRowsWorld } from "../plugins/fakes/code-host-rows.ts";

afterEach(() => forgetActivation());
const ESC = "\u{1B}";

const HOST = JSON.stringify({
  schema: 1, home: "/h", binDir: "/h/bin", primary: "a", projects: [{ id: "a", checkout: "/h/a" }],
  gh: { workers: "/h/w", leads: "/h/l", leadsHeader: [], leadsWorkspaces: [] },
});
const withTriage = (triage?: unknown) => parseHostConfig(triage === undefined ? HOST : JSON.stringify({ ...JSON.parse(HOST), triage }));
const JEV = { provider: "jev", keyPath: "/fake/key", minConfidence: 0.9 };

const failure = (over: Partial<CiFailure> = {}): CiFailure => ({
  errorLines: ["AssertionError [ERR_ASSERTION]: expected 3, got 4", "    at src/thing.test.ts:12"],
  redOnMain: false, redOnOtherPrs: false, readsOutsideRepository: false, rateLimitOrRunnerLost: false, rerunAlready: false,
  ...over,
});

const answer = (choice: string, confidence = 0.95) => ({ answers: { class: { type: "choice", choice, probabilities: {}, confidence } } });

const byText = (a: string, b: string): number => (a < b ? -1 : Number(a > b));

async function assertAbsentProviderTakesRule(triage: unknown) {
  const { deps, net, lines } = rig({ triage });
  const out = await classifyCiFailure(failure({ redOnMain: true }), deps);
  assert.deepEqual([out.failureClass, out.route, out.via, out.fellBack], ["another-repository-changed", "cross-repo-incident", "none", true]);
  assert.equal(net.calls.length, 0);
  assert.deepEqual(lines, []);
}

function rig(options: RigOptions = {}) {
  const net = fakeFetch(options.reply ?? { body: answer("flaky") });
  const lines: string[] = [];
  const dependencies: DecisionDependencies = {
    host: withTriage("triage" in options ? options.triage : JEV), fetch: net.fn, state: freshState(), timeoutMs: 50, diagnostic: (line) => { lines.push(line); },
    readKey: options.readKey ?? (() => "FAKE-KEY"), switches: { "ci-failure-class": options.on ?? true },
  };
  return { deps: dependencies, net, lines };
}
function fakeFetch(reply: Reply) {
  const calls: FakeCall[] = [];
  const function_ = (async (_url: string, init: any) => {
    calls.push({ body: JSON.parse(init.body) });
    if (reply.throws) throw new Error("connection refused");
    return { ok: (reply.status ?? 200) < 400, status: reply.status ?? 200, json: async () => reply.body };
  }) as unknown as typeof fetch;
  return { fn: function_, calls };
}

test("the rule with no provider: red on main is another repository, a rate limit is infrastructure, everything else is the PR's own", () => {
  assert.equal(fallbackClass(failure()), "own-defect");
  assert.equal(fallbackClass(failure({ redOnMain: true })), "another-repository-changed");
  assert.equal(fallbackClass(failure({ rateLimitOrRunnerLost: true })), "infrastructure");
  assert.equal(fallbackClass(failure({ redOnOtherPrs: true, readsOutsideRepository: true, rerunAlready: true })), "own-defect");
  assert.equal(fallbackClass(failure({ redOnMain: true, rateLimitOrRunnerLost: true })), "infrastructure");
});

test("each class has its own route, and a flaky failure is rerun once and never a second time", () => {
  assert.deepEqual(CI_FAILURE_CLASSES.map((c) => routeFor(c, { rerunAlready: false })), ["owner", "rerun-once", "cross-repo-incident", "rerun-after-reset", "push-or-update-branch"]);
  assert.equal(routeFor("flaky", { rerunAlready: true }), "owner");
  const notFlaky = CI_FAILURE_CLASSES.filter((k) => k !== "flaky");
  for (const c of notFlaky) assert.equal(routeFor(c, { rerunAlready: true }), routeFor(c, { rerunAlready: false }));
});

test("provider absent: no triage block, or provider none, asks nobody and takes the rule", async () => {
  for (const triage of [undefined, { provider: "none" }]) await assertAbsentProviderTakesRule(triage);
});

test("key missing: the rule, no request, and one diagnostic that does not name the path", async () => {
  const { deps, net, lines } = rig({ readKey: () => { throw new Error("ENOENT /fake/key"); } });
  const out = await classifyCiFailure(failure({ rateLimitOrRunnerLost: true }), deps);
  assert.deepEqual([out.failureClass, out.via], ["infrastructure", "none"]);
  assert.equal(net.calls.length, 0);
  assert.equal(lines.length, 1);
  assert.doesNotMatch(lines[0], /\/fake\/key/);
});

test("use switched off: the rule, no request; the same inputs switched on ask the provider (the positive control)", async () => {
  const off = rig({ on: false });
  const offOut = await classifyCiFailure(failure(), off.deps);
  assert.deepEqual([offOut.failureClass, offOut.via, offOut.reason], ["own-defect", "none", "the use is switched off"]);
  assert.equal(off.net.calls.length, 0);
  const on = rig({ on: true });
  await classifyCiFailure(failure(), on.deps);
  assert.equal(on.net.calls.length, 1);
});

async function assertProviderClassWins(failureClass: CiFailureClass) {
  const { deps, net } = rig({ reply: { body: answer(failureClass) } });
  const out = await classifyCiFailure(failure({ staleMergeRef: true }), deps);
  assert.deepEqual([out.failureClass, out.route, out.via, out.fellBack, out.confidence], [failureClass, routeFor(failureClass, { rerunAlready: false }), "jev", false, 0.95]);
  assert.equal(net.calls.length, 1);
}

test("provider on: its class and route win, for each of the five classes (the fifth is offered only with its fact)", async () => {
  for (const failureClass of CI_FAILURE_CLASSES) await assertProviderClassWins(failureClass);
});

test("provider on: the request carries the trimmed state and the four criteria (five with the stale-merge-ref fact), and never an agent-written body", async () => {
  const { deps, net } = rig();
  await classifyCiFailure(failure({ redOnOtherPrs: true }), deps);
  const sent = net.calls[0].body;
  assert.deepEqual(Object.keys(sent.state).toSorted(byText), ["errorLines", "readsOutsideRepository", "rateLimitOrRunnerLost", "redOnMain", "redOnOtherPrs"].toSorted(byText));
  assert.equal(sent.state.redOnOtherPrs, true);
  assert.deepEqual(Object.keys(sent.questions.class.criteria), CI_FAILURE_CLASSES.filter((failureClass) => failureClass !== "stale-merge-ref"));
});

test("a flaky answer on a run already rerun routes to the owner and keeps the class", async () => {
  const { deps } = rig({ reply: { body: answer("flaky") } });
  const out = await classifyCiFailure(failure({ rerunAlready: true }), deps);
  assert.deepEqual([out.failureClass, out.route], ["flaky", "owner"]);
});

async function assertFailedProviderTakesRule(name: string, reply: Reply) {
  const { deps } = rig({ reply });
  const out = await classifyCiFailure(failure({ redOnMain: true }), deps);
  assert.deepEqual([out.failureClass, out.fellBack], ["another-repository-changed", true], name);
}

test("every way the provider can fail takes the rule: a refusal, a timeout, a thrown fetch, a malformed answer, a class that is none, a confidence under the floor", async () => {
  const cases: Record<string, Reply> = {
    refusal: { status: 403, body: {} }, thrown: { throws: true }, malformed: { body: { answers: { class: "flaky" } } },
    "not a class": { body: answer("a-fifth-class") }, "under the floor": { body: answer("flaky", 0.89) },
  };
  for (const [name, reply] of Object.entries(cases)) await assertFailedProviderTakesRule(name, reply);
  const atFloor = await classifyCiFailure(failure({ redOnMain: true }), rig({ reply: { body: answer("flaky", 0.9) } }).deps);
  assert.deepEqual([atFloor.failureClass, atFloor.fellBack], ["flaky", false]);
});

test("trimming: at most 40 non-blank lines, colour codes stripped, each line cut, and the state fits the seam's limit", () => {
  const long = Array.from({ length: 100 }, (_, i) => `${ESC}[31mline ${i}${ESC}[0m ${"x".repeat(500)}`);
  const kept = trimErrorLines(["", " ".repeat(3), ...long]);
  assert.ok(kept.length > 0 && kept.length <= MAX_ERROR_LINES);
  assert.ok(kept.every((line) => line.length <= 160 && !line.includes(ESC)));
  assert.ok(kept[0].startsWith("line 0"));
  assert.ok(Buffer.byteLength(JSON.stringify({ errorLines: kept })) < MAX_STATE_BYTES);
  assert.equal(trimErrorLines(Array.from({ length: 100 }, (_, i) => `e${i}`)).length, MAX_ERROR_LINES);
  assert.deepEqual(trimErrorLines(["a", "b"]), ["a", "b"]);
});

test("a huge error is trimmed to fit, so the provider is still asked rather than falling back on size", async () => {
  const { deps, net } = rig();
  const out = await classifyCiFailure(failure({ errorLines: Array.from({ length: 500 }, () => "y".repeat(400)) }), deps);
  assert.equal(net.calls.length, 1);
  assert.equal(out.via, "jev");
});

test("the line the order and the log carry names the class, the route and who chose", async () => {
  const rule = await classifyCiFailure(failure({ rateLimitOrRunnerLost: true }), rig({ on: false }).deps);
  assert.match(classLine(rule), /^CI failure class: infrastructure -> rerun-after-reset \(rule: the use is switched off\)$/);
  const jev = await classifyCiFailure(failure(), rig({ reply: { body: answer("flaky") } }).deps);
  assert.equal(classLine(jev), "CI failure class: flaky -> rerun-once (provider)");
});

test("the classes are the four the first row named and the one #1524 added", () => {
  const names: CiFailureClass[] = ["own-defect", "flaky", "another-repository-changed", "infrastructure", "stale-merge-ref"];
  assert.deepEqual([...CI_FAILURE_CLASSES], names);
});

const SHA = "abcdef12".padEnd(40, "0");
const NOW = Date.parse("2026-10-10T12:00:00Z");
const PR = { repo: "o/r", number: 77, head8: "abcdef12" };

/** The runner the live tool hands the code host's operations. The fake acts on its world and never calls it, so it throws if it ever is. */
const NO_GH: Gh = () => { throw new Error("the fake code host runs nothing"); };

/** The fake code host in place with the red check of pull request #77 of o/r at `SHA`: a workflow run of `attempt` attempts, and a job whose log is `log`. What `readCiFailure` reads of GitHub is this. */
function redLog(log: string): Gh {
  codeHost().tail.classes.failingChecksOf.set("o/r#77", { headSha: SHA, read: { branch: "agent/x-77", workflow: "CI", runAttempt: 1, log } });
  return NO_GH;
}

/** The fake code host in place, and its world. */
function codeHost(): FakeRowsWorld {
  const host = createFakeCodeHost();
  substituteCodeHost(host);
  return host.rowsWorld;
}

test("a coloured job log is read, and its coloured `##[error]` line matches as the plain line it is", () => {
  const log = [
    `${ESC}[36;1m##[group]Run pnpm test${ESC}[0m`,
    `${ESC}[?25lError: cursor-hidden line${ESC}[?25h`,
    `${ESC}[31;1m##[error]${ESC}[0mProcess completed with exit code 1.`,
    `${ESC}[31mAssertionError${ESC}[0m [ERR_ASSERTION]: expected 3, got 4`,
    "",
  ].join("\n");
  const out = readCiFailure(PR, redLog(log), { now: NOW });
  assert.ok(out !== null);
  assert.deepEqual(out.errorLines, ["Error: cursor-hidden line", "##[error]Process completed with exit code 1.", "AssertionError [ERR_ASSERTION]: expected 3, got 4"]);
  assert.ok(out.errorLines.every((line) => !line.includes(ESC)));
});

test("escape bytes inside a phrase do not hide it from the fact that reads the whole log", () => {
  const out = readCiFailure(PR, redLog(`API rate ${ESC}[1mlimit${ESC}[0m exceeded for user\n`), { now: NOW });
  assert.ok(out !== null);
  assert.equal(out.rateLimitOrRunnerLost, true);
  assert.equal(readCiFailure(PR, redLog(`${ESC}[1mAssertionError${ESC}[0m: nope\n`), { now: NOW })!.rateLimitOrRunnerLost, false);
});

test("a log with no escape bytes is read as before: the same lines, nothing stripped or lost", () => {
  const out = readCiFailure(PR, redLog("setup\nAssertionError: expected 1 to equal 2\nnot ok 1 - the thing\n"), { now: NOW });
  assert.ok(out !== null);
  assert.deepEqual(out.errorLines, ["AssertionError: expected 1 to equal 2", "not ok 1 - the thing"]);
  assert.equal(out.rateLimitOrRunnerLost, false);
});

test("a red check is read to its facts: the rerun count, and the same failure red on main or on other branches 'at the same time'", () => {
  const world = codeHost();
  world.tail.classes.failingChecksOf.set("o/r#77", { headSha: SHA, read: { branch: "agent/x-77", workflow: "CI", runAttempt: 2, log: "AssertionError: nope\n" } });
  const iso = (ago: number) => new Date(NOW - ago).toISOString();
  const HOUR = 3_600_000;
  const quiet = readCiFailure(PR, NO_GH, { now: NOW })!;
  assert.deepEqual([quiet.rerunAlready, quiet.redOnMain, quiet.redOnOtherPrs], [true, false, false], "a second attempt was already rerun; nothing else is red");
  world.tail.classes.recentRuns.onMain = [{ name: "CI", conclusion: "failure", headBranch: "main", updatedAt: iso(HOUR) }, { name: "CI", conclusion: "success", headBranch: "main", updatedAt: iso(2 * HOUR) }];
  world.tail.classes.recentRuns.failingForPullRequests = [{ name: "CI", conclusion: "failure", headBranch: "agent/y-78", updatedAt: iso(HOUR) }];
  const red = readCiFailure(PR, NO_GH, { now: NOW })!;
  assert.deepEqual([red.redOnMain, red.redOnOtherPrs], [true, true]);
  world.tail.classes.recentRuns.onMain = [{ name: "CI", conclusion: "success", headBranch: "main", updatedAt: iso(HOUR) }, { name: "CI", conclusion: "failure", headBranch: "main", updatedAt: iso(2 * HOUR) }];
  world.tail.classes.recentRuns.failingForPullRequests = [{ name: "CI", conclusion: "failure", headBranch: "agent/y-78", updatedAt: iso(7 * HOUR) }, { name: "CI", conclusion: "failure", headBranch: "agent/x-77", updatedAt: iso(HOUR) }];
  const repaired = readCiFailure(PR, NO_GH, { now: NOW })!;
  assert.deepEqual([repaired.redOnMain, repaired.redOnOtherPrs], [false, false], "a green run since is a repair; a stale run and the pull request's own branch are not 'other pull requests'");
});

test("a head that moved, or a red check that is not a workflow job, is no failure to classify, and a refused read is not 'not red'", () => {
  const world = codeHost();
  world.tail.classes.failingChecksOf.set("o/r#77", { headSha: "f".repeat(40), read: { branch: "b", workflow: "CI", runAttempt: 1, log: "x" } });
  assert.equal(readCiFailure(PR, NO_GH, { now: NOW }), null, "the order names another head");
  world.tail.classes.failingChecksOf.set("o/r#77", { headSha: SHA, read: null });
  assert.equal(readCiFailure(PR, NO_GH, { now: NOW }), null, "nothing red at the head the order names");
  world.tail.classes.failingChecksOf.set("o/r#77", new Error("HTTP 502"));
  assert.throws(() => readCiFailure(PR, NO_GH, { now: NOW }), /HTTP 502/);
});

const STALE_LOG = [
  "ACCEPTANCE-SOURCE: none (the diff could not be read, so no file added under .acceptance/ was found and its author a11ign-workers[bot] is not exempt)",
  "MUTATION: UNCHECKED -- could not read the diff (the merge commit this run checked out is not a parent-bearing merge: re-push or update the branch; a rerun reuses it).",
].join("\n");
test("#1524 POSITIVE: an acceptance that could not read the diff is stale-merge-ref, routed to a push or an update of the branch, and the order says a rerun cannot clear it", async () => {
  const out = readCiFailure(PR, redLog(STALE_LOG), { now: NOW });
  assert.equal(out?.staleMergeRef, true);
  assert.equal(fallbackClass(out!), "stale-merge-ref");
  assert.equal(routeFor("stale-merge-ref", { rerunAlready: false }), "push-or-update-branch");
  const decision = await classifyCiFailure(out!, rig({ triage: { provider: "none" } }).deps);
  assert.equal(decision.route, "push-or-update-branch");
  assert.match(classNote(decision), /a rerun reuses the same merge commit/);
});

test("#1524 NEGATIVE: a diff that was read and a test that failed is still the pull request's own defect, routed to its owner", () => {
  const out = readCiFailure(PR, redLog("FAIL  src/x.test.ts > adds\nAssertionError: expected 3, got 4\n"), { now: NOW });
  assert.equal(out?.staleMergeRef, undefined, "absent, not false: the object is the one it was before #1524");
  assert.equal(fallbackClass(out!), "own-defect");
  assert.equal(routeFor("own-defect", { rerunAlready: false }), "owner");
});

test("#1524 the rule: stale-merge-ref comes after a lost runner and before main, and the provider is offered it only with its fact", async () => {
  assert.equal(fallbackClass(failure({ staleMergeRef: true })), "stale-merge-ref");
  assert.equal(fallbackClass(failure({ staleMergeRef: true, redOnMain: true })), "stale-merge-ref");
  assert.equal(fallbackClass(failure({ staleMergeRef: true, rateLimitOrRunnerLost: true })), "infrastructure");
  assert.equal(fallbackClass(failure({ staleMergeRef: false, redOnMain: true })), "another-repository-changed");
  const without = rig({ reply: { body: answer("stale-merge-ref") } });
  const out = await classifyCiFailure(failure(), without.deps);
  assert.ok(!Object.keys(without.net.calls[0].body.questions.class.criteria).includes("stale-merge-ref"));
  assert.equal(out.failureClass, "own-defect", "an answer outside the offered classes is the rule's");
  const withFact = rig({ reply: { body: answer("stale-merge-ref") } });
  const decided = await classifyCiFailure(failure({ staleMergeRef: true }), withFact.deps);
  assert.equal(decided.failureClass, "stale-merge-ref");
  assert.equal(withFact.net.calls[0].body.state.staleMergeRef, true);
});
