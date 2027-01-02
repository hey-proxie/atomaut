import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import type { CodeHost } from "../../../plugins/contracts/code-host.types.ts";
import { createFakeCodeHost, fakePullUrl } from "../../../plugins/fakes/code-host.ts";
import { retargetNote } from "../../board-view/pull-status-and-notes/run-notes.ts";
import { rebaseStacked } from "../../pool-tracker/pool-tracker.ts";
import { retargetStacked } from "../../pool-tracker/pool-tracker/retarget-stacked.ts";
import type { Entry, Queue } from "../../queue/queue-entries-and-outcomes.ts";
import { stackedRepositoryStandIn } from "../fixtures/stacked-repository-stand-in.test.support.ts";
import type { Release, StderrAct } from "../index.types.ts";
import type { PoolContext } from "../pool-context.types.ts";
import type { CallLog, StackedRunGiven, WorldOver } from "./pool-restack.types.ts";

const REPOSITORY = "a11ign/agent-org";
const BOTTOM = fakePullUrl(REPOSITORY, 1);
const NEXT = fakePullUrl(REPOSITORY, 2);
const TOP = fakePullUrl(REPOSITORY, 3);
const BOTTOM_BRANCH = "a11-1-the-bottom-member";
const NEXT_BRANCH = "a11-2-the-next-member";
const NEXT_HEAD = "b".repeat(40);
const MOVED_HEAD = "c".repeat(40);

/**
 * A finished run with `run.url` open, stacked on `run.blocker`'s branch.
 * @param run the run to build
 * @param run.key the ticket key of the run
 * @param run.url the address of the run's pull request
 * @param run.blocker the run below it in the stack
 * @param run.blocker.key the ticket key of the run below
 * @param run.blocker.branch the branch of the run below
 * @param run.over the fields laid over the run
 */
const stackedRun = (run: StackedRunGiven): Entry => {
  const { key, url, blocker, over = {} } = run;
  return ({
    ticket: { key, branch: `${key.toLowerCase()}-work` }, phase: "finished", outcome: { kind: "reviewed", prs: [{ repo: "agent-org", url }] }, pullStates: { [url]: "open" },
    blockers: [{ key: blocker.key, state: "started", status: "In Review", branch: blocker.branch, pulls: {} }],
    stackBase: { key: blocker.key, repo: "agent-org", branch: blocker.branch, sha: "d".repeat(40) }, ...over,
  }) as unknown as Entry;
};

/** The run of the bottom member, whose pull request merged. */
const bottomRun = (): Entry => ({ ticket: { key: "A11-1" }, phase: "finished", outcome: { kind: "reviewed", prs: [{ repo: "agent-org", url: BOTTOM }] }, pullStates: { [BOTTOM]: "merged" } }) as unknown as Entry;

const MERGE_COMMIT = "9".repeat(40);

/** What the clone of the repository answers of the merge below: the head holds it, it does not, or git lacks a commit. */
const HOLDS: Readonly<Record<string, string | null>> = { holds: null, lacks: "exit status 1", unknown: "fatal: Not a valid commit name" };

test("HEY-666: a pull request whose head holds the merge of the member below is not restacked, on this sweep or the next", async () => {
  const { sweep, run, updates, asked } = mergedWorld("holds");
  await sweep();
  await sweep();
  assert.deepEqual(updates(), []);
  assert.equal(run().retargets, undefined, "and gets no note");
  assert.deepEqual(asked, [`/clones/agent-org merge-base --is-ancestor ${MERGE_COMMIT} ${NEXT_HEAD}`], "asked once");
});

test("HEY-666: a pull request that holds the merge and nothing of its own is restacked, so that it is later closed", async () => {
  const made = mergedWorld("holds");
  present(made.host.pullAt(NEXT), "the pull request of the next stack member").files = [".changeset/next.md"];
  await assertRestacked("no file of its own", made);
});

test("HEY-666: a pull request that lacks the merge, or of which that cannot be told, is restacked", async () => {
  const cases = {
    "its head lacks the merge": mergedWorld("lacks"),
    "git lacks a commit": mergedWorld("unknown"),
    "the host names no merge commit": mergedWorld("holds", { mergeCommit: null }),
    "the repository has no clone here": mergedWorld("holds", { clones: {} as never }),
    "the host cannot read the merge": mergedWorld("holds", { codeHost: withoutMergeRead }),
    "the host cannot read the pull request's files": mergedWorld("holds", { codeHost: withoutFileRead }),
  };
  for (const [name, made] of Object.entries(cases)) await assertRestacked(name, made);
});

/** The code host `host` with no way to read how a pull request ended. */
const withoutMergeRead: NonNullable<WorldOver["codeHost"]> = (host) => ({ ...host, updateBranch: host.updateBranch, readPullMerge: undefined });

/** The code host `host` that answers nothing of a pull request's files. */
const withoutFileRead: NonNullable<WorldOver["codeHost"]> = (host) => ({ ...host, updateBranch: host.updateBranch, readPullFeedback: async () => null });

/** One sweep of the world `made`, the case `name`, restacks the next member and says so. */
async function assertRestacked(name: string, made: ReturnType<typeof mergedWorld>): Promise<void> {
  await made.sweep();
  assert.deepEqual(made.updates(), [`${NEXT} ${NEXT_HEAD}`], name);
  assert.deepEqual(made.run().retargets, { [NEXT]: "#2 restacked on main after #1 merged" }, name);
}

/**
 * A stack whose bottom member the code host says merged as `mergeCommit`, over a clone that answers `ancestry` to whether the next member's head holds it.
 * @param ancestry the case of {@link HOLDS}
 * @param over what the test sets over that
 * @param over.mergeCommit the commit the host names, or null for none
 * @param over.codeHost the code host the sweep uses, built from the fake one
 * @param over.clones the repositories the machine clones, by name
 */
function mergedWorld(ancestry: keyof typeof HOLDS, { mergeCommit = MERGE_COMMIT as string | null, codeHost = undefined as WorldOver["codeHost"], clones = { "agent-org": "/clones/agent-org" } } = {}) {
  const made = world({ codeHost });
  present(made.host.pullAt(BOTTOM), "the merged pull request").ended = { mergeCommit: mergeCommit ?? undefined };
  const asked: string[] = [];
  Object.assign(made.ctx.settings, { clones });
  Object.assign(made.ctx, { git: async (cwd: string, arguments_: string[]) => {
    asked.push(`${cwd} ${arguments_.join(" ")}`);
    const refusal = HOLDS[ancestry];
    if (refusal !== null) throw new Error(refusal);
    return "";
  } });
  return { ...made, asked };
}

/**
 * The code host answers that each pull request conflicts with its base.
 * @param host the fake code host to answer on
 * @param urls the addresses of the pull requests that conflict
 */
const conflicting = (host: ReturnType<typeof createFakeCodeHost>, ...urls: string[]): void => {
  for (const url of urls) host.branchUpdates.answers.set(url, { kind: "conflict" });
};

/**
 * The fake stack of #1 (merged into `main`), #2 above it on #1's branch, and #3 above #2 on #2's branch, a queue with the runs of #1 and #2, and a clock a test moves. `ctx` is the part of the pool's context the sweep reads. With `headAfterUpdate`, the code host moves a branch it updates to that head, as a merge of `main` into it would.
 * @param over what the test sets over the default world
 * @param over.entries the queue's entries, built from the bottom and next runs
 * @param over.codeHost the code host the sweep uses, built from the fake one
 * @param over.next fields laid over the next member's run
 * @param over.headAfterUpdate the head a branch moves to when the code host updates it
 */
function world(over: WorldOver = {}) {
  const host = createFakeCodeHost();
  host.seedPull(REPOSITORY, 1, { head: BOTTOM_BRANCH, state: "merged" });
  host.seedPull(REPOSITORY, 2, { head: NEXT_BRANCH, base: BOTTOM_BRANCH, files: ["src/the-next-member.ts"] });
  host.seedPull(REPOSITORY, 3, { head: "a11-3-the-top-member", base: NEXT_BRANCH });
  present(host.pullAt(NEXT), "the pull request of the next stack member").head = NEXT_HEAD;
  const { headAfterUpdate } = over;
  const moving: CodeHost = headAfterUpdate === undefined ? host : { ...host, updateBranch: (url, head) => { present(host.pullAt(url), "the pull request at the url").head = headAfterUpdate; return host.updateBranch(url, head); } };
  const entries = { bottom: bottomRun(), next: stackedRun({ key: "A11-2", url: NEXT, blocker: { key: "A11-1", branch: BOTTOM_BRANCH }, over: over.next }) };
  let queue: Queue = { entries: over.entries?.(entries) ?? [entries.bottom, entries.next] } as unknown as Queue;
  const context = {
    settings: { planner: null, stateDir: temporaryDirectory("pool-state-") }, codeHost: over.codeHost?.(host) ?? moving, store: { get: () => queue, set: (next: Queue) => { queue = next; } }, now: () => 1_000_000, stackMergeAsked: new Map(), restacked: new Map(), restackSaid: new Set<string>(), rebasing: new Set<string>(), baseMerges: new Map(),
  } as unknown as PoolContext;
  const run = (key = "A11-2"): Entry => present(queue.entries.find((entry) => entry.ticket.key === key), "the queue entry of a ticket key");
  const updates = () => host.branchUpdates.asked.map(({ url, expectedHead }) => `${url} ${expectedHead}`);
  return { host, ctx: context, run, queue: () => queue, updates, sweep: () => retargetStacked(context) };
}

test("A11-248: a merged bottom member makes the next one up be restacked once, and the card says so", async () => {
  const { host, sweep, run, updates } = world();
  await sweep();
  assert.equal(present(host.pullAt(NEXT), "the pull request of the next stack member").base, "main", "A11-106 moved its base to the default branch first");
  assert.deepEqual(updates(), [`${NEXT} ${NEXT_HEAD}`], "exactly one update, at the head that was read");
  assert.deepEqual(run().retargets, { [NEXT]: "#2 restacked on main after #1 merged" });
  assert.equal(retargetNote(run() as never), "#2 restacked on main after #1 merged", "and the card shows it");
  await sweep();
  present(host.pullAt(NEXT), "the pull request of the next stack member").head = MOVED_HEAD;
  await sweep();
  assert.equal(updates().length, 1, "a later sweep, and one after main and the branch moved, restack nothing more");
  assert.equal(present(run().retargets, "the retargets of the A11-2 run")[NEXT], "#2 restacked on main after #1 merged", "and the note stays");
});

test("A11-557: a plan step stacked on the pull request of the step before it is restacked on the default branch once that one merged, though no ticket owns the step below", async () => {
  const stepBase = { step: 1, repo: "agent-org", url: BOTTOM, branch: BOTTOM_BRANCH, head: "d".repeat(40) };
  const { host, sweep, run, updates } = world({ entries: ({ next }) => [next], next: { stepBase, blockers: undefined, stackBase: { key: "A11-2-step-1", repo: "agent-org", branch: BOTTOM_BRANCH, sha: "d".repeat(40) } } });
  await sweep();
  assert.equal(present(host.pullAt(NEXT), "the pull request of the next stack member").base, "main", "its base moved to the default branch first");
  assert.deepEqual(updates(), [`${NEXT} ${NEXT_HEAD}`], "and the default branch was merged into it, once, at the head that was read");
  assert.equal(present(run().retargets, "the retargets of the A11-2 run")[NEXT], "#2 restacked on main after #1 merged");
});

test("A11-248: a pull request is not restacked again after a restart that lost the board's memory, once its note says it was", async () => {
  const { sweep, updates, ctx } = world({ next: { retargets: { [NEXT]: "#2 restacked on main after #1 merged" } } });
  await sweep();
  assert.deepEqual(updates(), []);
  assert.deepEqual([...ctx.restacked], [[NEXT, { merged: BOTTOM, ownChangesAt: NEXT_HEAD }]], "no restack was made; the read of its files (it holds one of its own) is all the board remembers");
});

test("A11-248: a branch that already has the default branch is noted restacked, and is then handed to the arm bot as before", async () => {
  const { host, sweep, run, updates } = world();
  host.branchUpdates.answers.set(NEXT, { kind: "up-to-date" });
  host.stackMerges.facts.set(NEXT, { stacked: true });
  (host as unknown as CallLog).calls.length = 0;
  await sweep();
  assert.equal(updates().length, 1);
  assert.equal(present(run().retargets, "the retargets of the A11-2 run")[NEXT], "#2 restacked on main after #1 merged");
});

test("A11-248: a branch the restack moved is not handed to the arm bot in the same pass, and the head the run ended at moves with it", async () => {
  const { host, sweep, run } = world({
    next: { pullHeads: { [NEXT]: { head: NEXT_HEAD, approved: true, review: "approved", red: [], pending: [] } }, outcomeHeads: { [NEXT]: NEXT_HEAD } },
    headAfterUpdate: MOVED_HEAD,
  });
  host.stackMerges.facts.set(NEXT, { stacked: true });
  await sweep();
  assert.deepEqual(host.stackMerges.requests, [], "its approval is of the old head");
  assert.deepEqual(run().outcomeHeads, { [NEXT]: MOVED_HEAD }, "agent-org's own push is not read as a person's answer");
});

test("A11-248: a conflict starts the run's conflict round, whose feedback names the stack and the merged member, and the card says so", async () => {
  const { host, sweep, run, queue } = world();
  conflicting(host, NEXT);
  await sweep();
  assert.deepEqual(host.branchUpdates.asked.length, 1);
  assert.equal(run().phase, "queued", "the run left finished for a round");
  assert.equal(run().rounds, 0, "a conflict round is no round of the board's own (A11-374)");
  assert.equal(run().feedback, [
    "Conflict 1 on #2:",
    `${NEXT} conflicts with its base branch main.`,
    `A11-2 is stacked on A11-1; its pull request #1 (${BOTTOM}) merged into \`main\`, and merging \`main\` into ${NEXT} conflicted.`,
  ].join("\n"));
  assert.equal(run().retargets, undefined, "a run in a round shows the round, and the round's own words carry the conflict");
  assert.equal(queue().entries.filter((entry) => entry.ticket.key === "A11-2").length, 1);
});

test("A11-248: a conflict at the round cap, against the merged member the last conflict round was started against, starts no round, and the note says Respond to review starts another", async () => {
  const { host, sweep, run } = world({ next: { rounds: 3, conflictBase: { [NEXT]: `merged ${BOTTOM}` } } });
  conflicting(host, NEXT);
  await sweep();
  assert.equal(run().phase, "finished");
  assert.equal(present(run().retargets, "the retargets of the A11-2 run")[NEXT], "#2 conflicts with main after #1 merged, and the conflict rounds are used up: Respond to review starts another");
  await sweep();
  assert.equal(host.branchUpdates.asked.length, 1, "and the conflict is not asked about again");
});

test("A11-248: a conflict note is dropped once a round has moved the head", async () => {
  const { host, sweep, run } = world({ next: { rounds: 3, conflictBase: { [NEXT]: `merged ${BOTTOM}` } } });
  conflicting(host, NEXT);
  await sweep();
  present(host.pullAt(NEXT), "the pull request of the next stack member").head = MOVED_HEAD;
  await sweep();
  assert.equal(run().retargets, undefined);
});

test("A11-248: a pull request queued to merge, or already merged, is not updated", async () => {
  const { host, sweep } = world();
  host.stackMerges.facts.set(NEXT, { settled: "queued" });
  await sweep();
  assert.deepEqual(host.branchUpdates.asked, []);
});

test("A11-248: two conflicting members of one run share one round that names both, and neither is told the rounds are used up", async () => {
  const second = fakePullUrl(REPOSITORY, 4);
  const { host, sweep, run } = world({ next: { outcome: { kind: "reviewed", prs: [{ repo: "agent-org", url: NEXT }, { repo: "agent-org", url: second }] }, pullStates: { [NEXT]: "open", [second]: "open" } } });
  host.seedPull(REPOSITORY, 4, { head: "e".repeat(40), base: BOTTOM_BRANCH });
  conflicting(host, NEXT, second);
  await sweep();
  assert.equal(host.branchUpdates.asked.length, 2);
  assert.equal(run().conflictRounds?.[NEXT], 1, "one round, not one for each");
  assert.equal(run().rounds ?? 0, 0, "and it is no round of the board's own");
  assert.match(present(run().feedback, "the feedback of the A11-2 run"), new RegExp(String.raw`${NEXT} conflicts with its base branch main[\s\S]*${second} conflicts with its base branch main`));
});

test("A11-248: after a restart a conflict note does not stand in for the restack: the branch is updated again, and a conflict a person resolved reads as restacked", async () => {
  const note = "#2 conflicts with main after #1 merged, and the conflict rounds are used up: Respond to review starts another";
  const { host, sweep, run } = world({ next: { rounds: 3, conflictBase: { [NEXT]: `merged ${BOTTOM}` }, retargets: { [NEXT]: note } } });
  host.branchUpdates.answers.set(NEXT, { kind: "up-to-date" });
  await sweep();
  assert.equal(host.branchUpdates.asked.length, 1);
  assert.equal(present(run().retargets, "the retargets of the A11-2 run")[NEXT], "#2 restacked on main after #1 merged");
});

test("A11-248: a conflict note is dropped when the blocker leaves the queue, and a restacked note stays", async () => {
  const conflict = "#2 conflicts with main after #1 merged: a conflict round resolves it";
  const gone = world({ entries: ({ next }) => [next], next: { retargets: { [NEXT]: conflict } } });
  await gone.sweep();
  assert.equal(gone.run().retargets, undefined);
  const restacked = "#2 restacked on main after #1 merged";
  const stays = world({ entries: ({ next }) => [next], next: { retargets: { [NEXT]: restacked } } });
  await stays.sweep();
  assert.deepEqual(stays.run().retargets, { [NEXT]: restacked });
});

test("A11-248: a refusal is the card's note with GitHub's reason, and the next sweep tries again", async () => {
  const { host, sweep, run, updates } = world();
  host.branchUpdates.answers.set(NEXT, { kind: "refused", reason: "expected head sha didn't match current head ref" });
  await sweep();
  assert.equal(present(run().retargets, "the retargets of the A11-2 run")[NEXT], "#2 could not be restacked on main after #1 merged: expected head sha didn't match current head ref; atomaut tries again");
  host.branchUpdates.answers.delete(NEXT);
  await sweep();
  assert.equal(updates().length, 2, "a refusal does not count as done");
  assert.equal(present(run().retargets, "the retargets of the A11-2 run")[NEXT], "#2 restacked on main after #1 merged");
});

test("A11-248: with two members above, only the one directly above the merged member is restacked; the one above it follows its branch", async () => {
  const top = stackedRun({ key: "A11-3", url: TOP, blocker: { key: "A11-2", branch: NEXT_BRANCH } });
  const { host, sweep, run } = world({ entries: ({ bottom, next }) => [bottom, next, top] });
  await sweep();
  assert.deepEqual(host.branchUpdates.asked.map(({ url }) => url), [NEXT], "#3 has an open member below it, so it is not asked about");
  assert.equal(run("A11-3").retargets, undefined);
  assert.ok(!host.calls.includes(`stackMergeFactsOf ${TOP}`), "and its stack is not even read");
});

test("A11-248: a run whose blocker is not on the queue, or whose blocker's pull request is open, is left alone", async () => {
  const absent = world({ entries: ({ next }) => [next] });
  await absent.sweep();
  assert.deepEqual(absent.updates(), []);
  const open = world();
  present(open.host.pullAt(BOTTOM), "the pull request of the bottom member").state = "open";
  await open.sweep();
  assert.deepEqual(open.updates(), []);
  assert.equal(open.run().retargets, undefined);
});

/** What the board logs about its blocker while `act` runs, one entry per write to stderr. */
async function logged(act: StderrAct): Promise<string[]> {
  const lines: string[] = [];
  await captureStderr(lines, act);
  return lines.filter((line) => line.includes(" its blocker "));
}

/**
 * Keeps each write to stderr in `lines`, and restores stderr when `act` ends.
 * @param lines the writes kept, one entry each
 * @param act what runs while stderr is kept
 */
async function captureStderr(lines: string[], act: StderrAct): Promise<void> {
  const restore = keepStderr(lines);
  try {
    await act();
  } finally {
    restore();
  }
}

/**
 * Sends each write to stderr into `lines` instead.
 * @param lines the writes kept, one entry each
 * @returns the function that restores stderr
 */
function keepStderr(lines: string[]): Release {
  const write = process.stderr.write.bind(process.stderr);
  process.stderr.write = ((chunk: string | Uint8Array) => { lines.push(String(chunk)); return true; }) as typeof process.stderr.write;
  return () => { process.stderr.write = write; };
}

test("A11-248: a blocker that is not on the queue, or has no pull request in the stack's repository, is said once in the log and the run is left alone", async () => {
  const absent = world({ entries: ({ next }) => [next] });
  const absentLog = await logged(async () => { await absent.sweep(); await absent.sweep(); });
  assert.deepEqual(absentLog, ["ticket:serve: A11-2: its blocker A11-1 is not on the queue, so its pull request is left as it is when the member below merges\n"], "said once, over two sweeps");
  const bare = world({ entries: ({ next }) => [{ ...bottomRun(), outcome: { kind: "reviewed", prs: [] } } as unknown as Entry, next] });
  const bareLog = await logged(async () => { await bare.sweep(); await bare.sweep(); });
  assert.deepEqual(bareLog, ["ticket:serve: A11-2: its blocker A11-1 has no pull request in agent-org, so its pull request is left as it is when the member below merges\n"]);
  assert.deepEqual([...absent.updates(), ...bare.updates()], []);
});

test("A11-248: a run that is not finished, one with a workspace open, and one a merge of its blocker's branch is under way in are left alone", async () => {
  const running = world({ next: { phase: "running" } });
  await running.sweep();
  assert.deepEqual(running.updates(), []);
  const open = world({ next: { workspace: "w1" } });
  await open.sweep();
  assert.deepEqual(open.updates(), [], "the worker's next push would be refused");
  const merging = world();
  merging.ctx.rebasing.add("A11-2");
  await merging.sweep();
  assert.deepEqual(merging.updates(), []);
  merging.ctx.rebasing.delete("A11-2");
  await merging.sweep();
  assert.equal(merging.updates().length, 1, "and the restack is made once they are over");
});

/** A run of the next member that ended as `kind` with its pull request still open. An outcome that is no result names no pull request, so the run holds it as one it opened. */
const endedAs = (kind: string) => ({ outcome: { kind }, opened: [{ repo: "agent-org", url: NEXT }] });

test("HEY-90: a run a person stopped, one that concluded and one whose ticket the tracker settled are not restacked from their record", async () => {
  const leftAlone = { stopped: endedAs("stopped"), done: endedAs("done"), completed: { trackerState: "completed" } };
  const seen = await Promise.all(Object.entries(leftAlone).map(async ([name, next]) => {
    const { host, sweep, updates } = world({ next });
    await sweep();
    return [name, { updates: updates(), base: present(host.pullAt(NEXT), "the pull request of the next stack member").base }];
  }));
  const baseMovedAndNothingMerged = { updates: [], base: "main" };
  assert.deepEqual(Object.fromEntries(seen), { stopped: baseMovedAndNothingMerged, done: baseMovedAndNothingMerged, completed: baseMovedAndNothingMerged });
});

test("HEY-90: a restack held back for a stopped run is not recorded as made: it is made once the run's outcome is a result again", async () => {
  const { sweep, updates, run } = world({ next: endedAs("stopped") });
  await sweep();
  assert.deepEqual(updates(), []);
  Object.assign(run(), { outcome: { kind: "reviewed", prs: [{ repo: "agent-org", url: NEXT }] } });
  await sweep();
  assert.deepEqual(updates(), [`${NEXT} ${NEXT_HEAD}`]);
});

test("HEY-90: a ticket the tracker settles while the sweep is reading is not restacked", async () => {
  const { sweep, updates, run } = world({ codeHost: (fake) => ({ ...fake, stackMergeFactsOf: async (url) => {
    Object.assign(run(), { trackerState: "completed" });
    return fake.stackMergeFactsOf(url);
  } }) });
  await sweep();
  assert.deepEqual(updates(), []);
});

test("HEY-90: a stopped run keeps the note that it was restacked and drops a conflict note", async () => {
  const restacked = "#2 restacked on main after #1 merged";
  const stays = world({ next: { ...endedAs("stopped"), retargets: { [NEXT]: restacked } } });
  await stays.sweep();
  assert.deepEqual(stays.run().retargets, { [NEXT]: restacked });
  const conflict = "#2 conflicts with main after #1 merged: a conflict round resolves it";
  const gone = world({ next: { ...endedAs("stopped"), retargets: { [NEXT]: conflict } } });
  await gone.sweep();
  assert.equal(gone.run().retargets, undefined);
});

test("A11-248: a code host that cannot update a branch restacks nothing, and the sweep still records the notes of the bases", async () => {
  const { host, sweep, run } = world({ codeHost: (fake) => ({ ...fake, updateBranch: undefined }) });
  await sweep();
  assert.deepEqual(host.branchUpdates.asked, []);
  assert.equal(present(host.pullAt(NEXT), "the pull request of the next stack member").base, "main", "the base was still moved");
  assert.equal(run().retargets, undefined);
});

test("A11-248: a pull request the code host cannot read keeps the restack note it had", async () => {
  const note = "#2 conflicts with main after #1 merged: a conflict round resolves it";
  const { host, sweep, run } = world({ next: { retargets: { [NEXT]: note } }, codeHost: (fake) => ({ ...fake, stackMergeFactsOf: async (url) => (url === NEXT ? null : fake.stackMergeFactsOf(url)) }) });
  await sweep();
  assert.deepEqual(host.branchUpdates.asked, []);
  assert.deepEqual(run().retargets, { [NEXT]: note });
});

test("A11-248: a note about a pull request's base comes first, and the pull request is not restacked", async () => {
  const stale = `Needs retarget: ${NEXT} still targets ${BOTTOM_BRANCH}, whose branch is gone: retarget it by hand`;
  const { host, sweep, run } = world({ codeHost: (fake) => ({ ...fake, sweepRetargets: async () => ({ [NEXT]: stale }) }) });
  await sweep();
  assert.deepEqual(host.branchUpdates.asked, []);
  assert.deepEqual(run().retargets, { [NEXT]: stale });
});

test("A11-248: the member above the restacked one follows its branch: agent-org's merge of a moved blocker branch brings the default branch up the stack", async () => {
  const root = temporaryDirectory("restack-climb-");
  const repository = stackedRepositoryStandIn({ blocker: NEXT_BRANCH, own: "a11-3-work" });
  const [clone, worktree] = [join(root, "clone"), join(root, "worktrees", "A11-3", "agent-org")];
  for (const path of [clone, worktree]) mkdirSync(path, { recursive: true });
  const sha = repository.branchedAt;
  const top = stackedRun({ key: "A11-3", url: TOP, blocker: { key: "A11-2", branch: NEXT_BRANCH } });
  const { host, ctx, run, sweep } = world({ entries: ({ bottom, next }) => [bottom, next, { ...top, stackBase: { ...present(top.stackBase, "the stack base of the top run"), sha } }] });
  Object.assign(ctx, { git: repository.git, settings: { clones: { "agent-org": clone }, worktreeRoot: join(root, "worktrees"), stateDir: join(root, "state") } });

  await sweep();
  assert.deepEqual(host.branchUpdates.asked.map(({ url }) => url), [NEXT], "atomaut restacked the member above the merged one");
  const moved = repository.moveBlocker("main.txt", "main moved\n");

  await rebaseStacked(ctx);
  assert.equal(repository.parents(repository.onOrigin("a11-3-work"))[1], moved, "the restacked member's new head is merged into the member above it");
  assert.equal(host.branchUpdates.asked.length, 1, "and the code host was not asked to update it");
  assert.equal(present(run("A11-3").stackBase, "the stack base of the A11-3 run").sha, moved, "and the run is branched from that head now");
});
