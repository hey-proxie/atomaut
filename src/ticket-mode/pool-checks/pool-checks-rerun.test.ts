import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { shapeOf } from "../../monitoring/own-journal/rules.ts";
import type { PullFeedback } from "../../plugins/contracts/code-host.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import type { CheckHead } from "../board-view/view-types-and-filters.ts";
import { jobFailureOf } from "../check-failures/job-failure.ts";
import { captureStderr } from "../pool/fixtures/run-setup-fixture.test.support.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { failedTestOf, hasSaidUnrelated, isCallingUnrelated } from "../pr-state-machine/failure-words.ts";
import { flakesView } from "../pull-reading/flakes.ts";
import type { Flake } from "../pull-reading/flakes.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { readCheckWhenAnswered } from "./check-log-reading.ts";
import type { ReadCheck } from "./pool-checks.ts";
import { answerChecks } from "./pool-checks.ts";
import type { ReplyFields, Waited } from "./pool-checks-rerun.types.ts";
import type { ForeignReds } from "./pool-foreign-checks.types.ts";

const URL_1 = "https://github.com/a11ign/agent-org/pull/1946";
const HEAD = "fc707690".padEnd(40, "0");
const SUITE_JOB = "https://github.com/a11ign/agent-org/actions/runs/40382975143/job/2";
const NOW = Date.parse("2026-10-26T19:00:00Z");
const MINUTE = 60_000;
const WORKERS = "a11ign-workers";
const stamped = (lines: string[]) => lines.map((line) => `2026-10-26T18:00:00.1234567Z ${line}`).join("\n");
/** The failure of the ticket: a test file the pull request does not touch, whose sandbox was not removed. */
const SANDBOX = stamped(["FAIL  src/packaging/row-specification/region-paths-checkout.test.ts > a checkout leaves nothing behind", "SandboxNotRemovedError: the sandbox was not removed"]);

/**
 * The pull request's feedback at `HEAD`: `suite (2)` failing or not, as the host reads it; `over` says what else it reads.
 *
 * @param failing the names of the failing required checks at the head
 * @param over the other fields of the feedback, as the host reads them
 */
const feedback = (failing: readonly string[], over: Partial<PullFeedback> = {}): PullFeedback => ({
  state: "open", feedbackAt: null, authors: [], failing, failures: failing.map((name) => ({ name, detailsUrl: SUITE_JOB })), failedAt: null, conflicting: false,
  mergeable: true, head: HEAD, approvedAtHead: false, base: "main", files: ["src/ticket-mode/pool-checks/pool-checks.ts"], filesComplete: true, pendingRequired: [], ...over,
});
const RED = feedback(["suite (2)"]);
const GREEN = feedback([]);

test("A11-300: a required job red at a head is rerun once, before any worker is asked, and the card says so", async () => {
  const { host, watch } = world();
  const first = await watch(RED);
  assert.equal(first.feedback, null, "no round");
  assert.deepEqual(host.checksAndClaims.reruns, [[SUITE_JOB]], "the failed jobs of the run are rerun");
  assert.deepEqual([first.heads[URL_1]?.step, first.heads[URL_1]?.head, first.heads[URL_1]?.rerun?.for], ["rerun", HEAD, "code"]);
  assert.match(first.heads[URL_1]?.note ?? "", /^Reran suite \(2\) on fc707690 before asking a worker/);
  assert.deepEqual(first.withoutRound, first.heads, "the rerun is recorded without a round, so a watch that reads the head again does not rerun it again");
});

test("A11-300: a job that is green on rerun starts no round, and the pass is recorded as a flake: the test that failed, the run and the head", async () => {
  const { host, watch, recorded, clock } = world();
  const first = await watch(RED);
  const running = await watch(feedback([], { pendingRequired: ["suite (2)"] }), first.record);
  assert.deepEqual([running.feedback, running.heads[URL_1]?.step, recorded], [null, "rerun", []], "while the rerun runs nothing is recorded");
  clock.at += 6 * MINUTE;
  const passed = await watch(GREEN, first.record);
  assert.equal(passed.feedback, null, "green on rerun: no round");
  assert.deepEqual(recorded, [{ test: "src/packaging/row-specification/region-paths-checkout.test.ts > a checkout leaves nothing behind", check: "suite (2)", run: SUITE_JOB, head: HEAD, pull: URL_1, at: clock.at }]);
  assert.deepEqual([passed.heads[URL_1]?.step, passed.heads[URL_1]?.rerun?.passed], ["rerun", true]);
  assert.match(passed.heads[URL_1]?.note ?? "", /^suite \(2\) failed on fc707690 and passed on rerun: recorded as a flake/);
  await watch(GREEN, passed.record);
  assert.deepEqual([recorded.length, host.checksAndClaims.reruns.length], [1, 1], "a later watch of the same head records it once and reruns nothing");
});

/** The level the monitoring store gives `line` of the board's service. */
const levelIn = (line: string): string => shapeOf({ _SYSTEMD_USER_UNIT: "atomaut-instance.service" }, line.trimEnd()).level;

test("the board's own rerun, and its pass, are not errors in the log; a check that a person must decide on is", async () => {
  const { watch, clock } = world();
  let first = await watch(GREEN);
  const reran = await captureStderr(async () => { first = await watch(RED); });
  clock.at += 6 * MINUTE;
  const passed = await captureStderr(async () => { await watch(GREEN, first.record); });
  assert.match(reran.join(""), /Reran suite \(2\) .* only if it fails again/);
  assert.match(passed.join(""), /failed on fc707690 and passed on rerun/);
  assert.deepEqual([...reran, ...passed].map(levelIn), ["info", "info"]);
  assert.equal(levelIn("ticket:serve: A11-1: suite (2) failed again on fc707690 after a rerun: a person decides"), "error");
});

test("A11-300: a pass whose flake cannot be written is not marked recorded: the next watch writes it, and nothing is lost", async () => {
  const { watch, recorded, ctx: context, clock } = world();
  const first = await watch(RED);
  const write = context.flakes.record;
  (context.flakes as { record: typeof write }).record = () => { throw new Error("/state/tickets/flakes.json is not JSON (Unexpected token)"); };
  clock.at += 6 * MINUTE;
  const refused = await watch(GREEN, first.record);
  assert.deepEqual([refused.heads, recorded], [first.record, []], "nothing is recorded, and the rerun's record is kept as it was, not marked passed");
  (context.flakes as { record: typeof write }).record = write;
  const later = await watch(GREEN, first.record);
  assert.deepEqual([later.heads[URL_1]?.rerun?.passed, recorded.length], [true, 1], "once the log can be written the flake is recorded");
});

test("A11-300: a job that is red twice at a head starts a round, and only then; the rerun is made once", async () => {
  const { host, watch, recorded, clock } = world();
  const first = await watch(RED);
  clock.at += 10 * MINUTE;
  const twice = await watch(feedback(["suite (2)"], { failedAt: clock.at - MINUTE }), first.record);
  assert.match(twice.feedback ?? "", /^suite \(2\) failed on the head commit of https:\/\/github.com\/a11ign\/agent-org\/pull\/1946:$/m, "red again after the rerun: a worker is briefed with the failure");
  assert.match(twice.feedback ?? "", /SandboxNotRemovedError/);
  assert.deepEqual([twice.heads[URL_1]?.step, recorded, host.checksAndClaims.reruns.length], ["round", [], 1], "a round, no flake, one rerun");
});

test("A11-300: the failure the rerun replaced, still on the host just after the rerun, is not the rerun failing again", async () => {
  const { watch, clock } = world();
  const first = await watch(RED);
  clock.at += MINUTE;
  const stale = await watch(feedback(["suite (2)"], { failedAt: NOW - 2 * MINUTE }), first.record);
  assert.deepEqual([stale.feedback, stale.heads[URL_1]?.step], [null, "rerun"], "it finished before the rerun was made: no round yet");
  clock.at += 10 * MINUTE;
  const later = await watch(feedback(["suite (2)"], { failedAt: NOW - 2 * MINUTE }), first.record);
  assert.equal(later.heads[URL_1]?.step, "round", "and not for ever: a failure the host still shows minutes after the rerun is red");
});

test("A11-300: a job that fails while the run's other jobs are still going waits for the run, and is rerun once it has finished or the wait is over", async () => {
  const { host, watch, clock } = world();
  const running = feedback(["suite (2)"], { pendingRequired: ["suite (3)"], failedAt: NOW - MINUTE });
  const waiting = await watch(running);
  assert.deepEqual([waiting.feedback, waiting.heads, host.checksAndClaims.reruns], [null, {}, []], "GitHub reruns the failed jobs of a finished run only: nothing is rerun, recorded or asked yet");
  await watch(running);
  assert.equal(host.calls.filter((call) => call.startsWith("readCheckLog")).length, 0, "and no log is read on every watch while it waits");
  clock.at += 50 * MINUTE;
  const overdue = await watch(running);
  assert.deepEqual([overdue.heads[URL_1]?.step, host.checksAndClaims.reruns.length], ["rerun", 1], "a check that never concludes does not hold the rerun for ever");
});

test("A11-300: a rerun the host refuses, and a red check with no job to rerun, start the round as before", async () => {
  const refused = world();
  refused.host.checksAndClaims.rerunRefusal = "run 40382975143 cannot be rerun";
  const round = await refused.watch(RED);
  assert.deepEqual([round.heads[URL_1]?.step, (round.feedback ?? "").startsWith("suite (2) failed on the head commit of")], ["round", true]);
  const status = world();
  const noJob = await status.watch({ ...RED, failures: [{ name: "suite (2)", detailsUrl: null }] });
  assert.deepEqual([noJob.heads[URL_1]?.step, status.host.checksAndClaims.reruns], ["round", []]);
});

test("A11-300: the round's brief tells the worker how to say a failure is not its change's, so that the board reruns it", async () => {
  const { watch, clock } = world();
  const first = await watch(RED);
  clock.at += 10 * MINUTE;
  const twice = await watch(feedback(["suite (2)"], { failedAt: clock.at - MINUTE }), first.record);
  assert.match(twice.feedback ?? "", /not your change \(it fails without your change too\), push nothing for it, and reply on https:\/\/github.com\/a11ign\/agent-org\/pull\/1946 saying the failure is unrelated to your change/);
});

/** The record of a round that ended with no push and the checks still red. */
const ROUND: Readonly<Record<string, CheckHead>> = { [URL_1]: { head: HEAD, step: "round" } };

/**
 * A round that ended with no push, a reply that says the failure is unrelated, the rerun it asks for, and the check red again ten minutes later: the rerun's record and the answer to the second look.
 *
 * @param board the test world's watch, clock, advance and reply
 */
async function redAgainAfterReply(board: Pick<ReturnType<typeof world>, "watch" | "clock" | "advance" | "reply">) {
  board.reply("This failure is unrelated to my change.");
  const rerun = await board.watch(RED, ROUND);
  board.advance(10 * MINUTE);
  return { rerun, again: await board.watch(feedback(["suite (2)"], { failedAt: board.clock.at - MINUTE }), rerun.record) };
}

function world(description = "") {
  const host = createFakeCodeHost();
  host.checksAndClaims.logs.set(SUITE_JOB, SANDBOX);
  host.seedPull("a11ign/agent-org", 1946, { head: HEAD });
  const recorded: Flake[] = [];
  const clock = { at: NOW };
  const advance = (ms: number): void => { clock.at += ms; };
  const reply = (text: string, over: Partial<ReplyFields> = {}): void => {
    present(host.pullAt(URL_1), "the pull request at the first url").replies = [{ author: WORKERS, at: NOW - 5 * MINUTE, url: `${URL_1}#issuecomment-1`, text, ...over }];
  };
  const context = { codeHost: host, now: () => clock.at, flakes: { record: (found: readonly Flake[]) => void recorded.push(...found), view: () => flakesView(recorded, clock.at) }, repliesRead: new Set<string>(), ownLogin: { value: WORKERS } } as unknown as PoolContext;
  const entry = (checkHeads?: Readonly<Record<string, CheckHead>>): Entry =>
    ({ ticket: { key: "A11-294", description }, paths: [], phase: "finished", startedAt: NOW - 30 * MINUTE, outcome: { kind: "reviewed", prs: [{ repo: "agent-org", url: URL_1 }] }, pullStates: { [URL_1]: "open" }, ...(checkHeads !== undefined && { checkHeads }) }) as unknown as Entry;
  const watch = async (read: PullFeedback, known?: Readonly<Record<string, CheckHead>>) => {
    const answer = await answerChecks(context, entry(known), { open: [{ url: URL_1, read }] });
    return { ...answer, record: answer.heads };
  };
  return { host, ctx: context, recorded, clock, advance, reply, watch, entry };
}

test("A11-300: a round that ends with no push and a reply that says the failure is unrelated ends in one rerun of the failed jobs", async () => {
  const { host, watch, recorded, clock, reply } = world();
  reply("No change: SandboxNotRemovedError in region-paths-checkout.test.ts is the runner's, unrelated to this pull request.");
  const rerun = await watch(RED, ROUND);
  assert.equal(rerun.feedback, null, "no second round");
  assert.deepEqual(host.checksAndClaims.reruns, [[SUITE_JOB]]);
  const replyRead = host.calls.indexOf(`readReplies ${URL_1}`);
  assert.ok(replyRead > 0 && host.calls[replyRead - 1] === `refreshPull ${URL_1}`, "A11-365: the round's replies are read afresh, once, so a reply posted just before the round ended is not missed for good");
  assert.deepEqual([rerun.heads[URL_1]?.step, rerun.heads[URL_1]?.rerun?.for], ["rerun", "reply"]);
  assert.match(rerun.heads[URL_1]?.note ?? "", /^Reran suite \(2\) on fc707690: the worker's reply says the failure is not from the change/);
  assert.deepEqual(rerun.withoutRound, rerun.heads, "recorded without a round");
  clock.at += 6 * MINUTE;
  const passed = await watch(GREEN, rerun.record);
  assert.deepEqual([passed.feedback, recorded.map(({ check, head }) => [check, head])], [null, [["suite (2)", HEAD]]], "and green on that rerun it is a flake too");
});

test("A11-300: red again after the rerun a reply asked for, a person decides: no second round and no second rerun", async () => {
  const { host, watch, clock, advance, reply } = world();
  const { again } = await redAgainAfterReply({ watch, clock, advance, reply });
  assert.deepEqual([again.feedback, again.heads[URL_1]?.step, host.checksAndClaims.reruns.length], [null, "named", 1]);
  assert.match(again.heads[URL_1]?.note ?? "", /^suite \(2\) failed again on fc707690 after a rerun the worker's reply asked for: a person decides$/);
});

test("A11-300: a reply that does not say so, a reply by someone else and a reply from before the round are not a rerun; a round's replies are read once", async () => {
  const { host, watch, ctx: context, reply } = world();
  reply("Fixed the assertion, see the new commit.");
  const firstWatch = await watch(RED, ROUND);
  assert.deepEqual([firstWatch.heads, host.checksAndClaims.reruns], [ROUND, []], "the worker says the failure is its own");
  context.repliesRead.clear();
  reply("This is unrelated to my change.", { author: "someone-else" });
  const otherAuthorWatch = await watch(RED, ROUND);
  assert.deepEqual([otherAuthorWatch.heads, host.checksAndClaims.reruns], [ROUND, []], "only the workers' account counts");
  context.repliesRead.clear();
  reply("This is unrelated to my change.", { at: NOW - 40 * MINUTE });
  const earlierWatch = await watch(RED, ROUND);
  assert.deepEqual([earlierWatch.heads, host.checksAndClaims.reruns], [ROUND, []], "a reply from before the round began is another round's");
  context.repliesRead.clear();
  reply("Fixed the assertion, see the new commit.");
  await watch(RED, ROUND);
  await watch(RED, ROUND);
  assert.equal(host.calls.filter((call) => call.startsWith("readReplies")).length, 4, "three watches read once each, and the last two read once between them: a round's replies are read once");
});

test("A11-300: a red head the worker pushed to is a new head: its red check is rerun before a worker is asked again", async () => {
  const { host, watch, reply } = world();
  reply("This is unrelated to my change.");
  const pushed = await watch(RED, { [URL_1]: { head: "0".repeat(40), step: "round" } });
  assert.deepEqual([pushed.feedback, pushed.heads[URL_1]?.step, pushed.heads[URL_1]?.rerun?.for, host.checksAndClaims.reruns.length], [null, "rerun", "code", 1]);
});

test("A11-300: the words that say a failure is not the change's, and the words that do not", () => {
  const says = ["The failure is unrelated to this pull request.", "SandboxNotRemovedError is the runner's.", "Not caused by my change.", "This test is flaky.", "It is not related to my diff, so I changed nothing.", "The infrastructure failed.", "A pre-existing failure on main.", "It already fails on main."];
  const not = ["This is not a flake: it fails every time.", "It is not unrelated, my change broke it.", "Fixed the failing assertion.", "I pushed a fix for the sandbox.", "All checks pass locally.", "The test was related to my change, so I updated it."];
  assert.deepEqual([says.filter((text) => !hasSaidUnrelated(text)), not.filter(hasSaidUnrelated)], [[], []]);
});

/** A readable check named `name`, with what its job's log of `lines` says. */
function read(lines: readonly string[], name = "suite (2)"): ReadCheck {
  const failure = jobFailureOf(lines.join("\n"));
  return { name, lines, refusals: [], infrastructure: null, readable: true, detailsUrl: SUITE_JOB, ...(failure !== null && { failure }) };
}

test("A11-300: the test a failing check names is the first failing test of its log, else the error it ended on, else the check itself", () => {
  assert.equal(failedTestOf(read(["FAIL  src/a.test.ts > a thing > does it", "AssertionError: x"])), "src/a.test.ts > a thing > does it");
  assert.equal(failedTestOf(read(["not ok 3 - git spawn classification", "AssertionError: x"])), "git spawn classification");
  assert.equal(failedTestOf(read(["SandboxNotRemovedError at src/packaging/row-specification/region-paths-checkout.test.ts:41", "##[error]Process completed with exit code 1."])),
    "SandboxNotRemovedError at src/packaging/row-specification/region-paths-checkout.test.ts:41 ##[error]Process completed with exit code 1.");
  assert.equal(failedTestOf(read(["npm error code ETARGET"], "publish")), "publish");
  assert.equal(failedTestOf(read(["see 2026-12-26T12_00_00_123Z-debug-0.log", "##[error]boom"], "publish")), "see <time>-debug-0.log ##[error]boom", "a time is not part of the failure");
  const longFailure = `FAIL  ${"x".repeat(400)}`;
  assert.equal(failedTestOf(read([longFailure])).length, 160);
});

const FOREIGN_JOB = "https://github.com/a11ign/agent-org/actions/runs/40382975999/job/9";
const onMain: ForeignReds = async () => ({ names: new Set(["ui"]), onMain: new Set(["ui"]), mainPassing: null, mainPending: null, mainBranch: "main" });

test("A11-300: a rerun still under way keeps its record when only a check red on main is red meanwhile, so the rerun is neither made again nor forgotten", async () => {
  const { host, ctx: context, entry, recorded, clock } = world();
  host.checksAndClaims.logs.set(FOREIGN_JOB, SANDBOX);
  const both = feedback(["suite (2)", "ui"], { failures: [{ name: "suite (2)", detailsUrl: SUITE_JOB }, { name: "ui", detailsUrl: FOREIGN_JOB }] });
  const watch = (read: PullFeedback, known?: Readonly<Record<string, CheckHead>>) => answerChecks(context, entry(known), { open: [{ url: URL_1, read }], foreign: onMain });
  const first = await watch(both);
  assert.deepEqual([first.heads[URL_1]?.step, host.checksAndClaims.reruns], ["rerun", [[SUITE_JOB]]], "the code's own check is rerun, and the one red on main is not");
  clock.at += 10 * MINUTE;
  const meanwhile = await watch(feedback(["ui"], { failures: [{ name: "ui", detailsUrl: FOREIGN_JOB }], pendingRequired: ["suite (2)"] }), first.heads);
  assert.deepEqual([meanwhile.heads[URL_1]?.step, meanwhile.heads[URL_1]?.rerun?.for], ["rerun", "code"], "the hold does not replace the record while the rerun runs");
  const green = await watch(feedback(["ui"], { failures: [{ name: "ui", detailsUrl: FOREIGN_JOB }] }), meanwhile.heads);
  assert.deepEqual([recorded.length, host.checksAndClaims.reruns.length], [1, 1], "the rerun passed: the flake is recorded, and nothing was rerun again");
  assert.deepEqual([green.heads[URL_1]?.step, green.heads[URL_1]?.rerun?.passed], ["rerun", true]);
  const held = await watch(feedback(["ui"], { failures: [{ name: "ui", detailsUrl: FOREIGN_JOB }] }), green.heads);
  assert.equal(held.heads[URL_1]?.step, "not-ours", "and once the flake is recorded the check red on main is held as it was");
});

test("A11-300: a rerun of a worker's reply that is red again is named even with a check red on main beside it", async () => {
  const { host, ctx: context, entry, clock, reply } = world();
  host.checksAndClaims.logs.set(FOREIGN_JOB, SANDBOX);
  reply("This is unrelated to my change.");
  const both = feedback(["suite (2)", "ui"], { failures: [{ name: "suite (2)", detailsUrl: SUITE_JOB }, { name: "ui", detailsUrl: FOREIGN_JOB }] });
  const watch = (read: PullFeedback, known: Readonly<Record<string, CheckHead>>) => answerChecks(context, entry(known), { open: [{ url: URL_1, read }], foreign: onMain });
  const rerun = await watch(both, ROUND);
  assert.equal(rerun.heads[URL_1]?.rerun?.for, "reply");
  clock.at += 10 * MINUTE;
  const again = await watch(feedback(["suite (2)", "ui"], { failures: both.failures, failedAt: clock.at - MINUTE }), rerun.heads);
  assert.deepEqual([again.feedback, again.heads[URL_1]?.step, host.checksAndClaims.reruns.length], [null, "named", 1]);
});

test("A11-300: an infrastructure failure after a rerun of the code's own check is rerun once itself, and a person is named only if that is red again", async () => {
  const { host, watch, clock } = world();
  const first = await watch(RED);
  host.checksAndClaims.logs.set(SUITE_JOB, stamped(["##[error]The hosted runner lost communication with the server.", "##[error]Process completed with exit code 143."]));
  clock.at += 10 * MINUTE;
  const lost = await watch(feedback(["suite (2)"], { failedAt: clock.at - MINUTE }), first.record);
  assert.deepEqual([lost.heads[URL_1]?.step, lost.feedback, host.checksAndClaims.reruns.length], ["rerun", null, 2], "its first infrastructure rerun");
  clock.at += 10 * MINUTE;
  const again = await watch(feedback(["suite (2)"], { failedAt: clock.at - MINUTE }), lost.record);
  assert.deepEqual([again.heads[URL_1]?.step, host.checksAndClaims.reruns.length], ["named", 2]);
});

const UNRELATED_DECISION = "Do the work.\n\n## Decisions\n\n- `suite (2)` is red on main and unrelated to this change: this pull request does not fix it.\n";
const OTHER_HEAD = "b".repeat(40);

const unrelated = async (description: string) => {
  const { watch, clock } = world(description);
  const first = await watch(RED);
  clock.at += 10 * MINUTE;
  return watch(feedback(["suite (2)"], { failedAt: clock.at - MINUTE }), first.record);
};

test("A11-343: a round for a check the ticket's Decisions call unrelated is uncounted; a round for any other check, or with no such Decision, is one of the board's own", async () => {
  const round = await unrelated(UNRELATED_DECISION);
  assert.deepEqual([round.heads[URL_1]?.step, round.uncounted], ["round", true]);
  const plain = await unrelated("Do the work.");
  assert.deepEqual([plain.heads[URL_1]?.step, plain.uncounted], ["round", false], "CONTROL: no Decision, so the round counts");
  const otherCheck = await unrelated("Do the work.\n\n## Decisions\n\n- `lint` is red on main and unrelated to this change.\n");
  assert.deepEqual([otherCheck.heads[URL_1]?.step, otherCheck.uncounted], ["round", false], "CONTROL: a Decision about another check does not exempt this one");
  const automatic = await unrelated(UNRELATED_DECISION.replace("## Decisions", "## Decisions (automatic answer, 2026-10-25)"));
  assert.deepEqual([automatic.heads[URL_1]?.step, automatic.uncounted], ["round", false], "HEY-52: an automatic answer exempts no check");
});

test("A11-343: a check a rerun found red again stays uncounted at the next head, so the board's rounds are not used up on a failure no one fixes here", async () => {
  const { watch, clock, advance, reply } = world();
  const { again } = await redAgainAfterReply({ watch, clock, advance, reply });
  assert.deepEqual(again.heads[URL_1]?.redAgain, ["suite (2)"], "the record names what the rerun found red again");
  const next = feedback(["suite (2)"], { head: OTHER_HEAD });
  const reranAtNewHead = await watch(next, again.record);
  assert.deepEqual([reranAtNewHead.heads[URL_1]?.step, reranAtNewHead.heads[URL_1]?.redAgain], ["rerun", ["suite (2)"]], "the new head's rerun carries it");
  clock.at += 10 * MINUTE;
  const round = await watch(feedback(["suite (2)"], { head: OTHER_HEAD, failedAt: clock.at - MINUTE }), reranAtNewHead.record);
  assert.deepEqual([round.heads[URL_1]?.step, round.uncounted], ["round", true]);
});

test("A11-343: a Decision exempts a check by its whole name, not by a piece of another name or of a word", () => {
  assert.equal(isCallingUnrelated("- `build` is red on main and unrelated to this change.", "ui"), false, "ui is no piece of build");
  assert.equal(isCallingUnrelated("- `e2e-ui` is unrelated to this change.", "e2e"), false, "e2e is no piece of e2e-ui");
  assert.equal(isCallingUnrelated("- `suite (2)` is unrelated to this change.", "suite (2)"), true, "a name with brackets is matched as written");
  assert.equal(isCallingUnrelated("- `capture` is red because this pull request does not fix it.", "capture"), true);
  assert.equal(isCallingUnrelated("- `capture` must pass before merge.", "capture"), false, "naming a check is not calling it unrelated");
});

/** The world of {@link world}, its code host answering a job's log only while `isUp`; `asked` counts the reads. */
function worldWithSilentLogs() {
  const made = world();
  const logs = { isUp: false, asked: 0 };
  const read = made.host.readCheckLog.bind(made.host);
  made.host.readCheckLog = (detailsUrl, options) => {
    logs.asked += 1;
    if (logs.isUp) return read(detailsUrl, options);
    options?.onNoAnswer?.("GitHub is unavailable");
    return Promise.resolve(null);
  };
  return { ...made, logs };
}

test("HEY-448: a job's log GitHub does not answer for leaves the head unanswered, and the next watch reads it", async () => {
  const { watch, logs, host, clock } = worldWithSilentLogs();
  const first = await watch(RED);
  assert.deepEqual([first.feedback, first.heads, host.checksAndClaims.reruns], [null, {}, []]);
  clock.at += 3 * MINUTE;
  logs.isUp = true;
  const second = await watch(RED);
  assert.deepEqual([second.heads[URL_1]?.step, host.checksAndClaims.reruns, logs.asked], ["rerun", [[SUITE_JOB]], 2]);
});

/** The heads a `watch` of the red pull request answers. */
async function headsAfter(watch: ReturnType<typeof world>["watch"]): Promise<Readonly<Record<string, CheckHead>>> {
  const answer = await watch(RED);
  return answer.heads;
}

test("HEY-448: a job's log that stays unread for ten minutes is one error, and the head is then answered without it", async () => {
  const { watch, host, clock } = worldWithSilentLogs();
  const lines = await captureStderr(async () => {
    for (let at = 0; at < 4; at += 1) {
      assert.deepEqual(await headsAfter(watch), {});
      clock.at += 3 * MINUTE;
    }
    const answered = await watch(RED);
    assert.equal(answered.heads[URL_1]?.step, "rerun");
  });
  assert.deepEqual(host.checksAndClaims.reruns, [[SUITE_JOB]]);
  assert.equal(lines.filter((line) => line.trimEnd().endsWith("level=error")).length, 1, lines.join(""));
});

test("HEY-448: the worker's \"not mine\" reply is still read after a watch that could not read the log", async () => {
  const { watch, logs, reply, clock, host } = worldWithSilentLogs();
  reply("This failure is unrelated to my change.");
  const unanswered = await watch(RED, ROUND);
  assert.deepEqual(unanswered.heads, ROUND);
  clock.at += 3 * MINUTE;
  logs.isUp = true;
  const answered = await watch(RED, ROUND);
  assert.deepEqual([answered.heads[URL_1]?.rerun?.for, host.checksAndClaims.reruns], ["reply", [[SUITE_JOB]]]);
});

/** Whether a read of the log of `check` on `context` answered the check, four minutes then passing by `advance`. */
async function readThenWait({ context, check, advance }: Waited): Promise<boolean> {
  const read = await readCheckWhenAnswered(context, check);
  advance(4 * MINUTE);
  return read !== null;
}

test("HEY-448: a log that answered is counted afresh when it stops answering again", async () => {
  const { ctx: context, logs, advance } = worldWithSilentLogs();
  const check = { name: "suite (2)", detailsUrl: `${SUITE_JOB}0` };
  const answers: boolean[] = [];
  for (const state of ["down", "up", "down", "down", "down"]) {
    logs.isUp = state === "up";
    answers.push(await readThenWait({ context, check, advance }));
  }
  assert.deepEqual(answers, [false, true, false, false, false]);
});
