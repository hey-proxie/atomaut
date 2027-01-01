/** module: HEY-361 -- a followed pull request the merge queue throws out is told, and put back once */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { QueueRemoval } from "../../plugins/contracts/code-host.ts";
import { queueFailureKey } from "../../plugins/fakes/code-host.ts";
import { TEARDOWN_JOB_LOG } from "../check-failures/fixture.ts";
import { mergeHoldsPath, writeHolds } from "../merge-holds/store.ts";
import { CAUSE as ACTION_CAUSE, logOf, recordedFailure, RUN_URL as ATOMAUT_RUN, WORDS } from "../queue-returns/fixture.ts";
import { changeQueueReturn } from "../queue-returns/store.ts";
import { readReviewerMemory, writeReviewerMemory } from "../reviewer-port/reviewer-memory-file.ts";
import { REVIEWER_LOGIN, reviewerMemoryPath } from "../reviewer-port/reviewer-port.ts";
import { keepUnacquired } from "../unacquired-jobs/store.ts";
import { followBoard } from "./fixture.ts";
import type { FollowedRun } from "./fixture.types.ts";
import type { KeptPull } from "./index.types.ts";
import { RETRY_MS } from "./look.ts";
import { addFollowed, FOLLOWED_FILE, JOBS_UNREAD, loadFollowed } from "./store.ts";


const TEN_MINUTES = 10 * 60_000;
const JOB = "https://github.com/o/r/actions/runs/7/job/8";
const RUN_URL = "https://github.com/o/r/actions/runs/7";
const CAUSE = "`ui` failed, first failing test: `opens the board`";

const removal = (n: number, over: Partial<QueueRemoval> = {}): QueueRemoval => ({ at: 100 + n, reason: "failed_checks", actor: "github-merge-queue", groupCommit: `group${n}`, ...over });
const approval = (head: string): FollowedRun["pull"]["reviews"][number] => ({ author: REVIEWER_LOGIN, state: "APPROVED", commit: head, at: 500, body: "Fine." });

/** An approved followed pull request whose removals' runs are all the recorded one, in which GitHub could not start `suite (3)`. */
async function unstarted(): Promise<FollowedRun> {
  const run = await approved();
  const failure = await recordedFailure();
  for (const n of [1, 2]) run.host.queues.failures.set(queueFailureKey(run.url, `group${n}`), failure);
  return run;
}

/** A followed, approved, green pull request at `h1` that is in no queue, whose merge group runs name a failing UI test. */
async function approved(): Promise<FollowedRun> {
  const run = await followBoard({ settled: true, reviews: [approval("h1")], queue: { queued: false, removals: [] } });
  run.host.checksAndClaims.logs.set(JOB, "not ok 1 - opens the board\n##[error]Process completed with exit code 1.");
  for (const n of [1, 2, 3]) run.host.queues.failures.set(queueFailureKey(run.url, `group${n}`), { runId: 7, runUrl: RUN_URL, jobs: [{ name: "ui", step: "Test", detailsUrl: JOB }] });
  await run.follow();
  await run.sweep();
  return run;
}

const removedBy = (run: FollowedRun, ...removals: QueueRemoval[]): void => { Object.assign(run.pull, { queue: { queued: false, removals } }); };
const asks = (run: FollowedRun): number => run.host.stackMerges.requests.length;
const reasons = (run: FollowedRun): string[] => run.items().map(({ reason }) => reason.replace(/^.+? at \w+ /, ""));
const kinds = (run: FollowedRun): string[] => run.items().map(({ kind }) => kind);

/** Make a run of the pull request of `run` out of tries for a Mac. */
function spend(run: FollowedRun): void {
  keepUnacquired(run.stateDir, "o/r#9", { repository: "o/r", runId: 9, pull: run.url, workflow: "ci", head: "h1", jobs: ["demo (macos)"], mac: true, tries: 8, hidden: [], view: { state: "spent", try: 8, at: 1000 } });
}

/** Hold the head of the pull request of `run` for paperwork, long enough to be told. */
function holdForPaperwork(run: FollowedRun): void {
  const path = reviewerMemoryPath(run.stateDir);
  const { memory } = readReviewerMemory(path);
  memory.reposts.set(`${run.url}@h1`, { attempts: 0, blocked: { fault: "acceptance", command: "", reason: "paperwork", at: 1000, misses: ["no line says why"] } });
  writeReviewerMemory(path, memory);
  run.restartPool();
  const { clock } = run;
  clock.now += 5 * 60_000;
}

test("a removal for failed checks is an item that names the job and its first failing test, and one requeue of the head", async () => {
  const run = await approved();
  assert.deepEqual([asks(run), reasons(run)], [0, []], "nothing removed: no item and no ask");
  removedBy(run, removal(1));
  await run.sweep();
  assert.deepEqual(reasons(run), [`was thrown out of the merge queue: ${CAUSE}; the board queued it once more`]);
  assert.match(run.items()[0].act, /^nothing is needed unless it is thrown out again; /);
  assert.deepEqual(kinds(run), ["followed-pull-waiting"], "only watched after the ask");
  await run.sweep();
  run.restartPool();
  await run.sweep();
  run.pull.queue = { queued: true, removals: [removal(1)] };
  await run.sweep();
  assert.equal(asks(run), 1, "one ask across sweeps and a restart");
  assert.equal(reasons(run).length, 1, "the item stays after the requeue");
  assert.deepEqual(kinds(run), ["followed-pull-waiting"], "and is watched while queued");
});

test("a second removal of the head asks nothing and leaves it to the person, even while a person has queued it", async () => {
  const run = await approved();
  removedBy(run, removal(1));
  await run.sweep();
  removedBy(run, removal(1), removal(2));
  await run.sweep();
  run.restartPool();
  await run.sweep();
  assert.equal(asks(run), 1);
  assert.deepEqual(reasons(run), [`was thrown out of the merge queue twice at this head: ${CAUSE}; it is left to you`]);
  assert.match(run.items()[0].act, /^push a fix, or queue it again if the failure is not the change's; /);
  assert.deepEqual(kinds(run), ["followed-pull"]);
  run.pull.queue = { queued: true, removals: [removal(1), removal(2)] };
  await run.sweep();
  assert.deepEqual(reasons(run), []);
});

test("a removal by a person is never undone: a manual removal, and a failed one the person then drafted or dequeued", async () => {
  const manual = await approved();
  removedBy(manual, removal(1, { reason: "manual", actor: "someone", groupCommit: null }));
  await manual.sweep();
  assert.deepEqual([asks(manual), reasons(manual)], [0, []]);
  const after = await approved();
  removedBy(after, removal(1), removal(2, { reason: "manual", actor: "someone", groupCommit: null }));
  await after.sweep();
  Object.assign(after.pull, { head: "h2", reviews: [approval("h2")], queue: { queued: false, removals: [] } });
  await after.sweep();
  assert.equal(asks(after), 0, "nor at the head that follows");
  const drafted = await approved();
  drafted.pull.record = { holdEvents: [{ __typename: "ConvertToDraftEvent", actor: { login: "someone" }, createdAt: "2026-12-24T14:00:00Z" }] };
  removedBy(drafted, removal(1));
  await drafted.sweep();
  assert.equal(asks(drafted), 0);
  assert.deepEqual(reasons(drafted), [`was thrown out of the merge queue: ${CAUSE}; not queued again: held by someone (made a draft at 2026-12-24T14:00:00Z)`]);
});

test("a new head after a thrown-out one is asked for once, when it is approved and green", async () => {
  const run = await approved();
  removedBy(run, removal(1));
  await run.sweep();
  Object.assign(run.pull, { head: "h2", reviews: [], settled: false, queue: { queued: false, removals: [] } });
  await run.sweep();
  run.pull.settled = true;
  await run.sweep();
  assert.equal(asks(run), 1, "not approved yet");
  run.pull.reviews = [approval("h2")];
  await run.sweep();
  await run.sweep();
  assert.deepEqual([asks(run), reasons(run)], [2, []]);
});

test("a head nothing was thrown out of is not queued by the board", async () => {
  const run = await approved();
  Object.assign(run.pull, { head: "h2", reviews: [approval("h2")] });
  await run.sweep();
  assert.equal(asks(run), 0);
});

test("the new head is owed its own requeue when it is thrown out in turn", async () => {
  const run = await approved();
  removedBy(run, removal(1));
  await run.sweep();
  Object.assign(run.pull, { head: "h2", reviews: [approval("h2")], queue: { queued: false, removals: [] } });
  await run.sweep();
  removedBy(run, removal(2));
  await run.sweep();
  assert.equal(asks(run), 3);
});

test("an ask that armed nothing is told after ten minutes, and not made again", async () => {
  const run = await approved();
  removedBy(run, removal(1));
  await run.sweep();
  run.clock.now += TEN_MINUTES - 1;
  await run.sweep();
  assert.match(reasons(run)[0], /the board queued it once more$/);
  run.clock.now += 1;
  await run.sweep();
  assert.match(reasons(run)[0], /; the board asked for it to be queued at 1970-01-01T00:00:01Z and it is still out: queue it by hand$/);
  assert.deepEqual(kinds(run), ["followed-pull"]);
  assert.equal(asks(run), 1);
});

test("a head that is not approved, not green or in conflict is told why it is not queued again, and is queued once it can be", async () => {
  const run = await approved();
  Object.assign(run.pull, { reviews: [], feedback: {} });
  removedBy(run, removal(1));
  await run.sweep();
  assert.match(reasons(run)[0], /not queued again: it is not approved at this head$/);
  assert.deepEqual(kinds(run), ["followed-pull"]);
  Object.assign(run.pull, { reviews: [approval("h1")], settled: false });
  await run.sweep();
  assert.match(reasons(run)[0], /not queued again: its own checks are not green$/);
  assert.deepEqual(kinds(run), ["followed-pull"]);
  Object.assign(run.pull, { settled: true, feedback: { conflicting: true } });
  await run.sweep();
  assert.match(reasons(run)[0], /not queued again: it conflicts with its base$/);
  assert.deepEqual(kinds(run), ["followed-pull"]);
  assert.equal(asks(run), 0);
  run.pull.feedback = {};
  await run.sweep();
  assert.equal(asks(run), 1);
});

test("a refused ask is told, and made again after the retry time", async () => {
  const run = await approved();
  run.host.stackMerges.requestRefusal = "HTTP 404";
  removedBy(run, removal(1));
  await run.sweep();
  assert.match(reasons(run)[0], /not queued again: the arm bot could not be asked \(HTTP 404\)$/);
  assert.deepEqual(kinds(run), ["followed-pull"]);
  run.host.stackMerges.requestRefusal = null;
  await run.sweep();
  assert.equal(asks(run), 0, "refused just now");
  run.clock.now += RETRY_MS;
  await run.sweep();
  assert.equal(asks(run), 1);
  assert.match(reasons(run)[0], /the board queued it once more$/);
});

test("a failure that cannot be read is said at once, asked for anyway, and read again after the retry time", async () => {
  const run = await approved();
  const read = present(run.host.queues.failures.get(queueFailureKey(run.url, "group1")), "the queue failure recorded under group1");
  run.host.queues.failures.clear();
  removedBy(run, removal(1));
  await run.sweep();
  assert.deepEqual([asks(run), reasons(run)], [1, ["was thrown out of the merge queue: the failed job could not be read; the board queued it once more"]]);
  run.host.queues.failures.set(queueFailureKey(run.url, "group1"), read);
  run.clock.now += RETRY_MS;
  run.pull.queue = { queued: true, removals: [removal(1)] };
  await run.sweep();
  assert.match(reasons(run)[0], new RegExp(`: ${CAUSE.replaceAll("`", "\\`")}; `));
});

test("another removal the queue itself made is named, and nothing is queued", async () => {
  const run = await approved();
  removedBy(run, removal(1, { reason: "merge_conflict" }));
  await run.sweep();
  assert.deepEqual([asks(run), reasons(run)], [0, ["was removed from the merge queue: merge_conflict"]]);
});

test("a following ended while the look is made asks nothing", async () => {
  const run = await approved();
  removedBy(run, removal(1));
  const { readQueueFailure } = run.host;
  run.host.readQueueFailure = async (...asked) => {
    await run.follow({ stop: true });
    return readQueueFailure(...asked);
  };
  await run.sweep();
  assert.deepEqual([asks(run), run.followed()], [0, []]);
});

test("a record kept before the merge queue was recorded loads", async () => {
  const run = await approved();
  const path = join(run.stateDir, FOLLOWED_FILE);
  const kept = JSON.parse(readFileSync(path, "utf8")) as KeptPull[];
  writeFileSync(path, JSON.stringify(kept.map((pull) => ({ ...pull, look: { ...pull.look, queue: undefined } }))));
  removedBy(run, removal(1));
  await run.sweep();
  assert.equal(asks(run), 1);
});

test("a new head seen armed by someone else is not armed again once that is turned off", async () => {
  const run = await approved();
  removedBy(run, removal(1));
  await run.sweep();
  Object.assign(run.pull, { head: "h2", reviews: [approval("h2")], queue: { queued: false, removals: [] }, feedback: { armed: true } });
  await run.sweep();
  run.pull.feedback = { armed: false };
  await run.sweep();
  assert.equal(asks(run), 1);
});

test("an item of the head before does not stay when the code host stops saying what the queue did", async () => {
  const run = await approved();
  removedBy(run, removal(1));
  await run.sweep();
  Object.assign(run.pull, { head: "h2", reviews: [approval("h2")], queue: undefined });
  await run.sweep();
  assert.deepEqual(reasons(run), []);
});

test("HEY-368: a new head of a pull request disarm holds is not queued again, and says who holds it", async () => {
  const run = await approved();
  removedBy(run, removal(1));
  await run.sweep();
  writeHolds(run.stateDir, { [run.url]: { key: "o/r#1", since: 1, forPerson: true, byHand: { who: "Dan", at: "2026-12-24T14:00:00.000Z" } } });
  Object.assign(run.pull, { head: "h2", reviews: [approval("h2")], queue: { queued: false, removals: [] } });
  await run.sweep();
  assert.equal(asks(run), 1);
  assert.match(readFileSync(join(run.stateDir, FOLLOWED_FILE), "utf8"), /held by Dan \(taken out of the merge queue with disarm/);
});

test("HEY-368: the arm bot is not asked while the hold record cannot be read", async () => {
  const run = await approved();
  writeFileSync(mergeHoldsPath(run.stateDir), "{ torn");
  removedBy(run, removal(1));
  await run.sweep();
  assert.equal(asks(run), 0);
  assert.match(readFileSync(join(run.stateDir, FOLLOWED_FILE), "utf8"), /merge-holds\.json, cannot be read \(/);
});

test("HEY-435: a conflict beside a requeued removal waits on a person, and the act no longer says nothing is needed", async () => {
  const run = await approved();
  removedBy(run, removal(1));
  await run.sweep();
  Object.assign(run.pull, { feedback: { conflicting: true } });
  await run.sweep();
  assert.deepEqual(kinds(run), ["followed-pull"]);
  assert.doesNotMatch(run.items()[0].act, /nothing is needed/);
});

test("HEY-435: a run out of tries beside a requeued removal waits on a person, and the act no longer says nothing is needed", async () => {
  const run = await approved();
  removedBy(run, removal(1));
  await run.sweep();
  spend(run);
  await run.sweep();
  assert.deepEqual(kinds(run), ["followed-pull"]);
  assert.doesNotMatch(run.items()[0].act, /nothing is needed/);
});

test("HEY-435: a removed job with no failed test is named by the error it ended on, not by a passed test file", async () => {
  const run = await approved();
  run.host.checksAndClaims.logs.set(JOB, TEARDOWN_JOB_LOG);
  removedBy(run, removal(1));
  await run.sweep();
  assert.match(reasons(run)[0], /^was thrown out of the merge queue: `ui` failed, and no failed test is named; it ended on: Error during global teardown: Error: test-spawn-limit: .*serve-ticket-only-gate\.e2e\.test\.ts started 66 programs, and its limit is 50 .*; the board queued it once more$/);
  assert.doesNotMatch(reasons(run)[0], /class-match/);
});

test("HEY-435: an old paperwork hold beside a requeued removal waits on a person, and the act no longer says nothing is needed", async () => {
  const run = await approved();
  removedBy(run, removal(1));
  await run.sweep();
  holdForPaperwork(run);
  await run.sweep();
  assert.deepEqual(kinds(run), ["followed-pull"]);
  assert.match(reasons(run)[0], /the board queued it once more; gets no reviewer until its paperwork is complete/);
  assert.doesNotMatch(run.items()[0].act, /nothing is needed/);
});

test("an older followed-pulls file's `failed: null` is jobs that could not be read, and is written back as `null`", async () => {
  const stateDirectory = temporaryDirectory("followed-older-");
  const url = "https://github.com/o/r/pull/1";
  const queue = { head: "h1", removedAt: 5, failed: null, readRetryAt: 9 };
  const older = [{ url, since: 1, look: { head: "h1", state: "s", problem: null, asked: null, refused: null, queue } }, { url: `${url}2`, since: 1, look: { head: "h1", state: "s", problem: null, asked: null, refused: null, queue: { head: "h1" } } }];
  writeFileSync(join(stateDirectory, FOLLOWED_FILE), JSON.stringify(older));
  const [unread, none] = loadFollowed(stateDirectory).map((pull) => present(present(pull.look, "the look of the followed pull").queue, "the queue of the followed pull").failed);
  assert.deepEqual([unread, none], [{ unreadable: JOBS_UNREAD }, undefined]);
  addFollowed(stateDirectory, { url: `${url}3`, since: 2 });
  const written = JSON.parse(readFileSync(join(stateDirectory, FOLLOWED_FILE), "utf8"));
  assert.deepEqual([written[0].look.queue.failed, "failed" in written[1].look.queue], [null, false]);
});

test("HEY-545: a followed pull request GitHub could not start a job for is put back once, the log says why, and no job log is read", async () => {
  const run = await unstarted();
  removedBy(run, removal(1));
  const log = await logOf(() => run.sweep());
  assert.equal(asks(run), 1);
  assert.match(log, /followed: a11ign\/nbl-ui-netbox #12 at h1: GitHub could not start suite \(3\): [^\n]*\(https:\/\/github\.com\/hey-proxie\/atomaut\/actions\/runs\/52299569802\); the arm bot was asked to queue it again/);
  assert.deepEqual(reasons(run), [`was thrown out of the merge queue: ${WORDS}; the board queued it once more`]);
  assert.deepEqual(run.host.calls.filter((call) => call.startsWith("readCheckLog")), []);
  run.restartPool();
  await run.sweep();
  assert.equal(asks(run), 1);
  assert.equal(run.host.calls.filter((call) => call.startsWith("readQueueFailure")).length, 1);
  removedBy(run, removal(1), removal(2));
  await run.sweep();
  run.restartPool();
  await run.sweep();
  assert.equal(asks(run), 1);
  assert.deepEqual(reasons(run), [`was thrown out of the merge queue: ${WORDS}; already put back once at this head, so it is left to you`]);
  run.pull.queue = { queued: true, removals: [removal(1), removal(2)] };
  await run.sweep();
  assert.deepEqual(reasons(run), []);
});

test("HEY-545: it is put back after an earlier removal at the head that was a real failure, and a held one says why it is not", async () => {
  const run = await unstarted();
  run.host.queues.failures.set(queueFailureKey(run.url, "group1"), { runId: 7, runUrl: RUN_URL, jobs: [{ name: "ui", step: "Test", detailsUrl: JOB }] });
  removedBy(run, removal(1));
  await run.sweep();
  removedBy(run, removal(1), removal(2));
  await run.sweep();
  assert.equal(asks(run), 2, "the real failure's one requeue, then this one");
  assert.deepEqual(reasons(run), [`was thrown out of the merge queue: ${WORDS}; the board queued it once more`]);
  const drafted = await unstarted();
  drafted.pull.record = { holdEvents: [{ __typename: "ConvertToDraftEvent", actor: { login: "someone" }, createdAt: "2026-12-24T14:00:00Z" }] };
  removedBy(drafted, removal(1));
  await drafted.sweep();
  assert.equal(asks(drafted), 0);
  assert.deepEqual(reasons(drafted), [`was thrown out of the merge queue: ${WORDS}; not queued again: held by someone (made a draft at 2026-12-24T14:00:00Z)`]);
});

test("HEY-545: a pull request the ticketless sweep put back is not put back again once it is followed", async () => {
  const run = await unstarted();
  await changeQueueReturn(run.stateDir, run.url, { now: 1000, change: () => ({ head: "h1", at: 101, unstarted: { jobs: ["suite (3)"], cause: ACTION_CAUSE, runUrl: ATOMAUT_RUN }, returned: { at: 900, after: 101 } }) });
  removedBy(run, removal(1), removal(2));
  await run.sweep();
  assert.equal(asks(run), 0);
  assert.deepEqual(reasons(run), [`was thrown out of the merge queue: ${WORDS}; already put back once at this head, so it is left to you`]);
});

test("HEY-545: a real failure after a put-back is told as two removals at the head, left to a person", async () => {
  const run = await unstarted();
  removedBy(run, removal(1));
  await run.sweep();
  run.host.queues.failures.set(queueFailureKey(run.url, "group3"), { runId: 7, runUrl: RUN_URL, jobs: [{ name: "ui", step: "Test", detailsUrl: JOB }] });
  removedBy(run, removal(1), removal(3));
  await run.sweep();
  assert.match(reasons(run).join("\n"), /was thrown out of the merge queue twice at this head: .*; it is left to you/);
  assert.equal(asks(run), 1);
});

test("HEY-679: a followed pull request the queue's time ran out on is put back at once, and its failed jobs are not read", async () => {
  const run = await approved();
  removedBy(run, removal(1, { reason: "checks_timed_out" }));
  await run.sweep();
  await run.sweep();
  assert.equal(asks(run), 1);
  assert.deepEqual(reasons(run), ["was thrown out of the merge queue: the merge queue's time for its checks ran out; the board queued it once more"]);
});

test("HEY-679: a followed pull request thrown out for a check main has red too waits for main, and goes back once it is mended", async () => {
  const run = await approved();
  run.host.seedDefaultBranch(run.repo, ["ui"], { passing: [] });
  removedBy(run, removal(1));
  await run.sweep();
  assert.equal(asks(run), 0);
  assert.deepEqual(kinds(run), ["followed-pull-waiting"]);
  assert.match(run.items()[0].act, /^nothing is needed while the board waits on the default branch/);
  assert.deepEqual(reasons(run), [`was thrown out of the merge queue: the merge queue's run failed in ui, which the default branch had red too (${RUN_URL}); not queued again: it waits for the default branch to mend ui`]);
  run.host.seedDefaultBranch(run.repo, [], { passing: ["ui"] });
  await run.sweep();
  assert.equal(asks(run), 1);
});

test("HEY-679: a followed failure first held back, then judged the change's own, names the failed test", async () => {
  const run = await approved();
  run.host.seedDefaultBranch(run.repo, [], { passing: [], pending: ["ui"] });
  removedBy(run, removal(1));
  await run.sweep();
  run.host.seedDefaultBranch(run.repo, [], { passing: ["ui"] });
  await run.sweep();
  assert.deepEqual(reasons(run), [`was thrown out of the merge queue: ${CAUSE}; the board queued it once more`]);
});

test("HEY-679: a run read only at the second try, held back and then judged the change's own, names the failed test", async () => {
  const run = await approved();
  run.host.seedDefaultBranch(run.repo, [], { passing: [], pending: ["ui"] });
  const { readQueueFailure } = run.host;
  run.host.readQueueFailure = async () => null;
  removedBy(run, removal(1));
  await run.sweep();
  run.host.readQueueFailure = readQueueFailure;
  run.clock.now += RETRY_MS;
  await run.sweep();
  run.host.seedDefaultBranch(run.repo, [], { passing: ["ui"] });
  await run.sweep();
  assert.match(reasons(run)[0], /^was thrown out of the merge queue: `ui` failed, first failing test: `opens the board`;/);
});
