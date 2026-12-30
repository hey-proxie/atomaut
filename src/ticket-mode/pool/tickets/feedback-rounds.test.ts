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
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import { runStatus } from "../../board-view/pull-status-and-notes/status-and-holds.ts";
import { waitNote } from "../../board-view/pull-status-and-notes/waits-text.ts";
import { finish, pauseQueue, recordPullStates, resumeQueue } from "../../queue/queue-transitions.ts";
import { eachCaseAsync } from "../fixtures/each-case.test.support.ts";
import { parkedOnQuestion } from "../fixtures/plan-and-ci-fixture.test.support.ts";
import { batchTracker } from "../fixtures/plan-and-ci-fixture/batch-with-questions.test.support.ts";
import { draftRun, readyPrRun, readyRun } from "../fixtures/pull-and-reviewer-fixture.test.support.ts";
import { feedbackPull, ghFor } from "../fixtures/pull-and-reviewer-fixture/described-pulls.test.support.ts";
import { briefWithoutAdvice, roundStarted, watchRound } from "../fixtures/pull-and-reviewer-fixture/feedback-rounds.test.support.ts";
import { planFiles } from "../fixtures/pull-and-reviewer-fixture/plan-files.test.support.ts";
import { at, captureStderr, settled, setup } from "../fixtures/run-setup-fixture.test.support.ts";
import { closes } from "../fixtures/run-setup-fixture/herdr-screens-and-calls.test.support.ts";
import { BATCH, BATCH_PLANNER, put } from "../fixtures/run-setup-fixture/planner-settings.test.support.ts";
import { approvedPr } from "../fixtures/run-setup-fixture/pull-urls.test.support.ts";
import { endWith } from "../fixtures/tracker-and-writer-fixture.test.support.ts";
import { batchDirectory, feedbackSince, herdrName, ticketDirectory } from "../pool.ts";

test("new review feedback on a run Ready to merge starts a feedback round that resumes its worker and names the feedback; its own account's does not", async () => {
  const gh = ghFor({ 1: feedbackPull({
    reviews: [{ state: "COMMENTED", submittedAt: at(300), author: { login: "worker-bot" } }, { state: "CHANGES_REQUESTED", submittedAt: at(200), author: { login: "a11ign-reviewer" } }],
  }) });
  const { pool, entry, dir: directory, fakeHerdr } = await readyRun(gh);
  fakeHerdr.calls.length = 0;
  await watchRound(pool);
  assert.deepEqual([entry("NBF-1").phase, entry("NBF-1").rounds, entry("NBF-1").review], ["running", 1, [approvedPr]]);
  assert.equal(entry("NBF-1").feedback, `New review feedback on ${approvedPr.url}, the newest from a11ign-reviewer.`);
  const start = present(fakeHerdr.calls.find((commandArguments) => commandArguments.includes("start")), "the herdr call starting the feedback round");
  const tail = start.slice(start.indexOf("--") + 1);
  assert.equal(tail[0], `New feedback reached this ticket's pull requests. Read ${directory}/brief.md and follow it.`);
  assert.deepEqual(tail.slice(tail.indexOf("--resume"), tail.indexOf("--resume") + 2), ["--resume", "session-t-nbf-1"]);
  assert.match(readFileSync(join(directory, "brief.md"), "utf8"), /feedback round for NBF-1/);
  assert.equal(gh.host.calls.filter((call) => call === "readOwnLogin").length, 1, "the account is read once");
});

test("feedback from before the run's last round ended, from the workers' own account, or on a pull request that could not be read starts no round", async () => {
  await eachCaseAsync(([
    ["older than the round", { 1: feedbackPull({ comments: [{ createdAt: at(50), author: { login: "alice" } }] }) }],
    ["the workers' own", { 1: feedbackPull({ comments: [{ createdAt: at(500), author: { login: "worker-bot" } }] }) }],
    ["merged since", { 1: feedbackPull() }, { 1: feedbackPull({ state: "MERGED", comments: [{ createdAt: at(500), author: { login: "alice" } }] }) }],
    ["could not ask", {}],
  ] as const), async ([why, atEnd, since]) => {
    const pulls: Record<number, unknown> = { ...atEnd };
    const gh = ghFor(pulls);
    const { pool, entry } = await readyRun(gh);
    Object.assign(pulls, since);
    const logged = await captureStderr(async () => { await pool.watchFeedback(); await roundStarted(); });
    assert.deepEqual([entry("NBF-1").phase, entry("NBF-1").rounds], ["finished", undefined], why);
    const said = logged.some((line) => line.includes(`NBF-1: the feedback on ${approvedPr.url} could not be read, so it was not checked`));
    assert.equal(said, why === "could not ask", `${why}: an unread pull request is said in the board's log, and only that`);
  });
});

test("a check that is red at the head commit starts a round naming it, and a run the board does not watch is never read", async () => {
  const gh = ghFor({ 1: feedbackPull({ checks: [{ __typename: "CheckRun", name: "typecheck", conclusion: "FAILURE", completedAt: at(400), isRequired: false }] }) });
  const { pool, entry } = await readyRun(gh);
  await watchRound(pool);
  assert.equal(briefWithoutAdvice(entry("NBF-1").feedback), `typecheck failed on the head commit of ${approvedPr.url}; its log could not be read.`, "a check with no job page has no log to quote, and is named as such, and has no job to rerun: the round starts at once");
  const unwatched = ghFor({});
  const { pool: other } = setup({ max: 1, keys: ["NBF-1"], tickets: {}, gh: unwatched });
  await other.watchFeedback();
  assert.deepEqual(unwatched.host.calls, [], "nothing Ready to merge: GitHub is not asked, not even who the workers are");
});

test("what triggers a round names each pull request's new feedback and nothing older than the round, and leaves failed checks to the check rule", () => {
  const read = { state: "open" as const, feedbackAt: 200, authors: ["alice", "bob"], failing: ["typecheck", "suite"], failures: [], failedAt: 300, conflicting: false, mergeable: true, head: null, approvedAtHead: false, base: "main", files: [], filesComplete: true };
  assert.equal(feedbackSince([{ url: "u1", read }], 100), "New review feedback on u1, the newest from alice.", "failed checks are answered once for each head, with their log lines, not here (A11-154)");
  assert.equal(feedbackSince([{ url: "u1", read }], 250), null, "a failed check newer than the round names nothing here either");
  assert.equal(feedbackSince([{ url: "u1", read }], 300), null);
  assert.equal(feedbackSince([{ url: "u1", read: { ...read, state: "closed" } }], 100), null);
});

test("A11-82: a pull request that conflicts with its base names its base on every watch, whatever the round's time, and a closed one is not named", () => {
  const read = { state: "open" as const, feedbackAt: null, authors: [], failing: [], failures: [], failedAt: null, conflicting: true, mergeable: false, head: null, approvedAtHead: false, base: "main", files: [], filesComplete: true };
  const line = "https://github.com/acme/repo/pull/7 conflicts with its base branch main.";
  assert.equal(feedbackSince([{ url: "https://github.com/acme/repo/pull/7", read }], 900), line, "a conflict is a state, so no time passes it by");
  assert.equal(feedbackSince([{ url: "https://github.com/acme/repo/pull/7", read: { ...read, state: "merged" as const } }], 0), null);
});

test("A11-82: a pull request that conflicts with its base resumes its worker once, the round names the conflict and its base, and the brief has the worker merge the base in", async () => {
  const gh = ghFor({ 1: feedbackPull({ mergeable: "CONFLICTING", mergeStateStatus: "DIRTY" }) });
  const { pool, entry, dir: directory, fakeHerdr } = await readyRun(gh);
  fakeHerdr.calls.length = 0;
  await pool.watchFeedback();
  await pool.watchFeedback();
  await roundStarted();
  assert.deepEqual([entry("NBF-1").phase, entry("NBF-1").rounds, entry("NBF-1").review], ["running", 1, [approvedPr]], "no clone is read here, so the base is not known and the round counts as every conflict round did");
  assert.equal(entry("NBF-1").feedback, `Conflict 1 on #1:\n${approvedPr.url} conflicts with its base branch main.`);
  const starts = fakeHerdr.calls.filter((commandArguments) => commandArguments.includes("start"));
  assert.equal(starts.length, 1, "the same worker is started once, not once per watch");
  assert.deepEqual(starts[0].slice(starts[0].indexOf("--resume"), starts[0].indexOf("--resume") + 2), ["--resume", "session-t-nbf-1"]);
  const brief = readFileSync(join(directory, "brief.md"), "utf8");
  assert.match(brief, /^1\. The text above says a pull request conflicts with its base branch\. Merge the base branch into your branch before anything else: `git fetch`, then `git merge origin\/<base>`/m);
  assert.match(brief, /Never rebase, and never force-push\. Resolve each conflict keeping both changes' intent/, "never a rebase, and both changes kept");
  assert.match(brief, /^3\. Fix each finding that is right/m, "the feedback steps follow, renumbered after the merge");
});

test("A11-82: a conflict on a run awaiting review is a round too, and a draft's read records the files it changes without waking the worker", async () => {
  const gh = ghFor({ 1: feedbackPull({ mergeable: "CONFLICTING", files: ["src/ticket-mode/pool/pool.ts"] }) });
  const ready = await readyPrRun(gh);
  ready.store.set({ ...ready.store.get(), paused: true });
  await ready.pool.watchFeedback();
  assert.deepEqual([ready.entry("NBF-1").phase, ready.entry("NBF-1").rounds], ["queued", 1], "a ready-pr run waiting for review is watched");
  const draft = await draftRun(ghFor({ 1: feedbackPull({ mergeable: "CONFLICTING", files: ["src/ticket-mode/pool/pool.ts"] }) }));
  await draft.pool.watchFeedback();
  await roundStarted();
  assert.deepEqual([draft.entry("NBF-1").phase, draft.entry("NBF-1").rounds, draft.entry("NBF-1").pullFiles], ["finished", undefined, { [approvedPr.url]: ["src/ticket-mode/pool/pool.ts"] }],
    "a draft is not woken, and its files are kept for the footprint");
});

test("A11-82: a merged pull request that reads conflicting gets no round, and a run at its cap gives a conflict to the cap round's deciding agent, not a person (A11-495)", async () => {
  const mergedPulls: Record<number, unknown> = { 1: feedbackPull() };
  const merged = await readyRun(ghFor(mergedPulls));
  mergedPulls[1] = feedbackPull({ state: "MERGED", mergeable: "CONFLICTING" });
  await merged.pool.watchFeedback();
  await roundStarted();
  assert.deepEqual([merged.entry("NBF-1").phase, merged.entry("NBF-1").rounds], ["finished", undefined], "merged: nothing to resolve");

  const capped = await readyRun(ghFor({ 1: feedbackPull({ mergeable: "CONFLICTING" }) }));
  capped.store.set({ ...capped.store.get(), entries: capped.store.get().entries.map((storeEntry) => (storeEntry.ticket.key === "NBF-1" ? { ...storeEntry, rounds: 3 } : storeEntry)) });
  capped.fakeHerdr.calls.length = 0;
  await capped.pool.watchFeedback();
  await roundStarted();
  assert.deepEqual([capped.entry("NBF-1").rounds, capped.entry("NBF-1").handedBack], [3, undefined], "the fourth conflict counts no round and hands nothing to a person");
  assert.equal(capped.entry("NBF-1").capRound?.latest, `${approvedPr.url} conflicts with its base branch main.`, "the deciding agent's round carries the conflict");
});

test("A11-89: a parked run whose pull request conflicts is resumed: its workspace is closed once, the same worker resumes once with the conflict named, and its brief merges the base in", async () => {
  const { pool, entry, dir: directory, fakeHerdr } = await parkedOnQuestion(ghFor({ 1: feedbackPull({ mergeable: "CONFLICTING", mergeStateStatus: "DIRTY" }) }));
  fakeHerdr.calls.length = 0;
  await pool.watchFeedback();
  await watchRound(pool);
  assert.deepEqual([entry("NBF-1").phase, entry("NBF-1").rounds, entry("NBF-1").review], ["running", 1, [approvedPr]]);
  assert.equal(entry("NBF-1").feedback, `Conflict 1 on #1:\n${approvedPr.url} conflicts with its base branch main.`);
  const starts = fakeHerdr.calls.filter((commandArguments) => commandArguments.includes("start"));
  assert.equal(closes(fakeHerdr, "w2"), 1, "the parked workspace is closed once, before the round starts");
  const brief = readFileSync(join(directory, "brief.md"), "utf8");
  assert.equal(starts.length, 1, "the same worker is started once, not once per watch");
  assert.deepEqual(starts[0].slice(starts[0].indexOf("--resume"), starts[0].indexOf("--resume") + 2), ["--resume", "session-t-nbf-1"]);
  assert.match(brief, /^1\. The text above says a pull request conflicts with its base branch\. Merge the base branch into your branch before anything else/m);
  assert.equal(existsSync(join(directory, "outcome.json")), false, "the needs-human it parked on is cleared, so it does not end this round");
});

test("A11-89: a parked run whose pull request is clear, unknown, or has only new review feedback is left alone", async () => {
  const pulls = [
    feedbackPull({ mergeable: "MERGEABLE", mergeStateStatus: "CLEAN" }),
    feedbackPull({ mergeable: "UNKNOWN", mergeStateStatus: "UNKNOWN" }),
    feedbackPull({ reviews: [{ state: "CHANGES_REQUESTED", submittedAt: at(300), author: { login: "a11ign-reviewer" } }] }),
  ];
  await eachCaseAsync((pulls), async (pull) => {
    const { pool, entry, fakeHerdr } = await parkedOnQuestion(ghFor({ 1: pull }));
    fakeHerdr.calls.length = 0;
    await pool.watchFeedback();
    await roundStarted();
    assert.deepEqual([entry("NBF-1").phase, entry("NBF-1").rounds, entry("NBF-1").workspace, entry("NBF-1").outcome?.kind], ["finished", undefined, "w2", "needs-human"],
      "a parked run with no conflict is not woken, and keeps its question");
    assert.deepEqual(fakeHerdr.calls, [], "no workspace is closed and no worker is started");
  });
});

test("A11-89: a parked run whose conflicting pull request merged, or whose run was stopped, gets no round", async () => {
  const pulls: Record<number, unknown> = { 1: feedbackPull() };
  const merged = await parkedOnQuestion(ghFor(pulls));
  pulls[1] = feedbackPull({ state: "MERGED", mergeable: "CONFLICTING" });
  await watchRound(merged.pool);
  assert.deepEqual([merged.entry("NBF-1").phase, merged.entry("NBF-1").rounds], ["finished", undefined], "merged: nothing to resolve");

  const stopped = await parkedOnQuestion(ghFor({ 1: feedbackPull({ mergeable: "CONFLICTING" }) }));
  stopped.store.set({ ...stopped.store.get(), entries: stopped.store.get().entries.map((storeEntry) => (storeEntry.ticket.key === "NBF-1" ? { ...storeEntry, outcome: { kind: "stopped" as const } } : storeEntry)) });
  stopped.fakeHerdr.calls.length = 0;
  await stopped.pool.watchFeedback();
  await roundStarted();
  assert.deepEqual([stopped.entry("NBF-1").phase, stopped.entry("NBF-1").rounds, stopped.entry("NBF-1").workspace], ["finished", undefined, "w2"], "stopped is a person's act");
  assert.deepEqual(stopped.fakeHerdr.calls, [], "nothing is closed or started");
});

test("A11-89: a parked run whose workspace herdr will not close stays parked, names it in the log, and the next watch asks again", async () => {
  const gh = ghFor({ 1: feedbackPull({ mergeable: "CONFLICTING" }) });
  const { pool, entry, fakeHerdr } = await parkedOnQuestion(gh);
  fakeHerdr.refused.add("close");
  const logged = await captureStderr(async () => { await pool.watchFeedback(); await roundStarted(); });
  assert.deepEqual([entry("NBF-1").phase, entry("NBF-1").rounds, entry("NBF-1").workspace], ["finished", undefined, "w2"], "still parked, no round queued");
  assert.ok(logged.some((line) => line.includes("NBF-1: its workspace could not be closed, so the conflict round was not started")), logged.join("\n"));
  fakeHerdr.refused.clear();
  await pool.watchFeedback();
  await roundStarted();
  assert.deepEqual([entry("NBF-1").phase, entry("NBF-1").rounds], ["running", 1], "the next watch asks again, and the round starts");
});

test("A11-89: a parked run at the cap of rounds is left parked: nothing is closed or started", async () => {
  const gh = ghFor({ 1: feedbackPull({ mergeable: "CONFLICTING" }) });
  const capped = await parkedOnQuestion(gh);
  capped.store.set({ ...capped.store.get(), entries: capped.store.get().entries.map((storeEntry) => (storeEntry.ticket.key === "NBF-1" ? { ...storeEntry, rounds: 3 } : storeEntry)) });
  capped.fakeHerdr.calls.length = 0;
  await watchRound(capped.pool);
  assert.deepEqual([capped.entry("NBF-1").phase, capped.entry("NBF-1").rounds, capped.entry("NBF-1").workspace, capped.entry("NBF-1").handedBack], ["finished", 3, "w2", undefined]);
  assert.deepEqual(capped.fakeHerdr.calls, [], "nothing is closed or started");
});

test("A11-82: a run waits on a path a live run holds and starts once that run's pull request merges, while runs sharing no path start beside both", async () => {
  const planned = setup({ max: 3, keys: ["NBF-1", "NBF-2", "NBF-3"], tickets: { plan: String.raw`-plan-[^/]*\.md$` }, source: planFiles({
    "NBF-1": ["nbl-ui-netbox:src/a.ts"], "NBF-2": ["nbl-ui-netbox:src/"], "NBF-3": ["nbl-ui-platform-libs:src/a.ts"],
  }) });
  const { pool, entry, store, status } = planned;
  await pool.tick();
  assert.deepEqual([entry("NBF-1").phase, entry("NBF-2").phase, entry("NBF-3").phase], ["running", "queued", "running"], "NBF-2 shares src/ with NBF-1; NBF-3 shares no path");
  assert.equal(runStatus(entry("NBF-2"), store.get().entries), "blocked");
  assert.equal(waitNote(entry("NBF-2"), store.get().entries), "Waits on NBF-1: both touch src/a.ts; a folder claim, not a shared file: narrow NBF-2's `src/` in its plan; still held: it is at work");
  status.set(herdrName("NBF-1"), "idle");
  writeFileSync(join(ticketDirectory(planned.settings, "NBF-1"), "outcome.json"), JSON.stringify({ kind: "draft-pr", prs: [approvedPr] }));
  await pool.tick();
  status.delete(herdrName("NBF-1"));
  await pool.tick();
  assert.equal(entry("NBF-2").phase, "queued", "a draft holds its path until its pull request merges");
  store.set(recordPullStates(store.get(), new Map([["NBF-1", { [approvedPr.url]: "merged" }]])));
  await pool.tick();
  assert.equal(entry("NBF-2").phase, "running", "once it merged, NBF-2 starts");
});

test("A11-82: a finished run's open pull request holds the files the watch read from it: a run that shares one waits until it merges", async () => {
  const gh = ghFor({ 1: feedbackPull({ files: ["src/ticket-mode/server.ts", "src/ticket-mode/pool/pool.ts"] }) });
  const { pool, entry, store, status } = setup({ max: 1, keys: ["NBF-1", "NBF-2"], tickets: { plan: String.raw`-plan-[^/]*\.md$` }, gh: gh, source: planFiles({
    "NBF-1": ["nbl-ui-netbox:src/a.ts"], "NBF-2": ["nbl-ui-netbox:src/ticket-mode/server.ts", "nbl-ui-netbox:src/ticket-mode/pool/pool.ts"],
  }) });
  await pool.tick();
  assert.equal(entry("NBF-2").phase, "queued", "one slot: NBF-2 waits for it");
  status.delete(herdrName("NBF-1"));
  store.set(finish(store.get(), "NBF-1", { outcome: { kind: "draft-pr", prs: [approvedPr] }, now: 150 }));
  await pool.watchFeedback();
  await pool.tick();
  assert.equal(entry("NBF-2").phase, "queued", "NBF-1's pull request changes the file NBF-2 changes, so NBF-2 is held");
  assert.equal(waitNote(entry("NBF-2"), store.get().entries), "Waits on NBF-1 #1: both touch src/ticket-mode/server.ts, src/ticket-mode/pool/pool.ts; still held: its pull request is not merged");
  store.set(recordPullStates(store.get(), new Map([["NBF-1", { [approvedPr.url]: "closed" }]])));
  await pool.tick();
  assert.equal(entry("NBF-2").phase, "running", "a pull request closed unmerged frees the path too");
});

test("A11-125: a run that has just finished with an open pull request holds that pull request's files before any watch, so a run sharing one waits from the moment it ends", async () => {
  const gh = ghFor({ 1: feedbackPull({ files: ["src/ticket-mode/server.ts", "src/ticket-mode/pool/pool.ts"] }) });
  const { pool, entry, store, status, settings } = setup({ max: 1, keys: ["NBF-1", "NBF-2"], tickets: { plan: String.raw`-plan-[^/]*\.md$` }, gh: gh, source: planFiles({
    "NBF-1": ["nbl-ui-netbox:src/a.ts"], "NBF-2": ["nbl-ui-netbox:src/ticket-mode/server.ts", "nbl-ui-netbox:src/ticket-mode/pool/pool.ts"],
  }) });
  await pool.tick();
  assert.equal(entry("NBF-2").phase, "queued", "one slot: NBF-2 waits for it");
  status.set(herdrName("NBF-1"), "idle");
  writeFileSync(join(ticketDirectory(settings, "NBF-1"), "outcome.json"), JSON.stringify({ kind: "draft-pr", prs: [approvedPr] }));
  await pool.tick();
  await settled();
  assert.equal(entry("NBF-1").phase, "finished", "NBF-1 ended");
  assert.deepEqual(entry("NBF-1").pullFiles, { [approvedPr.url]: ["src/ticket-mode/server.ts", "src/ticket-mode/pool/pool.ts"] }, "its files are recorded at once");
  assert.equal(entry("NBF-2").phase, "queued", "NBF-2 shares one of them, so it waits from the moment NBF-1 ends");
  assert.equal(waitNote(entry("NBF-2"), store.get().entries), "Waits on NBF-1 #1: both touch src/ticket-mode/server.ts, src/ticket-mode/pool/pool.ts; still held: its pull request is not merged");
});

test("A11-125: when a run's pull request files cannot be read at its end, the run holds its repository until a watch reads them, and then only what it changes", async () => {
  const pulls: Record<number, unknown> = {};
  const { pool, entry, store, status, settings } = setup({ max: 1, keys: ["NBF-1", "NBF-2"], tickets: { plan: String.raw`-plan-[^/]*\.md$` }, gh: ghFor(pulls), source: planFiles({
    "NBF-1": ["nbl-ui-netbox:src/a.ts"], "NBF-2": ["nbl-ui-netbox:src/guide.ts"],
  }) });
  await pool.tick();
  status.set(herdrName("NBF-1"), "idle");
  writeFileSync(join(ticketDirectory(settings, "NBF-1"), "outcome.json"), JSON.stringify({ kind: "draft-pr", prs: [approvedPr] }));
  await pool.tick();
  assert.equal(entry("NBF-1").pullFiles, undefined, "its files could not be read at its end, so none are recorded");
  assert.equal(entry("NBF-2").phase, "queued", "NBF-2 shares a repository with the unread pull request, so it waits");
  assert.equal(waitNote(entry("NBF-2"), store.get().entries), "Waits on NBF-1 #1: its changed files are not read yet; still held: its pull request is not merged");
  pulls[1] = feedbackPull({ files: ["README.md"] });
  await pool.watchFeedback();
  await pool.tick();
  assert.deepEqual(entry("NBF-1").pullFiles, { [approvedPr.url]: ["README.md"] }, "the watch reads and records them");
  assert.equal(entry("NBF-2").phase, "running", "what it changes does not touch docs/guide.md, so NBF-2 starts");
});

test("A11-82: a paused queue reads no plan, and reads each one once it is unpaused", async () => {
  let reads = 0;
  const tracker = planFiles({ "NBF-1": ["nbl-ui-netbox:src/a.ts"] }, () => { reads += 1; });
  const { pool, store, entry } = setup({ max: 1, keys: ["NBF-1"], tickets: { plan: String.raw`-plan-[^/]*\.md$` }, source: tracker });
  store.set(pauseQueue(store.get()));
  await pool.tick();
  assert.deepEqual([reads, entry("NBF-1").phase], [0, "queued"], "a paused queue starts nothing, so it downloads nothing either");
  store.set(resumeQueue(store.get()));
  await pool.tick();
  assert.equal(entry("NBF-1").phase, "running");
});

test("A11-82: tickets queued and planned together whose plans share a path, with no order between them, are worked one after the other: the second waits for the first to push a branch to stack on (A11-374)", async () => {
  const tracker = batchTracker(planFiles({ "NBF-1": ["nbl-ui-netbox:src/a.ts"], "NBF-2": ["nbl-ui-netbox:src/a.ts"] })).tracker;
  let ran: ReturnType<typeof setup> | undefined;
  await captureStderr(async () => {
    ran = setup({ max: 2, keys: ["NBF-1", "NBF-2"], tickets: BATCH_PLANNER, source: tracker, planFirst: ["NBF-1", "NBF-2"], batch: true });
    await ran.pool.tick();
    const plan = join(batchDirectory(ran.settings, BATCH), "plan");
    put(join(plan, "NBF-1", "NBF-1-0001-plan-a.md"), "# A\n");
    put(join(plan, "NBF-2", "NBF-2-0001-plan-b.md"), "# B\n");
    put(join(plan, "order.json"), JSON.stringify({ "NBF-1": { repo: "nbl-ui-netbox", after: [] }, "NBF-2": { repo: "nbl-ui-netbox", after: [] } }));
    for (const key of ["NBF-1", "NBF-2"]) ran.status.set(herdrName(key), "working");
    await endWith(ran, { dir: batchDirectory(ran.settings, BATCH), name: herdrName(BATCH), outcome: { kind: "planned" } });
    await settled();
    await ran.pool.tick();
  });
  const { entry, store } = present(ran, "the fixture of the shared-path tickets");
  assert.deepEqual([entry("NBF-1").phase, entry("NBF-2").phase], ["running", "queued"], "two slots free, one shared file: the second waits");
  assert.equal(runStatus(entry("NBF-2"), store.get().entries), "blocked");
  assert.equal(waitNote(entry("NBF-2"), store.get().entries), "Waits on NBF-1: both touch src/a.ts; still held: it is at work");
});
