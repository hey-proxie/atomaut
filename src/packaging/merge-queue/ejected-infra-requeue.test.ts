// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the reads and the arm are the fake code host's rows (A11-160, step 6); the two reads whose answer core still parses (the queue's timeline and the open pull requests) are a `run` that answers from fixtures; nothing here spawns `gh`

import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { emptyCanaryState, machineryFlagOn, STANDARD_MACHINERY_SIGNALS } from "../../org-health/fleet-build-readings.ts";
import { machineryValues, withMachineryFlag } from "../../org-health.ts";
import { MACHINERY_SIGNALS } from "../../org-health/hold-and-rerun-readings.ts";
import { FLAG_REGISTRY } from "../../flags/machinery-flag.ts";
import { REENQUEUE_EJECTED_FLAG, REENQUEUE_INFRA_FLAG, jobFailuresOf, ownershipOfFailure, requeueEjected, type EjectionEvidence } from "../../work-gate/causes/pr-ejected.ts";
import { readArmingOf } from "../../work-gate/tick/tick-decisions-and-flags.ts";
import { type ArmingPort } from "../../work-gate/vocabulary.ts";
import type { PostedComment, RequeueWorld } from "./ejected-infra-requeue.types.ts";
import yaml from "yaml";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";

afterEach(() => forgetActivation());

const HOME = "a11ign/agent-org";
const NUMBER = 1639;
const NOW = Date.parse("2026-10-16T17:10:00Z");
const REMOVED_AT = "2026-10-16T17:04:30Z";
const INSTALL_STEP = "Install the dev dependencies the program imports types from (typescript, @types/node, yaml)";

const INFRA_ON = withMachineryFlag(emptyCanaryState(), { name: REENQUEUE_INFRA_FLAG, on: true });
const EJECTED_ONLY_ON = withMachineryFlag(emptyCanaryState(), { name: REENQUEUE_EJECTED_FLAG, on: true });
const BOTH_ON = withMachineryFlag(INFRA_ON, { name: REENQUEUE_EJECTED_FLAG, on: true });
const OFF = emptyCanaryState();

const row = (job: string, step: string, line: string) => `${job}\t${step}\t2026-10-16T17:02:05.2013948Z ${line}`;
const ROLL_UP = row("gate", "The suite, the typecheck, the changeset check and the release dry run all succeeded", "##[error]a job reported 'failure', not success");

/**
 * The install failure of a real run: the signature lines come first, then the log pointer and the exit line, so the error line is not the last one.
 * @param signature the `npm error` lines that name the failure
 * @param step the name of the install step
 */
const installFailure = (signature: string[] = ["npm error code ECONNRESET", "npm error syscall read", "npm error errno -104", "npm error network read ECONNRESET"], step = INSTALL_STEP) => {
  const job = "typecheck";
  return [
    ...signature.map((line) => row(job, step, line)),
    row(job, step, "npm error network This is a problem related to network connectivity."),
    row(job, step, "npm error A complete log of this run can be found in: /home/runner/.npm/_logs/2026-10-16T17_02_00_000Z-debug-0.log"),
    row(job, step, "##[error]Process completed with exit code 152."),
    ROLL_UP,
  ].join("\n");
};

/**
 * A test job failing in the file its TAP location names.
 * @param file the file the failing test's location names
 */
const testFailure = (file: string) => [
  row("ts", "Test", "not ok 812 - a test that fails"),
  row("ts", "Test", "  ---"),
  row("ts", "Test", `  location: '/home/runner/work/agent-org/agent-org/${file}:50:1'`),
  ROLL_UP,
].join("\n");

const NETWORK_LOG = installFailure();
const REGISTRY_LOG = installFailure(["npm error code E503", "npm error 503 Service Unavailable - GET https://registry.npmjs.org/yaml"]);
const NO_SIGNATURE_LOG = installFailure(["npm error code E404", "npm error 404 Not Found - GET https://registry.npmjs.org/no-such-package"]);
const NETWORK_OUTSIDE_INSTALL_LOG = [row("ts", "Test", "not ok 3 - fetches the registry"), row("ts", "Test", "  error: read ECONNRESET"), ROLL_UP].join("\n");

const QUEUE_EVENTS = (entries: number) => Array.from({ length: entries }, (_, at) => [
  { __typename: "AddedToMergeQueueEvent", createdAt: `2026-10-16T16:${10 + at * 20}:00Z` },
  { __typename: "RemovedFromMergeQueueEvent", createdAt: at === entries - 1 ? REMOVED_AT : `2026-10-16T16:${30 + at * 20}:00Z`, reason: "failed_checks" },
]).flat();

const facts = (ejectedNetwork: number[] | null) => ({ claimRefusals: [], unread: [], deferredWakes: 0, unarmed: [], releaseRuns: null, ejectedNetwork });

const RED_AFTER = [{ head_branch: "gh-readonly-queue/main/pr-1700-ddd", conclusion: "failure", created_at: "2026-10-16T17:06:00Z" }];

const prOf = (changed: string[] = ["src/unrelated.ts"]) => ({
  number: NUMBER, isDraft: false, labels: [], reviewDecision: "APPROVED", headRefOid: "deadbeef", body: "Closes: none -- test", files: changed.map((path) => ({ path })), changedFiles: changed.length, comments: [],
  statusCheckRollup: [{ name: "gate", status: "COMPLETED", conclusion: "SUCCESS" }],
});

function assertStaysTheOwners(state: ReturnType<typeof emptyCanaryState>): void {
  const kept = tick({}, state);
  assert.deepEqual(kept.arming.ejections.keys().toArray(), [NUMBER]);
  assert.deepEqual(armCalls(kept.gh), []);
  assert.deepEqual(kept.port.comments, []);
}

/**
 * Runs the gate's arming read over one pull request in the world. With only the infra flag on, a non-network ejection is left silently as today, so a test that needs the decider to speak turns both flags on.
 * @param world what the test sets up: the run log, the changed files, the queue's entries, the groups, or an arm refusal
 * @param state the machinery flags in force for the read
 */
function tick(world: RequeueWorld = {}, state: ReturnType<typeof emptyCanaryState> = INFRA_ON) {
  const gh = seeded(world);
  const port = fakePort();
  const said: string[] = [];
  const arming = readArmingOf([prOf(world.changed)], ["gate"], { scope: HOME, run: gh.run, portFor: port.portFor, env: {}, log: (line) => { said.push(line); }, state, now: NOW });
  assert.ok(arming !== null, "the stubbed reads answer");
  return { arming, gh, port, said: said.join("") };
}

function fakePort() {
  const comments: PostedComment[] = [];
  const portFor = (): ArmingPort => ({
    armMerge() { throw new Error("the code-host port's arm runs arm-pr, which refuses an ejected PR: the re-queue must not go through it"); },
    postDecision(_ref, decision) { comments.push({ kind: decision.kind, text: decision.text }); return "1"; },
  });
  return { portFor, comments };
}

/**
 * The world: the pull request in the fake code host (its arm takes unless `armRefused`), the merge-group runs and the failed run's log it holds, and a `run` for the two reads core still parses itself, whose arguments the code host builds: the pull request's queue timeline and the open pull requests as the armed rule reads them. `armed` lists the arms the code host was asked for.
 * The queue's newest group is red by default: a green one would answer whether main is fixed, and a dropped connection broke nothing on main.
 * @param world the test's settings for the world, as `tick` takes them
 */
function seeded(world: RequeueWorld = {}) {
  const host = createFakeCodeHost();
  const held = host.rowsWorld;
  held.pulls.set(NUMBER, { number: NUMBER, body: "Closes: none -- test", headRefName: "agent/some-slug", labels: [], isDraft: false, armed: false, merged: false, mergedAt: null, createdAt: "t", comments: [], armTakes: world.armRefused !== true });
  held.gate.mergeGroupRuns = [{ id: 38936509518, head_branch: `gh-readonly-queue/main/pr-${NUMBER}-ccc`, conclusion: "failure", created_at: "2026-10-16T17:02:00Z" }, ...(world.groups ?? RED_AFTER)] as typeof held.gate.mergeGroupRuns;
  held.ci.logs.set("38936509518", world.log ?? NETWORK_LOG);
  substituteCodeHost(host);
  const run = (commandArguments: string[]): string => {
    if (commandArguments[0] === "fake-ejection-query") return JSON.stringify({ mergeQueueEntry: null, timelineItems: { nodes: [{ __typename: "PullRequestCommit" }, ...QUEUE_EVENTS(world.entries ?? 1)] } });
    if (commandArguments[0] === "fake-open-pull-nodes") return JSON.stringify(host.rows!.readOpenPullNodes({ repo: commandArguments[1] }));
    throw new Error(`no gh: ${commandArguments.join(" ").slice(0, 120)}`);
  };
  return { run, host, get armed() { return held.calls.filter((call) => call.startsWith("armPullAuto ")); } };
}

const armCalls = (gh: ReturnType<typeof seeded>) => gh.armed;

test("an install step that ends `npm error code ECONNRESET` is re-queued once by the gate, and no owner is woken", () => {
  const { arming, gh, port, said } = tick();
  assert.equal(arming.ejections.size, 0, "it left the ejected set: nobody is told to fix what is not theirs");
  assert.deepEqual(arming.networkNotRequeued, [], "and the detector has nothing to say");
  assert.deepEqual(armCalls(gh), [`armPullAuto ${HOME}#${NUMBER}`], "armed once, by the gate, through the code host");
  assert.deepEqual(port.comments.map((c) => c.kind), ["pr-ejected-requeued"]);
  assert.match(port.comments[0].text, /install step of `typecheck` failed on the network or the registry \(npm error code ECONNRESET\)/);
  assert.match(port.comments[0].text, /flag `queue\.reenqueueInfra`/);
  assert.match(said, /pr-ejected-requeued: re-armed #1639 -- the install step of `typecheck`/);
});

test("a registry 5xx in the install step is infrastructure too, and a registry 404 is not", () => {
  assert.equal(tick({ log: REGISTRY_LOG }).arming.ejections.size, 0, "503 Service Unavailable: re-queued");
  const missing = tick({ log: NO_SIGNATURE_LOG });
  assert.equal(missing.arming.ejections.size, 1, "404 Not Found is the package's own fault, not the registry's blip");
  assert.deepEqual(armCalls(missing.gh), []);
});

test("CONTROL: the same ejection with the flag off, or with only the older flag on, stays the owner's", () => {
  for (const state of [OFF, EJECTED_ONLY_ON]) assertStaysTheOwners(state);
});

test("the same log on a head the gate already re-queued once is NOT re-queued, and the detector names it with the error line", () => {
  const second = tick({ entries: 2 });
  assert.deepEqual(second.arming.ejections.keys().toArray(), [NUMBER], "the second failed_checks on this head is the owner's");
  assert.deepEqual(armCalls(second.gh), []);
  assert.deepEqual(second.arming.networkNotRequeued.map(({ number, at, line }) => ({ number, at, line })), [{ number: NUMBER, at: Date.parse(REMOVED_AT), line: "npm error code ECONNRESET" }]);
  assert.match(second.said, /ejected-network-not-requeued: #1639 .*\(npm error code ECONNRESET\).*gate re-queues once/);
  assert.equal(tick({ entries: 1 }).arming.ejections.size, 0);
});

test("a log that names a file in the pull request's diff is still the owner's, even beside a network failure", () => {
  const own = tick({ log: testFailure("src/work-gate/causes/pr-ejected.ts"), changed: ["src/work-gate/causes/pr-ejected.ts"] });
  assert.deepEqual(own.arming.ejections.keys().toArray(), [NUMBER]);
  assert.deepEqual(armCalls(own.gh), []);
  assert.deepEqual(own.arming.networkNotRequeued, [], "not a network failure, so not the detector's");
  const mixed = tick({ log: `${installFailure()}\n${testFailure("src/ci/ci-failure-class.ts")}`, changed: ["src/ci/ci-failure-class.ts"] });
  assert.deepEqual(mixed.arming.ejections.keys().toArray(), [NUMBER]);
  assert.deepEqual(armCalls(mixed.gh), []);
  const outside = tick({ log: `${installFailure()}\n${testFailure("src/ci/ci-failure-class.ts")}`, changed: ["README.md"] });
  assert.deepEqual(armCalls(outside.gh), [], "...but the file-naming job is not the network's");
  assert.equal(tick({ changed: ["README.md"] }).arming.ejections.size, 0);
});

test("a log with no recognised signature is still `unknown`, and a network word outside an install step is not infrastructure", () => {
  const none = tick({ log: NO_SIGNATURE_LOG }, BOTH_ON);
  assert.equal(none.arming.ejections.size, 1);
  assert.match(none.said, /names no file the failure is in/);
  assert.deepEqual(none.arming.networkNotRequeued, []);
  const failures = jobFailuresOf(NETWORK_OUTSIDE_INSTALL_LOG);
  assert.equal(failures.some((failure) => failure.network !== undefined), false, "ECONNRESET in the Test step: a test that fetches, not an install");
  const test = tick({ log: NETWORK_OUTSIDE_INSTALL_LOG });
  assert.equal(test.arming.ejections.size, 1);
  assert.deepEqual(armCalls(test.gh), []);
  assert.equal(jobFailuresOf(installFailure()).find((failure) => failure.job === "typecheck")?.network, "npm error code ECONNRESET");
  assert.equal(jobFailuresOf(installFailure(undefined, "Run the suite")).some((failure) => failure.network !== undefined), false, "the same lines under a step that is not an install");
});

test("with the flag OFF the decider reads nothing and writes nothing; the detector still counts, from the log the tick already holds", () => {
  const evidence = new Map<number, EjectionEvidence>([[NUMBER, { failedEntries: 1, log: NETWORK_LOG, runs: RED_AFTER }]]);
  const calls: string[][] = [];
  const armed = seeded();
  const port = fakePort();
  const outcome = requeueEjected(new Map([[NUMBER, { removedAt: REMOVED_AT, runId: 1, failingTests: null }]]), {
    prs: [prOf()], scope: HOME, run: (commandArguments) => { calls.push(commandArguments); throw new Error("the decider asked gh while the flag is off"); }, portFor: port.portFor, state: OFF, now: NOW, log: () => {}, evidence,
  });
  assert.deepEqual(calls, [], "no read, no arm");
  assert.deepEqual(armed.armed, [], "and the code host was asked to arm nothing");
  assert.deepEqual(port.comments, [], "no record");
  assert.equal(outcome.remaining.size, 1, "the ejection comes back whole");
  assert.deepEqual([outcome.requeued, outcome.stranded], [[], []]);
  assert.equal(outcome.networkNotRequeued.length, 1, "the detector's reading: this one is the owner's although the install lost its connection");
  assert.equal(outcome.networkNotRequeued[0].line, "npm error code ECONNRESET");
  const on = requeueEjected(new Map([[NUMBER, { removedAt: REMOVED_AT, runId: 1, failingTests: null }]]), {
    prs: [prOf()], scope: HOME, run: seeded().run, portFor: fakePort().portFor, state: INFRA_ON, now: NOW, log: () => {}, evidence,
  });
  assert.deepEqual(on.requeued, [NUMBER]);
  assert.deepEqual(on.networkNotRequeued, []);
});

test("an arm that does not read back as armed is the owner's AND is counted by the detector", () => {
  const refused = tick({ armRefused: true });
  assert.equal(refused.arming.ejections.size, 1);
  assert.deepEqual(refused.port.comments, [], "no record of a re-queue that did not land, and the stranding clock (15 min) has not run: it is 5 minutes on");
  assert.equal(refused.arming.networkNotRequeued.length, 1);
  assert.match(refused.said, /does not read as armed/);
});

test("ownershipOfFailure: infrastructure needs EVERY failing job to be an install on the network, and own outranks it", () => {
  const network = { job: "typecheck", file: null, network: "npm error code ECONNRESET" };
  const infra = ownershipOfFailure({ failures: [network], changed: ["a.ts"] });
  assert.deepEqual([infra.kind, infra.line], ["infrastructure", "npm error code ECONNRESET"]);
  assert.equal(ownershipOfFailure({ failures: [network, { job: "ts", file: null }], changed: ["a.ts"] }).kind, "unknown", "one job with no signature keeps the whole unknown");
  assert.equal(ownershipOfFailure({ failures: [network, { job: "ts", file: "a.ts" }], changed: ["a.ts"] }).kind, "own");
  assert.equal(ownershipOfFailure({ failures: [network], changed: null }).kind, "unknown", "a diff that could not be listed whole proves nothing");
  assert.equal(ownershipOfFailure({ failures: [{ job: "typecheck", file: null }], changed: ["a.ts"] }).kind, "unknown");
});

test("the flag is registered, OFF when absent, and the signal is one the tick records and the canary may watch", () => {
  assert.ok(FLAG_REGISTRY.includes(REENQUEUE_INFRA_FLAG), "`machinery:flag on queue.reenqueueInfra` is accepted, not refused as a flag no module reads");
  assert.equal(REENQUEUE_INFRA_FLAG, "queue.reenqueueInfra");
  assert.equal(machineryFlagOn(emptyCanaryState(), REENQUEUE_INFRA_FLAG), false);
  assert.equal(machineryFlagOn(INFRA_ON, REENQUEUE_INFRA_FLAG), true);
  assert.equal(MACHINERY_SIGNALS.EJECTED_NETWORK_NOT_REQUEUED, "ejected-network-not-requeued");
  assert.ok(STANDARD_MACHINERY_SIGNALS.includes("ejected-network-not-requeued"));
});

test("ejected-network-not-requeued counts the removals in the tick's window, and is null (unread) when the arming read was refused", () => {
  const read = (ejectedNetwork: number[] | null) => machineryValues({ facts: facts(ejectedNetwork), since: NOW - 60_000, now: NOW, memo: {} }).values[MACHINERY_SIGNALS.EJECTED_NETWORK_NOT_REQUEUED];
  assert.equal(read([NOW - 30_000, NOW - 10_000]), 2);
  assert.equal(read([NOW - 3_600_000]), 0, "a removal from before the window was counted by the tick that held it");
  assert.equal(read([]), 0);
  assert.equal(read(null), null, "not read is not zero");
  assert.equal(machineryValues({ facts: { claimRefusals: [], unread: [], deferredWakes: 0, unarmed: [], releaseRuns: null }, since: NOW - 60_000, now: NOW, memo: {} }).values[MACHINERY_SIGNALS.EJECTED_NETWORK_NOT_REQUEUED], null, "a caller that passes none leaves it unread");
});

test("ci.yml retries every install's fetches, with the count named in the comment, and no job overrides it", () => {
  const text = readFileSync(new URL("../../../.github/workflows/ci.yml", import.meta.url), "utf8");
  const workflow = yaml.parse(text);
  const retries = workflow.env?.npm_config_fetch_retries;
  assert.equal(typeof retries, "number");
  assert.ok(retries > 2, "above npm's default of 2, or it changes nothing");
  assert.match(text, new RegExp(String.raw`RETRIES A FAILED FETCH ${retries} TIMES \(agent-org#1647\)`), "the comment names the same count the setting holds");
  for (const [name, job] of Object.entries<any>(workflow.jobs)) {
    assert.equal(job.env?.npm_config_fetch_retries, undefined, `job ${name} must not override the workflow's count`);
    assert.deepEqual((job.steps ?? []).filter((step: any) => step.env?.npm_config_fetch_retries !== undefined), [], `a step of ${name} must not override it`);
  }
  const installs = Object.values<any>(workflow.jobs).flatMap((job) => job.steps ?? []).filter((step: any) => /\b(npm install|pnpm install|npx pnpm)/.test(String(step.run ?? "")));
  assert.ok(installs.length >= 4, "this must not pass by finding no install step to cover");
});
