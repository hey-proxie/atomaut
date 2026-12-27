import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { emptyCanaryState, machineryFlagOn, STANDARD_MACHINERY_SIGNALS } from "../../org-health/fleet-build-readings.ts";
import { machineryValues, withMachineryFlag } from "../../org-health.ts";
import { MACHINERY_SIGNALS } from "../../org-health/hold-and-rerun-readings.ts";
import { FLAG_REGISTRY } from "../../flags/machinery-flag.ts";
import { REENQUEUE_INFRA_FLAG, ownershipOfFailure, requeueEjected, type EjectionEvidence } from "../../work-gate/causes/pr-ejected.ts";
import { type ArmingPort } from "../../work-gate/vocabulary.ts";
import type { PostedComment, RequeueWorld } from "./ejected-infra-requeue.types.ts";
import yaml from "yaml";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { QUIET_CANARY_FACTS } from "../../org-health.test.support.ts";

afterEach(() => forgetActivation());

const HOME = "a11ign/agent-org";
const NUMBER = 1639;
const NOW = Date.parse("2026-10-16T17:10:00Z");
const REMOVED_AT = "2026-10-16T17:04:30Z";
const INSTALL_STEP = "Install the dev dependencies the program imports types from (typescript, @types/node, yaml)";

const INFRA_ON = withMachineryFlag(emptyCanaryState(), { name: REENQUEUE_INFRA_FLAG, on: true });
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

const NETWORK_LOG = installFailure();
const QUEUE_EVENTS = (entries: number) => Array.from({ length: entries }, (_, at) => [
  { __typename: "AddedToMergeQueueEvent", createdAt: `2026-10-16T16:${10 + at * 20}:00Z` },
  { __typename: "RemovedFromMergeQueueEvent", createdAt: at === entries - 1 ? REMOVED_AT : `2026-10-16T16:${30 + at * 20}:00Z`, reason: "failed_checks" },
]).flat();

const facts = (ejectedNetwork: number[] | null) => ({ ...QUIET_CANARY_FACTS, ejectedNetwork });

const RED_AFTER = [{ head_branch: "gh-readonly-queue/main/pr-1700-ddd", conclusion: "failure", created_at: "2026-10-16T17:06:00Z" }];

const prOf = (changed: string[] = ["src/unrelated.ts"]) => ({
  number: NUMBER, isDraft: false, labels: [], reviewDecision: "APPROVED", headRefOid: "deadbeef", body: "Closes: none -- test", files: changed.map((path) => ({ path })), changedFiles: changed.length, comments: [],
  statusCheckRollup: [{ name: "gate", status: "COMPLETED", conclusion: "SUCCESS" }],
});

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
  assert.equal(machineryValues({ facts: { ...QUIET_CANARY_FACTS }, since: NOW - 60_000, now: NOW, memo: {} }).values[MACHINERY_SIGNALS.EJECTED_NETWORK_NOT_REQUEUED], null, "a caller that passes none leaves it unread");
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
