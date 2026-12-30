/**
 * The host's own programs are named in protected-paths.json, where the hook refuses a worker's write to them.
 * The transcript of a session is found by its session id, not by the project folder it is filed under.
 * A worker mid-turn can wait on a prompt while its pane quotes the trust dialog for its own folder, which a restarted pool could misread.
 * Herdr has a service, and a machine without one spawns the server directly, so the session's server is started with no systemd-run.
 * The stop hook judges an outcome file stale by its time, so a file written before the run parked is refused at a stop.
 * A test holding a blockers read must not wait with `settled()`, since that waits for this very read.
 * The runs a tick starts are listed working, so the extra passes it takes to start them do not read them as gone.
 * The tracker read is what re-reads a waiting run's blockers, so a branch's push is seen on the next read, as on the server's cadence.
 * A pane that cannot be read leaves the idle clock to decide alone: with a shell shown on it the run would be waiting.
 * The stop hook records the question a Grill turn ended with, beside the outcome file the agent did not write.
 */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import type { TicketSource } from "../../../plugins/contracts/tracker.types.ts";
import type { PullState } from "../../../plugins/contracts/tracker-records.types.ts";
import { rebaseNote } from "../../board-view/pull-status-and-notes/stack-notes.ts";
import { runStatus } from "../../board-view/pull-status-and-notes/status-and-holds.ts";
import { waitNote } from "../../board-view/pull-status-and-notes/waits-text.ts";
import { type Outcome } from "../../queue/queue-entries-and-outcomes.ts";
import { PLAN_BODY, PLAN_NAME } from "../fixtures/plan-and-ci-fixture/followed-tracker.test.support.ts";
import { FINISHED_WATCHED, PULL, stackedRunOverStandIn } from "../fixtures/pull-and-reviewer-fixture/stacked-repositories.test.support.ts";
import { settled, setup } from "../fixtures/run-setup-fixture.test.support.ts";
import { source } from "../fixtures/run-setup-fixture/default-tracker.test.support.ts";
import { closes } from "../fixtures/run-setup-fixture/herdr-screens-and-calls.test.support.ts";
import { PLANNER } from "../fixtures/run-setup-fixture/planner-settings.test.support.ts";
import { stackedRepositoryStandIn } from "../fixtures/stacked-repository-stand-in.test.support.ts";
import { endWith } from "../fixtures/tracker-and-writer-fixture.test.support.ts";
import { planTracker } from "../fixtures/tracker-and-writer-fixture/planning-run.test.support.ts";
import { herdrName, ticketDirectory } from "../pool.ts";

test("HEY-529: a run whose blocker has an open pull request in its planned repository starts at the next pass, told to build on its branch; one with no planned repository waits for the merge", async () => {
  const draft = "https://github.com/acme/nbl-ui-netbox/pull/12";
  const pulls: Record<string, PullState> = { [draft]: "open" };
  const tracker: TicketSource = { ...source, blockers: async (keys) => new Map(keys.map((key) => [key, key === "NBF-1" ? []
    : [{ key: "NBF-1", state: pulls[draft] === "merged" ? "completed" : "started", status: "In Review", branch: "nbf-1-fit", pulls: { ...pulls } }]])) };
  const { pool, entry, settings, store } = setup({ max: 3, keys: ["NBF-2", "NBF-3"], tickets: {}, source: tracker });
  store.set({ ...store.get(), entries: store.get().entries.map((storeEntry) => (storeEntry.ticket.key === "NBF-2" ? { ...storeEntry, plannedRepo: "nbl-ui-netbox" } : storeEntry)) });
  await pool.tick();
  assert.deepEqual([entry("NBF-2").phase, entry("NBF-3").phase], ["running", "queued"]);
  assert.equal(runStatus(entry("NBF-3"), store.get().entries), "blocked");
  assert.equal(waitNote(entry("NBF-3"), store.get().entries), "Waits for NBF-1: no repository is planned for this ticket, so it cannot stack");
  const brief = readFileSync(join(ticketDirectory(settings, "NBF-2"), "brief.md"), "utf8");
  assert.ok(brief.includes(`- NBF-1: ${draft}, on branch \`nbf-1-fit\``), "the brief names the branch it builds on");
  assert.ok(brief.includes("Open no pull request while the pull request of the branch you build on is open"), "and says to wait for the merge before opening");
  pulls[draft] = "merged";
  await pool.refreshTracker();
  await pool.tick();
  assert.equal(entry("NBF-3").phase, "running", "once the blocker's pull request has merged, the other starts on the default branch");
});

test("HEY-184: a ticket in a project that names a repository is planned for it, and starts on its blocker once that branch is pushed, with no pull request", async () => {
  const repository = stackedRepositoryStandIn();
  const clone = temporaryDirectory("ticket-pool-stacked-branch-");
  repository.forget("nbf-1-fit");
  const tracker: TicketSource = { ...source,
    blockers: async (keys) => new Map(keys.map((key) => [key, [{ key: "NBF-1", state: "started", status: "In Progress", branch: "nbf-1-fit", pulls: {} }]])),
    projectSummaries: async (keys) => new Map(keys.map((key) => [key, "github.com/a11ign/nbl-ui-netbox"])) };
  const { pool, entry, settings, store } = setup({ max: 3, keys: ["NBF-2"], tickets: {}, source: tracker, clones: { "nbl-ui-netbox": clone }, git: repository.git });
  await pool.tick();
  assert.equal(entry("NBF-2").projectRepo, "nbl-ui-netbox", "the project's address names the repository, which is this machine's clone");
  assert.equal(entry("NBF-2").phase, "queued", "the blocker's branch is not pushed yet: the run waits");
  assert.equal(runStatus(entry("NBF-2"), store.get().entries), "blocked");
  assert.equal(waitNote(entry("NBF-2"), store.get().entries), "Waits for NBF-1 to push its branch");
  repository.moveBlocker("blocker.txt", "one\n");
  await pool.refreshTracker();
  await pool.tick();
  assert.equal(entry("NBF-2").phase, "running", "pushed, with no pull request: the run starts on it");
  const nbf2BriefPath = join(ticketDirectory(settings, "NBF-2"), "brief.md");
  assert.ok(readFileSync(nbf2BriefPath, "utf8").includes("- NBF-1: its branch `nbf-1-fit` is pushed in `nbl-ui-netbox`; there is no pull request yet"));
});

test("HEY-529: a ticket behind a blocker with nothing pushed is planned at once, and only its building run is held", async () => {
  const tracker: TicketSource = { ...planTracker().tracker,
    blockers: async (keys) => new Map(keys.map((key) => [key, [{ key: "A11-1", state: "started", status: "In Progress", branch: "a11-1-fit", pulls: {} }]])) };
  const made = setup({ max: 1, keys: ["NBF-1"], tickets: PLANNER, source: tracker, planFirst: ["NBF-1"] });
  await made.pool.tick();
  assert.deepEqual([made.entry("NBF-1").phase, made.entry("NBF-1").plan === undefined], ["running", false], "the planning run starts");
  const directory = ticketDirectory(made.settings, "NBF-1");
  writeFileSync(join(directory, "plan", PLAN_NAME("NBF-1")), PLAN_BODY);
  await endWith(made, { dir: directory, name: herdrName("NBF-1"), outcome: { kind: "planned" } });
  await settled();
  assert.deepEqual([made.entry("NBF-1").phase, made.entry("NBF-1").plan], ["queued", undefined], "its building run is queued");
  assert.equal(runStatus(made.entry("NBF-1"), made.store.get().entries), "blocked");
});

/** Nothing was merged into the branch of the `swept` run or pushed, its blocker's head is only seen, and no round or note came of it. */
function assertLeftAlone(swept: Awaited<ReturnType<typeof sweptAfterTheBlockerMoved>>) {
  const { entry, repo, branchedAt, own, moved } = swept;
  assert.equal(repo.head(), own, "nothing is merged into its branch");
  assert.equal(repo.onOrigin("nbf-2"), own, "nothing is pushed into its pull request");
  assert.deepEqual(entry("NBF-2").stackBase, { key: "NBF-1", repo: "nbl-ui-netbox", branch: "nbf-1-fit", sha: branchedAt, seen: moved }, "no merge and no conflict is recorded");
  assert.deepEqual([entry("NBF-2").phase, entry("NBF-2").rounds, entry("NBF-2").feedback], ["finished", undefined, undefined], "no round is queued");
  assert.equal(rebaseNote(entry("NBF-2")), null);
}

/** One ending of each kind that concludes a run with nothing more to do. */
const CONCLUDED_OUTCOMES: readonly Outcome[] = [{ kind: "checked", reason: "nothing to change" }, { kind: "done", reason: "it holds", evidence: [] }, { kind: "planned" }];

/** NBF-2 finished with its pull request open and its workspace closed, ended as `outcome`, then its blocker's branch moved by writing `file`, and swept. */
async function sweptAfterTheBlockerMoved(outcome: Outcome, file = "blocker.txt") {
  const run = stackedRunOverStandIn();
  run.setRun({ ...FINISHED_WATCHED, outcome, review: [PULL] });
  const own = run.repo.head();
  const moved = run.moveBlocker(file, "one\ntwo\n");
  await run.pool.rebaseStacked();
  return { ...run, own, moved };
}

/**
 * NBF-2 with a conflict on its record and a newer head on its blocker's branch, swept while `change` is written to the run as the sweep asks git whether
 * the recorded head was merged in by hand, which it does before it merges the newer one.
 */
async function sweptWhileChanged(change: Record<string, unknown>) {
  const run = stackedRunOverStandIn((git) => (cwd, commandArguments) => {
    if (commandArguments[0] === "merge-base" && commandArguments.at(-1) === "HEAD") changeRun();
    return git(cwd, commandArguments);
  });
  const own = run.repo.head();
  const stackBase = conflictedBase(run.branchedAt, run.moveBlocker("blocker.txt", "one\ntwo\n"));
  run.setRun({ ...FINISHED_WATCHED, stackBase });
  run.moveBlocker("blocker.txt", "one\ntwo\nthree\n");
  const changeRun = () => run.setRun(change);
  await run.pool.rebaseStacked();
  return { ...run, own };
}

/** NBF-2 with a conflict on its record, whose head was then merged into its branch by hand and pushed, standing as `fields` say. */
function handMergedRun(fields: Record<string, unknown>) {
  const run = stackedRunOverStandIn();
  const conflicted = run.moveBlocker("blocker.txt", "one\ntwo\n");
  const merged = run.repo.mergeByHand(conflicted, "");
  run.setRun({ ...FINISHED_WATCHED, ...fields, stackBase: conflictedBase(run.branchedAt, conflicted) });
  return { ...run, merged, conflicted };
}

/** NBF-2's record of a stack branched at `sha` whose merge of the blocker's `head` conflicted. */
const conflictedBase = (sha: string, head: string) => ({ key: "NBF-1", repo: "nbl-ui-netbox", branch: "nbf-1-fit", sha, conflict: { head, files: ["blocker.txt"] } });

test("A11-150: a stacked run's blocker branch that moved is merged in by atomaut once its worker has stopped, and only noted while it runs", async () => {
  const { repo, pool, entry, branchedAt, setRun, moveBlocker } = stackedRunOverStandIn();
  const own = repo.head();
  setRun({ phase: "running", outcome: undefined, workspace: "w1" });
  const moved = moveBlocker("blocker.txt", "one\ntwo\n");
  await pool.rebaseStacked();
  assert.equal(repo.parents()[0], branchedAt, "a live worker's branch is left alone");
  assert.equal(entry("NBF-2").stackBase?.seen, moved);
  assert.equal(rebaseNote(entry("NBF-2")), "Will have NBF-1 merged in when the worker stops");
  setRun(FINISHED_WATCHED);
  await pool.rebaseStacked();
  assert.equal(repo.parents()[1], moved, "the blocker's new head is merged into the run's branch");
  assert.equal(repo.parents()[0], own, "the run's own commit is the first parent");
  assert.equal(repo.tracked("nbf-2"), repo.head(), "its own branch is pushed");
  assert.deepEqual(entry("NBF-2").stackBase, { key: "NBF-1", repo: "nbl-ui-netbox", branch: "nbf-1-fit", sha: moved, merged: { from: branchedAt, to: moved, at: 100 } });
  assert.equal(rebaseNote(entry("NBF-2")), `Merged NBF-1 into the branch by atomaut (${branchedAt.slice(0, 7)} → ${moved.slice(0, 7)})`);
});

test("A11-150: a stacked run whose blocker's moved branch conflicts with it is handed a conflict round by agent-org, and no person is asked", async () => {
  const { repo, pool, entry, worktree, branchedAt, setRun, moveBlocker } = stackedRunOverStandIn();
  setRun(FINISHED_WATCHED);
  const before = repo.head();
  const moved = moveBlocker("ticket.txt", "theirs\n");
  await pool.rebaseStacked();
  assert.deepEqual(entry("NBF-2").stackBase, { key: "NBF-1", repo: "nbl-ui-netbox", branch: "nbf-1-fit", sha: branchedAt, seen: moved, conflict: { head: moved, files: ["ticket.txt"] } },
    "still at the commit it was branched from, conflicted against the new head");
  assert.equal(repo.head(), before, "the merge is aborted, and the run's branch is as it was");
  assert.equal(await repo.git(worktree, ["status", "--porcelain"]), "", "no merge is left in progress");
  assert.deepEqual([entry("NBF-2").phase, entry("NBF-2").rounds], ["queued", 0], "the conflict round is queued for the run's own worker, and is no round of the board's own (A11-374)");
  assert.equal(entry("NBF-2").feedback, `Conflict 1 on #2:\n${PULL.url} conflicts with its base branch nbf-1-fit.\nMerging NBF-1's branch \`nbf-1-fit\` conflicted in ticket.txt.`);
  assert.equal(rebaseNote(entry("NBF-2")), "Resolving a conflict with NBF-1 in ticket.txt", "the board names the conflict, not a person");
});

test("A11-150: a parked run's workspace is open, so the sweep merges nothing into its worktree; its round merges the base when it starts", async () => {
  const { repo, pool, entry, branchedAt, setRun, moveBlocker, fakeHerdr } = stackedRunOverStandIn();
  setRun({ phase: "finished", outcome: { kind: "needs-human", reason: "which colour?" }, review: [PULL], workspace: "w1", finishedAt: 1 });
  const before = repo.head();
  moveBlocker("ticket.txt", "theirs\n");
  await pool.rebaseStacked();
  assert.equal(repo.head(), before, "the worktree is left as it was");
  assert.deepEqual([entry("NBF-2").phase, entry("NBF-2").rounds, entry("NBF-2").stackBase?.sha], ["finished", undefined, branchedAt]);
  assert.equal(closes(fakeHerdr, "w1"), 0, "the parked workspace is not closed by the sweep");
});

test("A11-150: a conflicting merge at the board's round cap, at the head the last conflict round was started against, starts no worker's round: the cap round's deciding agent decides (A11-495), and the card names the cap only while the run is handed back", async () => {
  const { pool, entry, setRun, moveBlocker } = stackedRunOverStandIn();
  const moved = moveBlocker("ticket.txt", "theirs\n");
  setRun({ ...FINISHED_WATCHED, rounds: 3, conflictBase: { [PULL.url]: `NBF-1 ${moved}` } });
  await pool.rebaseStacked();
  assert.deepEqual([entry("NBF-2").phase, entry("NBF-2").rounds, entry("NBF-2").handedBack, entry("NBF-2").capRound !== undefined], ["queued", 3, undefined, true], "the deciding agent's round is queued, and no person is handed the run");
  assert.deepEqual(entry("NBF-2").stackBase?.conflict, { head: moved, files: ["ticket.txt"], capped: 3 });
  assert.equal(rebaseNote(entry("NBF-2")), null, "no Respond to review is offered while the deciding agent decides");
  assert.equal(rebaseNote({ ...entry("NBF-2"), handedBack: "x" }), "The board's 3 rounds are used up before the merge with NBF-1 was resolved: Respond to review starts another", "a run handed back still reads it");
});

test("A11-150: a finished run with no pull request is merged in when its blocker moves, and a conflict there starts no round", async () => {
  const { repo, pool, entry, branchedAt, setRun, moveBlocker } = stackedRunOverStandIn();
  setRun({ phase: "finished", outcome: { kind: "needs-human", reason: "no access to open one" }, workspace: undefined, finishedAt: 1 });
  const moved = moveBlocker("blocker.txt", "one\ntwo\n");
  await pool.rebaseStacked();
  assert.equal(repo.parents()[1], moved, "the blocker's new head is merged in, as for any stacked run");
  assert.deepEqual(entry("NBF-2").stackBase, { key: "NBF-1", repo: "nbl-ui-netbox", branch: "nbf-1-fit", sha: moved, merged: { from: branchedAt, to: moved, at: 100 } });
});

test("HEY-125: a moved blocker branch is not merged into the branch of a run a person stopped", async () => {
  assertLeftAlone(await sweptAfterTheBlockerMoved({ kind: "stopped" }));
});

test("HEY-125: a moved blocker branch that conflicts records no conflict for a run a person stopped, and starts no round", async () => {
  assertLeftAlone(await sweptAfterTheBlockerMoved({ kind: "stopped" }, "ticket.txt"));
});

test("HEY-125: a moved blocker branch is not merged into the branch of a run that concluded", async () => {
  for (const outcome of CONCLUDED_OUTCOMES) assertLeftAlone(await sweptAfterTheBlockerMoved(outcome));
});

test("HEY-125: a conflict merged in by hand is still cleared for a run a person stopped", async () => {
  const { pool, entry, repo, merged, conflicted } = handMergedRun({ outcome: { kind: "stopped" } });
  await pool.rebaseStacked();
  assert.deepEqual([entry("NBF-2").stackBase?.conflict, entry("NBF-2").stackBase?.sha, rebaseNote(entry("NBF-2"))], [undefined, conflicted, null]);
  assert.deepEqual([repo.head(), repo.onOrigin("nbf-2")], [merged, merged], "clearing writes nothing into the branch");
});

test("HEY-125: a conflict merged in by hand is still cleared for a run the tracker settled, its blocker's branch deleted", async () => {
  const { pool, entry, repo, clone, merged, conflicted } = handMergedRun({ trackerState: "completed" });
  await repo.git(clone, ["push", "-q", "origin", "--delete", "nbf-1-fit"]);
  await pool.rebaseStacked();
  assert.deepEqual([entry("NBF-2").stackBase?.conflict, entry("NBF-2").stackBase?.sha, rebaseNote(entry("NBF-2"))], [undefined, conflicted, null]);
  assert.deepEqual([repo.head(), repo.onOrigin("nbf-2")], [merged, merged], "clearing writes nothing into the branch");
});

test("HEY-125: a finished run the board does not leave alone still has the moved blocker merged in and pushed", async () => {
  const { repo, moved } = await sweptAfterTheBlockerMoved({ kind: "needs-human", reason: "which colour?" });
  assert.equal(repo.parents()[1], moved);
  assert.equal(repo.onOrigin("nbf-2"), repo.head());
});

test("HEY-125: a run settled or queued again while the sweep looks for a hand-made merge is not merged into", async () => {
  for (const change of [{ trackerState: "completed" }, { phase: "queued" }]) {
    const { repo, own } = await sweptWhileChanged(change);
    assert.deepEqual([repo.head(), repo.onOrigin("nbf-2")], [own, own], `${JSON.stringify(change)}: nothing is merged or pushed`);
  }
});

test("A11-150: a draft run whose blocker's moved branch conflicts records nothing and starts no round: its approval merges the base in", async () => {
  const { repo, pool, entry, branchedAt, setRun, moveBlocker } = stackedRunOverStandIn();
  setRun({ phase: "finished", outcome: { kind: "draft-pr", prs: [PULL] }, workspace: undefined, finishedAt: 1 });
  const before = repo.head();
  const moved = moveBlocker("ticket.txt", "theirs\n");
  await pool.rebaseStacked();
  assert.equal(repo.head(), before, "the merge is aborted, and the branch is as it was");
  assert.deepEqual([entry("NBF-2").phase, entry("NBF-2").rounds, entry("NBF-2").stackBase], ["finished", undefined, { key: "NBF-1", repo: "nbl-ui-netbox", branch: "nbf-1-fit", sha: branchedAt, seen: moved }],
    "the head is seen, not recorded as a conflict: no note claims a round that does not exist");
  assert.equal(rebaseNote(entry("NBF-2")), null);
});

test("A11-150: a conflict the run's worker resolved by merging the blocker's branch in is cleared by the next sweep, and the run is branched from that head", async () => {
  const { repo, pool, entry, worktree, setRun, moveBlocker } = stackedRunOverStandIn();
  setRun(FINISHED_WATCHED);
  const moved = moveBlocker("ticket.txt", "theirs\n");
  await pool.rebaseStacked();
  assert.deepEqual(entry("NBF-2").stackBase?.conflict, { head: moved, files: ["ticket.txt"] }, "the conflict is recorded first");
  await assert.rejects(repo.git(worktree, ["merge", "--no-edit", "origin/nbf-1-fit"]), "its own merge conflicts too");
  repo.mergeByHand(moved, "both\n");
  setRun(FINISHED_WATCHED);
  await pool.rebaseStacked();
  assert.equal(entry("NBF-2").stackBase?.conflict, undefined, "no conflict is named once its head is in the branch");
  assert.equal(entry("NBF-2").stackBase?.sha, moved, "the run is branched from the head the worker merged in");
});
