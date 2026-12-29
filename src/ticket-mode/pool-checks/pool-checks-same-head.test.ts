/**
 * HEY-583: a check that fails after the board has answered a head, and a run a newer one replaced. The rollups are read through the real GitHub plugin, over the check runs of the incident
 * (a11ign/screenreader-worker #272 at 70fce42a), and `answerChecks` runs over what it reads.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { feedbackWith, URL } from "../../../plugins/github/pulls/pull-feedback-fixture.ts";
import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { testEach } from "../../lib/test-each.ts";
import type { PullFeedback } from "../../plugins/contracts/code-host.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import type { CheckHead } from "../board-view/view-types-and-filters.ts";
import { captureStderr } from "../pool/fixtures/run-setup-fixture.test.support.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { answerChecks } from "./pool-checks.ts";
import type { RunSpec, StartedAt } from "./pool-checks-same-head.types.ts";

const HEAD = "70fce42a".padEnd(40, "0");
const OLDER_RUN = 52_522_393_990;
const NEWER_RUN = 52_523_011_029;
const BOARD = "x-scheduler[bot]";

const at = (time: string): number => Date.parse(`2026-12-29T${time}Z`);

const jobUrl = (run: number, job: number): string => `https://github.com/a11ign/screenreader-worker/actions/runs/${run}/job/${job}`;

/** A check run of the incident: `name`, its workflow run and job (`ids`), when it concluded or started (`time`), its `conclusion`, null while queued or going, and its `status` meanwhile. Only `gate` is required. */
const run = ({ name, ids, time, conclusion, status = "COMPLETED" }: RunSpec) => ({
  __typename: "CheckRun", name, conclusion, status, startedAt: `2026-12-29T${time}Z`, completedAt: conclusion === null ? null : `2026-12-29T${time}Z`, detailsUrl: jobUrl(...ids), isRequired: name === "gate",
});

const failed = (name: RunSpec["name"], ids: RunSpec["ids"], time: string) => run({ name, ids, time, conclusion: "FAILURE" });

const cancelled = (name: RunSpec["name"], ids: RunSpec["ids"], time: string) => run({ name, ids, time, conclusion: "CANCELLED" });

const unfinished = (name: RunSpec["name"], ids: RunSpec["ids"], { time, status }: StartedAt) => run({ name, ids, time, status, conclusion: null });

const EARLIER_CANCELLED = [cancelled("browser-tests", [52_521_982_422, 1], "12:38:34"), cancelled("gate", [52_521_982_422, 2], "12:38:34")];
const FIRST_FAILURE = [failed("browser-tests", [OLDER_RUN, 3], "12:42:14"), failed("gate", [OLDER_RUN, 4], "12:42:38")];
const NEWER_CANCELLED = [cancelled("browser-tests", [NEWER_RUN, 5], "12:43:21"), cancelled("gate", [NEWER_RUN, 6], "12:43:21")];
const SECOND_FAILURE = [failed("browser-tests", [OLDER_RUN, 7], "12:46:31"), failed("gate", [OLDER_RUN, 8], "12:46:39")];

/** 12:43:06: the older run has failed, and the newer run has its `browser-tests` going and no `gate` yet. */
const NEWER_GOING = [...EARLIER_CANCELLED, ...FIRST_FAILURE, unfinished("browser-tests", [NEWER_RUN, 5], { time: "12:42:53", status: "IN_PROGRESS" })];
/** 12:43:30: the board's rerun is going: the older run's `gate` is still the one shown. */
const RERUN_GOING = [...EARLIER_CANCELLED, failed("gate", [OLDER_RUN, 4], "12:42:38"), unfinished("browser-tests", [OLDER_RUN, 7], { time: "12:43:30", status: "IN_PROGRESS" }), ...NEWER_CANCELLED];
/** 12:46:40: the rerun has failed, in a run numbered below the cancelled one. */
const RERUN_FAILED = [...EARLIER_CANCELLED, ...SECOND_FAILURE, ...NEWER_CANCELLED];

const read = async (checks: unknown[]): Promise<PullFeedback> => present(await feedbackWith({ head: HEAD, checks }), "the feedback read of the rollup");

const RERUN_AT_12_43_06: CheckHead = { head: HEAD, step: "rerun", note: "Reran gate", rerun: { for: "code", at: at("12:43:06"), candidates: [{ test: "gate", check: "gate", run: jobUrl(OLDER_RUN, 4) }] } };
const ROUND_AT_12_43_17: CheckHead = { head: HEAD, step: "round", answeredTo: at("12:42:38") };

/** The pool over one pull request whose head's record starts as `known`, with a clock the test sets; each watch keeps the record the pass leaves, as the queue does. */
function world(known?: CheckHead) {
  const host = createFakeCodeHost();
  host.seedPull("netboxlabs/nbl-ui-netbox", 806, { head: HEAD });
  for (const job of [3, 4, 7, 8]) host.checksAndClaims.logs.set(jobUrl(OLDER_RUN, job), "FAIL  test/a.test.ts > a test\nError: Test timed out in 5000ms.");
  const clock = { at: at("12:43:06") };
  const context = { codeHost: host, settings: { stateDir: temporaryDirectory("same-head-") }, now: () => clock.at, flakes: { record: () => undefined, view: () => [] }, repliesRead: new Set<string>(), ownLogin: { value: BOARD } } as unknown as PoolContext;
  let heads: Readonly<Record<string, CheckHead>> = known === undefined ? {} : { [URL]: known };
  let rounds = 0;
  const watch = async (time: string, checks: unknown[]) => {
    clock.at = at(time);
    const entry = { ticket: { key: "A11-1120", description: "" }, paths: [], phase: "finished", startedAt: at("12:30:00"), outcome: { kind: "reviewed", prs: [{ repo: "nbl-ui-netbox", url: URL }] }, pullStates: { [URL]: "open" }, checkHeads: heads } as unknown as Entry;
    const answer = await answerChecks(context, entry, { open: [{ url: URL, read: await read(checks) }] });
    heads = answer.heads;
    if (answer.feedback !== null) rounds += 1;
    return answer;
  };
  const made = () => ({ reruns: host.checksAndClaims.reruns.length, rounds, logReads: host.calls.filter((call) => call.startsWith("readCheckLog")).length });
  return { host, context, watch, made, record: () => heads[URL] };
}

test("HEY-583: the replay of the incident ends in exactly one round after 12:46Z, however many watches follow", async () => {
  const { watch, made } = world(RERUN_AT_12_43_06);
  await watch("12:43:30", RERUN_GOING);
  assert.deepEqual(made(), { reruns: 0, rounds: 0, logReads: 0 }, "the rerun has not replaced the failure yet");
  const failed = await watch("12:46:40", RERUN_FAILED);
  assert.match(failed.feedback ?? "", /^browser-tests failed on the head commit of/u);
  for (const time of ["12:49:40", "12:52:40", "12:55:40", "13:40:00"]) await watch(time, RERUN_FAILED);
  assert.deepEqual([made().rounds, made().reruns], [1, 0]);
});

test("HEY-583: from the round the operator started at 12:43:17, the later failure is rerun once, and failing again gets exactly one round", async () => {
  const { watch, made, record } = world(ROUND_AT_12_43_17);
  await watch("12:46:40", RERUN_FAILED);
  assert.deepEqual([made().reruns, made().rounds, record()?.step], [1, 0, "rerun"]);
  const again = [...EARLIER_CANCELLED, failed("browser-tests", [OLDER_RUN, 7], "12:55:00"), failed("gate", [OLDER_RUN, 8], "12:55:05"), ...NEWER_CANCELLED];
  for (const time of ["12:55:10", "12:58:10", "13:01:10"]) await watch(time, again);
  assert.deepEqual([made().reruns, made().rounds, record()?.step, record()?.answeredTo, record()?.reruns], [1, 1, "round", at("12:55:05"), 1]);
});

test("HEY-583: at 12:43:06 the newer run is going, so the older failure is neither rerun nor briefed and no log is read", async () => {
  const { host, watch, made, record } = world();
  host.checksAndClaims.runsInProgress = true;
  await watch("12:43:06", NEWER_GOING);
  await watch("12:46:00", NEWER_GOING);
  assert.deepEqual([made(), record()], [{ reruns: 0, rounds: 0, logReads: 0 }, undefined]);
  const asked = { detailsUrls: [jobUrl(OLDER_RUN, 4)], head: HEAD };
  assert.deepEqual(host.checksAndClaims.inProgressAsked, [asked, asked], "the host is asked about the failing runs at the head");
});

test("HEY-583: the failure held for a newer run is rerun once the head is quiet", async () => {
  const { host, watch, made } = world();
  host.checksAndClaims.runsInProgress = true;
  await watch("12:43:06", NEWER_GOING);
  host.checksAndClaims.runsInProgress = false;
  await watch("12:46:00", [...EARLIER_CANCELLED, ...FIRST_FAILURE, ...NEWER_CANCELLED]);
  assert.equal(made().reruns, 1);
});

test("HEY-583: a run that hangs holds the failure for 45 minutes and no longer", async () => {
  const { host, watch, made } = world();
  host.checksAndClaims.runsInProgress = true;
  await watch("13:27:00", NEWER_GOING);
  assert.equal(made().reruns, 0);
  await watch("13:28:00", NEWER_GOING);
  assert.equal(made().reruns, 1);
});

testEach("HEY-583: only cancelled runs, with a newer gate queued, running or not created yet, are neither rerun nor a round", [
  { name: "queued", newer: [unfinished("gate", [NEWER_RUN, 6], { time: "12:42:44", status: "QUEUED" })] },
  { name: "running", newer: [unfinished("gate", [NEWER_RUN, 6], { time: "12:42:53", status: "IN_PROGRESS" })] },
  { name: "not created yet", newer: [] },
], async ({ newer }) => {
  const { host, watch, made } = world();
  host.checksAndClaims.runsInProgress = true;
  await watch("12:43:00", [...EARLIER_CANCELLED, ...newer]);
  host.checksAndClaims.runsInProgress = false;
  await watch("12:43:30", [...EARLIER_CANCELLED, ...newer]);
  assert.deepEqual(made(), { reruns: 0, rounds: 0, logReads: 0 });
});

test("HEY-583: a commit status names no workflow run, so a newer run never holds it", async () => {
  const { host, watch, made } = world();
  host.checksAndClaims.runsInProgress = true;
  await watch("12:43:00", [{ __typename: "StatusContext", context: "gate", state: "FAILURE", createdAt: "2026-12-29T12:42:00Z", isRequired: true }]);
  assert.deepEqual([host.checksAndClaims.inProgressAsked, made().rounds], [[], 1]);
});

test("HEY-583: a red check the board does not count is not asked about", async () => {
  const { host, watch } = world();
  host.checksAndClaims.runsInProgress = true;
  const status = { __typename: "StatusContext", context: "gate", state: "FAILURE", createdAt: "2026-12-29T12:42:00Z", isRequired: true };
  await watch("12:43:00", [status, failed("browser-tests", [OLDER_RUN, 3], "12:42:14")]);
  assert.deepEqual(host.checksAndClaims.inProgressAsked, []);
});

test("HEY-583: a named overrun that went green keeps its overrun", async () => {
  const rerun = { for: "code", at: at("12:30:00"), candidates: [], overrun: { stage: "reran", checks: [] } } as const;
  const { watch, record } = world({ head: HEAD, step: "named", note: "a person decides", rerun });
  await watch("12:44:00", []);
  assert.deepEqual(record(), { head: HEAD, step: "named", rerun });
});

test("HEY-583: a pull request held as red on main keeps its record while a newer run is going", async () => {
  const held: CheckHead = { head: HEAD, step: "not-ours", note: "gate is red on main", notOurs: { gate: null } };
  const { host, watch, record } = world(held);
  host.checksAndClaims.runsInProgress = true;
  await watch("12:43:06", NEWER_GOING);
  assert.deepEqual(record(), held);
});

test("HEY-583: replies are not marked read while a newer run is going, and each round at a head has its own read", async () => {
  const { host, context, watch, made, record } = world(ROUND_AT_12_43_17);
  host.checksAndClaims.runsInProgress = true;
  await watch("12:43:06", NEWER_GOING);
  assert.equal(context.repliesRead.size, 0);
  host.checksAndClaims.runsInProgress = false;
  await watch("12:44:00", [...FIRST_FAILURE]);
  await watch("12:46:40", RERUN_FAILED);
  await watch("12:56:00", [failed("browser-tests", [OLDER_RUN, 7], "12:55:00"), failed("gate", [OLDER_RUN, 8], "12:55:05")]);
  assert.equal(record()?.step, "round", "the second round");
  present(host.pullAt(URL), "the pull request").replies = [{ author: BOARD, at: at("12:57:00"), url: `${URL}#issuecomment-1`, text: "This failure is unrelated to my change." }];
  await watch("12:58:00", [failed("browser-tests", [OLDER_RUN, 7], "12:55:00"), failed("gate", [OLDER_RUN, 8], "12:55:05")]);
  assert.deepEqual([record()?.step, record()?.rerun?.for, record()?.reruns, made().reruns], ["rerun", "reply", 2, 2]);
});

test("HEY-583: once a round's replies are read, the host is not asked again whether a newer run is going", async () => {
  const { host, watch } = world(ROUND_AT_12_43_17);
  const failure = [...FIRST_FAILURE];
  await watch("12:44:00", failure);
  await watch("12:47:00", failure);
  assert.equal(host.checksAndClaims.inProgressAsked.length, 1);
});

test("HEY-583: a named failure that went green keeps what it answered, so a later one is new", async () => {
  const named: CheckHead = { head: HEAD, step: "named", note: "a person decides", redAgain: ["gate"], answeredTo: at("12:42:38"), reruns: 1 };
  const { watch, record, made } = world(named);
  await watch("12:44:00", [unfinished("gate", [OLDER_RUN, 8], { time: "12:43:30", status: "IN_PROGRESS" })]);
  assert.deepEqual(record(), { head: HEAD, step: "named", redAgain: ["gate"], answeredTo: at("12:42:38"), reruns: 1 });
  await watch("12:46:40", RERUN_FAILED);
  assert.deepEqual([made().reruns, record()?.step, record()?.reruns], [1, "rerun", 2]);
});

test("HEY-583: a head held as red elsewhere after a rerun keeps the rerun count, and says its note once", async () => {
  const known: CheckHead = { head: HEAD, step: "rerun", note: "Reran gate", reruns: 2, redAgain: ["gate"] };
  const onMain = async () => ({ names: new Set(["browser-tests", "gate"]), onMain: new Set(["browser-tests"]), mainPassing: null, mainPending: null, mainBranch: "main" });
  const entry = { ticket: { key: "A11-1120", description: "" }, paths: [], phase: "finished", pullStates: { [URL]: "open" }, checkHeads: { [URL]: known } } as unknown as Entry;
  const context = { codeHost: createFakeCodeHost(), settings: { stateDir: temporaryDirectory("same-head-") }, now: () => at("12:46:40"), repliesRead: new Set<string>() } as unknown as PoolContext;
  const first = await answerChecks(context, entry, { open: [{ url: URL, read: await read(RERUN_FAILED) }], foreign: onMain });
  assert.deepEqual([first.heads[URL]?.step, first.heads[URL]?.reruns], ["not-ours", 2]);
  const said = await captureStderr(async () => { await answerChecks(context, { ...entry, checkHeads: first.heads } as Entry, { open: [{ url: URL, read: await read(RERUN_FAILED) }], foreign: onMain }); });
  assert.deepEqual(said, []);
});
