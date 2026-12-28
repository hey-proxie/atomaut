/**
 * module: every open pull request of a ticket is watched in any phase, brought up to date with its base, or handed to a conflict round (A11-286)
 *
 * The pool over the fake code host, and the git stand-in over a clone that conflicts: no program is started.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { CONFLICT_1, finishedOnPull, logged, MERGE_WITH, nextStepQueue, until, URL, world } from "../fixtures/pool-base-merge-fixture.ts";
import { releasingAfter } from "../pool-settle/pool-settled-fixture.ts";
import { type Queue, replace } from "../queue/queue-entries-and-outcomes.ts";
import { finish, markRunning, markStarting } from "../queue/queue-transitions.ts";
import { logOf } from "../queue/run-log.ts";
import type { Git } from "../worktree-ready/index.types.ts";
import { KEY, NOW } from "./pool-base-merge-unheld-fixture.ts";


const unlisted = Promise.withResolvers<string>();
const hung: Git = () => unlisted.promise;

test("A11-286: a conflicting pull request of a ticket queued for its next step starts a conflict round that names the files, the base and the merge command, and the step waits until it has pushed", async () => {
  const { host, fixture, sweep, entry, events, asked } = world();
  host.branchUpdates.answers.set(URL, { kind: "conflict" });
  const nextStep = entry();
  await sweep();
  assert.equal(asked(), 1, "the host was asked to merge the base in first");
  assert.deepEqual([entry().phase, entry().rounds, entry().review], ["queued", 0, [{ repo: "agent-org", url: URL }]], "a round over the conflicting pull request, which is no round of the board's own (A11-374)");
  assert.equal(entry().feedback, [CONFLICT_1, `${URL} conflicts with its base branch main.`, "Merging main into it conflicted in a.txt.", MERGE_WITH].join("\n"));
  assert.deepEqual(entry().afterRound, nextStep, "the step it was queued for, as it was, waits behind the round");
  assert.deepEqual(events(), ["round"]);
  assert.deepEqual(logOf(fixture.store.get(), KEY).filter((event) => event.kind === "round").map((event) => (event.kind === "round" ? event.cause : "")), ["conflict"]);

  const before = fixture.store.get();
  await sweep();
  assert.equal(asked(), 1, "a second sweep at the same head asks nothing");
  assert.equal(fixture.store.get(), before, "and starts no second round");

  const pushed = finish(markRunning(markStarting(before, KEY, { now: NOW + 1 }), KEY, { workspace: "w2", pane: "w2:p1" }), KEY, { outcome: { kind: "ready-pr", prs: [{ repo: "agent-org", url: URL }] }, now: NOW + 2 });
  fixture.store.set(pushed);
  present(host.pullAt(URL), "the pull request at the url").feedback = {};
  await sweep();
  assert.deepEqual([entry().phase, entry().queuedAt, entry().steps, entry().review, entry().afterRound], ["queued", NOW, nextStep.steps, undefined, undefined], "the next step is back, and no longer waits");
  assert.deepEqual([entry().rounds, entry().conflictRounds], [0, { [URL]: 1 }], "the conflict round it took counts toward no cap, and toward the pull request's own count");
  assert.deepEqual(logOf(fixture.store.get(), KEY).at(-1), { kind: "requeued", why: "conflict-round", at: NOW });
});

test("A11-286: a round that ends asking a person keeps the next step waiting", async () => {
  const { host, fixture, sweep, entry } = world();
  host.branchUpdates.answers.set(URL, { kind: "conflict" });
  await sweep();
  const stash = entry().afterRound;
  assert.ok(stash !== undefined);
  const started = markStarting(fixture.store.get(), KEY, { now: NOW + 1 });
  const asking = finish(markRunning(started, KEY, { workspace: "w2", pane: "w2:p1" }), KEY, { outcome: { kind: "needs-human", reason: "which side wins?", escalation: "reserved" }, now: NOW + 2 });
  fixture.store.set(asking);
  present(host.pullAt(URL), "the pull request at the url").feedback = {};
  await sweep();
  assert.deepEqual([entry().phase, entry().afterRound], ["finished", stash], "it still waits");
});

test("A11-286: update-branch clears a behind pull request, and a conflicting one it merges, with no round, once for each head", async () => {
  const behind = world({ pull: { behind: true } });
  await behind.sweep();
  await behind.sweep();
  assert.deepEqual(behind.host.branchUpdates.asked, [{ url: URL, expectedHead: behind.head }], "asked once, for the head it was read at, however many sweeps read it");
  assert.deepEqual([behind.entry().phase, behind.entry().review, behind.entry().afterRound], ["queued", undefined, undefined], "no round");
  assert.deepEqual(behind.events(), ["behind"], "the card says so, once");

  const trivial = world({ pull: { conflicting: true } });
  await trivial.sweep();
  await trivial.sweep();
  assert.equal(trivial.asked(), 1);
  assert.deepEqual([trivial.entry().phase, trivial.entry().review, trivial.entry().afterRound], ["queued", undefined, undefined]);
  assert.deepEqual(trivial.events(), ["merging"]);
});

test("A11-286: a pull request that is neither behind nor conflicting is left alone, and so is one the host cannot update", async () => {
  const clean = world({ pull: {} });
  await clean.sweep();
  assert.deepEqual([clean.asked(), clean.events()], [0, []]);
  const noUpdate = world({ pull: { conflicting: true } });
  const pool = noUpdate.fixture.restart({ codeHost: { ...noUpdate.host, updateBranch: undefined } });
  await pool.watchFeedback();
  await pool.keptWatchDone();
  assert.deepEqual([noUpdate.asked(), noUpdate.events(), noUpdate.entry().review], [0, [], undefined]);
});

test("A11-286: a pull request that is behind or conflicts again at a new head is tried again", async () => {
  const { host, sweep, asked, events } = world({ pull: { behind: true } });
  await sweep();
  present(host.pullAt(URL), "the pull request at the url").head = "the-merge-commit";
  await sweep();
  present(host.pullAt(URL), "the pull request at the url").head = "main-moved-again";
  await sweep();
  assert.deepEqual([asked(), events()], [3, ["behind", "behind", "behind"]], "asked for each head, and the card says the step once for each");
  assert.deepEqual(host.branchUpdates.asked.map(({ expectedHead }) => expectedHead).slice(1), ["the-merge-commit", "main-moved-again"]);
});

test("A11-286: a running run's kept pull request waits and is never pushed to, and is answered once the run has ended", async () => {
  const running = (): Queue => markRunning(markStarting(nextStepQueue(), KEY, { now: NOW - 3 }), KEY, { workspace: "w1", pane: "w1:p1" });
  const { fixture, sweep, events, asked } = world({ queue: running() });
  await sweep();
  await sweep();
  assert.deepEqual([asked(), events()], [0, ["waiting"]], "no update asked of a branch whose worker holds a workspace, and the card says so once");
  fixture.store.set(finish(fixture.store.get(), KEY, { outcome: { kind: "needs-human", reason: "which side wins?", escalation: "reserved" }, now: NOW }));
  const parked = replace(fixture.store.get(), KEY, (run) => ({ ...run, workspace: "w1" }));
  fixture.store.set(parked);
  await sweep();
  assert.deepEqual([asked(), events()], [0, ["waiting"]], "a parked run still holds its workspace");
  fixture.store.set(replace(fixture.store.get(), KEY, ({ workspace: _closed, pane: _pane, ...run }) => run));
  await sweep();
  assert.deepEqual([asked(), events()], [1, ["waiting", "merging"]], "the run ended, and the pull request is answered at the same head");
});

test("A11-286: a stacked run's pull request and one in the merge queue are left to their own owners", async () => {
  const stacked = world({ queue: nextStepQueue({ stackBase: { key: "A11-0", repo: "agent-org", branch: "a11-0-below", sha: "a".repeat(40) } }) });
  await stacked.sweep();
  assert.deepEqual([stacked.asked(), stacked.events()], [0, []]);
  const queued = world({ pull: { conflicting: true, queue: { queued: true, removals: [] } } });
  await queued.sweep();
  assert.deepEqual([queued.asked(), queued.events()], [0, []]);
});

test("A11-286: a refused update is said once and tried again on the next sweep, and starts no round", async () => {
  const { host, sweep, entry, events, asked } = world();
  host.branchUpdates.answers.set(URL, { kind: "refused", reason: "Head branch was modified. Review and try the merge again." });
  const said = await logged(async () => { await sweep(); await sweep(); });
  assert.equal(asked(), 2, "asked again on the next sweep");
  assert.deepEqual([entry().review, entry().afterRound, events()], [undefined, undefined, []], "no round and nothing on the card");
  assert.equal(said.split("Head branch was modified").length - 1, 1, "and GitHub's line said once");
  host.branchUpdates.answers.delete(URL);
  await sweep();
  assert.deepEqual([asked(), events()], [3, ["merging"]], "once it merges, the card says so");
});

test("A11-286: a conflict at the base the last conflict round was started at, with the rounds used up, queues no round, and the card says so, once for the head", async () => {
  const { host, sweep, entry, events, asked } = world({ queue: (_head, base) => nextStepQueue({ rounds: 3, conflictBase: { [URL]: base } }) });
  host.branchUpdates.answers.set(URL, { kind: "conflict" });
  await sweep();
  await sweep();
  assert.deepEqual([entry().phase, entry().review, entry().afterRound, asked(), events()], ["queued", undefined, undefined, 1, ["capped"]]);
});

test("A11-374: a conflict at a base that moved since the last conflict round starts a round although the board's own rounds are used up, and counts toward none", async () => {
  const { host, sweep, entry, events } = world({ queue: nextStepQueue({ rounds: 3, conflictBase: { [URL]: "an-earlier-base" } }) });
  host.branchUpdates.answers.set(URL, { kind: "conflict" });
  await sweep();
  assert.deepEqual([entry().phase, entry().rounds, events()], ["queued", 3, ["round"]]);
  assert.match(entry().feedback ?? "", /^Conflict 1 on #7:\n/);
});

test("A11-286: a conflict whose files cannot be listed still starts the round, and says so", async () => {
  const { host, sweep, entry } = world({ listable: false });
  host.branchUpdates.answers.set(URL, { kind: "conflict" });
  await sweep();
  assert.equal(entry().feedback, [CONFLICT_1, `${URL} conflicts with its base branch main.`, "Merging main into it conflicted, and the board could not list the files.", MERGE_WITH].join("\n"));
});

test("A11-286: a run that ended asking a person, whose outcome names no pull request, is handed the round over the pull request an earlier outcome opened", async () => {
  const asking = finish(nextStepQueue(), KEY, { outcome: { kind: "needs-human", reason: "which side wins?", escalation: "reserved" }, now: NOW });
  const { host, sweep, entry } = world({ queue: asking });
  host.branchUpdates.answers.set(URL, { kind: "conflict" });
  await sweep();
  assert.deepEqual([entry().phase, entry().rounds, entry().review, entry().afterRound], ["queued", 0, [{ repo: "agent-org", url: URL }], undefined], "a round on the pull request, and no step to hold back");
  assert.match(entry().feedback ?? "", /^Conflict 1 on #7:\nhttps:\/\/github\.com\/a11ign\/agent-org\/pull\/7 conflicts with its base branch main\.\nMerging main into it conflicted in a\.txt\./);
});

test("A11-286: a finished run's own conflicting pull request is merged up to date first, and its round names the files once they are listed", async () => {
  const { host, pool, entry, events, asked } = world({ queue: finishedOnPull() });
  host.branchUpdates.answers.set(URL, { kind: "conflict" });
  await pool.watchFeedback();
  assert.equal(asked(), 1, "the base merge is asked for before any round");
  assert.equal(entry().phase, "finished", "and the round waits for the files of the conflict");
  await until(() => entry().phase === "queued", "the round starts once the files are listed");
  assert.equal(entry().feedback, [CONFLICT_1, `${URL} conflicts with its base branch main.`, "Merging main into it conflicted in a.txt.", MERGE_WITH].join("\n"));
  assert.deepEqual([entry().rounds, entry().afterRound, events()], [0, undefined, ["round"]]);
});

test("A11-286: a finished run's conflicting pull request that merges up to date starts no round, and the merge is no person's answer to a run that asked one", async () => {
  const queue = replace(finishedOnPull(), KEY, (entry) => ({ ...entry, outcomeHeads: { [URL]: "the-head-it-ended-on" } }));
  const { host, pool, entry, events, asked } = world({ queue });
  present(host.pullAt(URL), "the pull request at the url").head = "the-head-it-ended-on";
  await pool.watchFeedback();
  assert.deepEqual([asked(), entry().phase, entry().rounds, events()], [1, "finished", undefined, ["merging"]], "merged up to date, and no round");
  present(host.pullAt(URL), "the pull request at the url").head = "the-merge-commit";
  present(host.pullAt(URL), "the pull request at the url").feedback = {};
  await pool.watchFeedback();
  assert.equal(entry().outcomeHeads?.[URL], "the-merge-commit", "the run's outcome head follows the board's own push");
});

test("A11-286: a merge the host accepted that never moved the head is taken as a real conflict after ten minutes, and the round starts", async () => {
  const { host, sweep, entry, events, asked, clock } = world();
  await sweep();
  assert.deepEqual([asked(), events(), entry().review], [1, ["merging"], undefined], "the host said updated, and the pull request is read at the same head");
  clock.at += 9 * 60_000;
  await sweep();
  assert.deepEqual([asked(), events()], [1, ["merging"]], "inside the grace it waits");
  clock.at += 2 * 60_000;
  host.branchUpdates.answers.set(URL, { kind: "conflict" });
  await sweep();
  assert.deepEqual([asked(), events(), entry().rounds], [1, ["merging", "round"], 0], "past it the conflict is real, with no second ask of the host");
  assert.match(entry().feedback ?? "", /conflicted in a\.txt/);
});

test("A11-286: a refusal that lasts ten minutes on a conflicting pull request starts the round too", async () => {
  const { host, sweep, entry, asked, clock } = world();
  host.branchUpdates.answers.set(URL, { kind: "refused", reason: "Resource not accessible by integration" });
  await sweep();
  clock.at += 11 * 60_000;
  await sweep();
  assert.deepEqual([asked(), entry().phase, entry().rounds], [1, "queued", 0], "asked until the grace ran out, and then a round");
  assert.deepEqual(entry().review, [{ repo: "agent-org", url: URL }]);
});

test("A11-286: files that cannot be listed in a minute do not hold the round back", async () => {
  const { host, sweep, entry } = world({ git: hung, listingMs: 20 });
  host.branchUpdates.answers.set(URL, { kind: "conflict" });
  await releasingAfter(() => unlisted.resolve(""), async () => {
    await sweep();
    assert.match(entry().feedback ?? "", /could not list the files/);
    assert.equal(entry().phase, "queued");
  });
});

test("A11-286: a failure of the watch that runs again once the files are listed is said, and is no unhandled rejection", async () => {
  const queue = finishedOnPull();
  const { host, fixture, entry, head } = world({ queue });
  host.branchUpdates.answers.set(URL, { kind: "conflict" });
  let reads = 0;
  const failing = fixture.restart({ codeHost: { ...host, readPullFeedback: async (...arguments_: Parameters<typeof host.readPullFeedback>) => { if (arguments_[1] !== "") reads += 1; if (reads > 1) throw new Error("gh exploded\nsecond line"); return await host.readPullFeedback(...arguments_); } } });
  const said = await logged(async () => {
    await failing.watchFeedback();
    await until(() => reads > 1, "the second watch ran");
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
  assert.match(said, /could not be answered once its conflict was listed: gh exploded\n/);
  assert.ok(head.length > 0 && entry().phase === "finished");
});

test("HEY-537: the listing of a base merge's conflicts is registered as work under way until the round is decided", async () => {
  const listing = Promise.withResolvers<string>();
  const { host, pool, entry } = world({ queue: finishedOnPull(), git: () => listing.promise });
  host.branchUpdates.answers.set(URL, { kind: "conflict" });
  await releasingAfter(() => listing.resolve(""), async () => {
    await pool.watchFeedback();
    assert.ok(pool.workNames().includes(`${KEY}: the settling of a base merge of ${URL}`), pool.workNames().join("; "));
    assert.equal(entry().phase, "finished");
  });
});

test("A11-286: a finished run that starts a round for new review feedback is not pushed to first, and its worker is told of the conflict", async () => {
  const { host, pool, entry, asked } = world({ queue: finishedOnPull(), pull: { conflicting: true, feedbackAt: NOW, authors: ["carol"] } });
  host.branchUpdates.answers.set(URL, { kind: "conflict" });
  await pool.watchFeedback();
  assert.equal(asked(), 0, "the board did not merge the base under the round it starts");
  assert.equal(entry().feedback, [`${URL} conflicts with its base branch main.`, `New review feedback on ${URL}, the newest from carol.`].join("\n"));
});

test("A11-286: a behind pull request held red on main is not updated, and a parked run's own pull request waits for its wake, not for a worker", async () => {
  const held = world({ queue: (head) => replace(finishedOnPull(), KEY, (run) => ({ ...run, checkHeads: { [URL]: { head, step: "not-ours" } } })), pull: { behind: true } });
  await held.sweep();
  assert.deepEqual([held.asked(), held.events()], [0, []], "A11-215 updates it once main is green");
  const parked = world({ queue: replace(finishedOnPull(), KEY, (run) => ({ ...run, workspace: "w1" })) });
  await parked.sweep();
  assert.deepEqual([parked.asked(), parked.events()], [0, []], "no push, and no row that says it waits for a worker");
});

test("A11-286: a ticket the tracker settled while its round ran does not get its next step back", async () => {
  const { host, fixture, sweep, entry } = world();
  host.branchUpdates.answers.set(URL, { kind: "conflict" });
  await sweep();
  const started = markStarting(fixture.store.get(), KEY, { now: NOW + 1 });
  const pushed = finish(markRunning(started, KEY, { workspace: "w2", pane: "w2:p1" }), KEY, { outcome: { kind: "ready-pr", prs: [{ repo: "agent-org", url: URL }] }, now: NOW + 2 });
  fixture.store.set(replace(pushed, KEY, (run) => ({ ...run, trackerState: "completed" })));
  present(host.pullAt(URL), "the pull request at the url").feedback = {};
  await sweep();
  assert.deepEqual([entry().phase, entry().afterRound !== undefined], ["finished", true]);
});
