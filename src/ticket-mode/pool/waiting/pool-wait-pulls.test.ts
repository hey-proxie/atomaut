import { test } from "node:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createFakeCodeHost, fakePullUrl } from "../../../plugins/fakes/code-host.ts";
import { poolFixture } from "../pool-fixture.ts";
import { ticketDirectory } from "../../ticket-source/ticket-paths.ts";
import { runStatus } from "../../board-view/pull-status-and-notes.ts";
import { openPulls, pullsOf } from "../../board-view/view-types-and-filters.ts";
import { listedOpenPulls } from "../../board-view/listed-pulls.ts";
import { BRIEF_FILE, OPENED_FILE, READY_FILE } from "../../worker-files/worker-files.ts";
import { ciRun, gateJob, HEAD, macJob, redFeedback, RUN_ID } from "../../unacquired-jobs/fixture.ts";
import { replacedLine } from "../../outside-calls/fallback-once.ts";
import { logOf } from "../../queue/run-log.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { doesRequeueOnLoss } from "../../queue/queue-readopt.ts";
import type { EntryChange, HerdrRefusal, RestoreStderr, RunPasses } from "./pool-wait-pulls.types.ts";
import { CHANGES, flush, MIN, NAME, PANE, reasonOf, T0, TOOLCHAIN, waitingRun } from "./pool-wait-pulls.test.support.ts";
import assert from "node:assert/strict";

test("A11-358: a changes-requested review on a pull request the run waits on to merge reaches the worker at once, not at its until", async () => {
  const run = await waitingRun({ feedback: CHANGES });
  await run.passes(3);
  assert.equal(run.prompts().length, 1, "exactly one prompt, well before the day-long until");
  assert.match(run.prompts()[0], /^A pull request you wait on or opened needs you: a11ign\/toolchain #60 has a review asking for changes on its current head\. /);
  assert.equal(run.run().phase, "running", "the run goes on: the worker is asked to act, nothing is ended");
  assert.equal(run.run().working?.fed?.[run.url]?.sig, "head-60|changes", "and the board records what it told, by head");
});

test("A11-358: a review that arrives while the worker waits is told on the next read, and a clean pull request tells nothing", async () => {
  const run = await waitingRun();
  await run.passes(3);
  assert.deepEqual(run.prompts(), [], "nothing is wrong with it: nothing is sent, and the wait is still the worker's");
  run.pull.feedback = CHANGES;
  await run.passes(2);
  assert.equal(run.prompts().length, 1);
  assert.equal(run.run().working?.waits?.length, 1, "the worker's declared wait is untouched");
});

test("A11-358: a red required check and a conflict on the pull request are told too, with the check's name", async () => {
  const red = await waitingRun({ feedback: { failing: ["gate"], failures: [{ name: "gate", detailsUrl: null }] } });
  await red.passes(3);
  assert.match(red.prompts()[0], /a11ign\/toolchain #60 has failing required checks \(gate\)\. /);
  const conflicting = await waitingRun({ feedback: { conflicting: true } });
  await conflicting.passes(3);
  assert.match(conflicting.prompts()[0], /a11ign\/toolchain #60 conflicts with its base\. /);
  const all = await waitingRun({ feedback: { ...CHANGES, conflicting: true, failing: ["gate"] } });
  await all.passes(3);
  assert.match(all.prompts()[0], /has a review asking for changes on its current head and has failing required checks \(gate\) and conflicts with its base\. /);
});

const red = (name: string) => ({ name, detailsUrl: null });

test("HEY-404: a worker parked on an ask is not told of the gate its ask's hold turns red, and is told of any other red check", async () => {
  const waits = [{ session: "run the comparison" }, { pullRequest: fakePullUrl(TOOLCHAIN, 60), until: "merged" }];
  const held = await waitingRun({ waits });
  held.store.set({ ...held.store.get(), entries: held.store.get().entries.map((entry) => ({ ...entry, opened: [{ repo: "toolchain", url: held.url }] })) });
  await held.passes(1);
  held.pull.feedback = { failing: ["gate"], failures: [red("gate")] };
  await held.passes(3);
  assert.deepEqual(held.prompts(), []);
  held.pull.feedback = { failing: ["gate", "ts"], failures: [red("gate"), red("ts")] };
  await held.passes(2);
  assert.match(held.prompts()[0] ?? "", /has failing required checks \(ts\)\. /);
});

test("A11-358: the same trouble at the same head is told once, a new head with trouble is told again, and a pull request clear of it drops the record", async () => {
  const run = await waitingRun({ feedback: CHANGES });
  await run.passes(10);
  assert.equal(run.prompts().length, 1, "ten minutes of the same review at the same head: one prompt");
  run.pull.head = "head-61";
  await run.passes(2);
  assert.equal(run.prompts().length, 2, "pushed, and reviewed again at the new head: told again");
  run.pull.feedback = {};
  await run.passes(2);
  assert.equal(run.run().working?.fed, undefined, "clear of it: nothing is recorded");
  assert.equal(run.prompts().length, 2);
});

test("A11-358: a worker that declares the same wait again is not told of the same review again", async () => {
  const run = await waitingRun({ feedback: CHANGES });
  await run.passes(3);
  assert.equal(run.prompts().length, 1);
  await run.pass();
  await run.write({ kind: "working", reason: "still waits", waitingOn: [{ pullRequest: run.url, until: "merged" }], until: "2026-10-28T11:00:00Z" });
  await run.passes(5);
  assert.equal(run.prompts().length, 1, "the newer note keeps what was told");
});

test("A11-358: a merged pull request is the wait's own end and a review the wait ends on is the wait's, so neither is told by this watch", async () => {
  const merged = await waitingRun({ feedback: CHANGES, state: "merged" });
  await merged.passes(3);
  assert.ok(merged.prompts().every((prompt) => !prompt.startsWith("A pull request you wait on or opened needs you")), "a merged pull request has no trouble to tell");
  const reviewed = await waitingRun({ feedback: CHANGES, waits: [{ pullRequest: fakePullUrl(TOOLCHAIN, 60), until: "reviewed" }] });
  await reviewed.passes(3);
  assert.ok(reviewed.prompts().every((prompt) => !prompt.startsWith("A pull request you wait on or opened needs you")), "the review is what that wait waits for: the wait wakes the worker with it");
  const checks = await waitingRun({ feedback: { ...CHANGES, failing: ["gate"] }, waits: [{ pullRequest: fakePullUrl(TOOLCHAIN, 60), until: "reviewed" }] });
  await checks.passes(3);
  assert.match(checks.prompts()[0], /#60 has failing required checks \(gate\)\. /, "but its red check is still the worker's to hear of");
  assert.doesNotMatch(checks.prompts()[0], /asking for changes/);
});

test("A11-358: a run that waits on something else, or whose worker works, is not told", async () => {
  const session = await waitingRun({ waits: [{ session: "run the check" }], feedback: CHANGES });
  await session.passes(3);
  assert.deepEqual(session.prompts(), [], "a pull request the run neither waits on nor opened is none of this watch's");
  const busy = await waitingRun();
  busy.status.set(NAME, "working");
  busy.pull.feedback = CHANGES;
  await busy.passes(3);
  assert.deepEqual(busy.prompts(), [], "a worker at work is not interrupted");
  busy.status.set(NAME, "idle");
  await busy.passes(2);
  assert.equal(busy.prompts().length, 1, "POSITIVE CONTROL: the same review is told once it sits idle");
});

test("A11-358: a pull request the run opened in another repository is added to its pull requests and watched, whatever its outcome lists", async () => {
  const run = await waitingRun({ waits: [{ session: "nothing to do with the pull request" }], feedback: CHANGES });
  assert.deepEqual(run.run().opened, undefined, "before the hook records it, the board knows none");
  writeFileSync(join(run.dir, OPENED_FILE), `${JSON.stringify({ repo: TOOLCHAIN, url: run.url })}\n`);
  await run.passes(3);
  assert.deepEqual(run.run().opened, [{ repo: TOOLCHAIN, url: run.url }], "recorded on the run");
  assert.equal(run.prompts().length, 1, "and its review reaches the worker");
  assert.match(run.prompts()[0], /#60 has a review asking for changes/);
  await run.passes(3);
  assert.equal(run.run().opened?.length, 1, "recorded once");
  const listed = { ...run.run(), outcome: { kind: "ready-pr", prs: [{ repo: "a11ign/lab", url: fakePullUrl("a11ign/lab", 159) }] } } as unknown as Parameters<typeof pullsOf>[0];
  assert.deepEqual(pullsOf(listed).map(({ url }) => url), [fakePullUrl("a11ign/lab", 159), run.url], "when the run ends listing only another, the opened one stays among its pull requests");
  const both = { ...run.run(), outcome: { kind: "ready-pr", prs: [{ repo: TOOLCHAIN, url: run.url }] } } as unknown as Parameters<typeof pullsOf>[0];
  assert.deepEqual(pullsOf(both).map(({ url }) => url), [run.url], "and one the outcome lists too is listed once");
});

test("A11-358, A11-490: a changes-requested review that stands for an hour with the worker idle gets the run one fresh agent, told of the review; the fresh agent idle on it another hour reads Needs you, naming that it was told and did not push", async () => {
  const run = await waitingRun({ feedback: CHANGES });
  await run.passes(2);
  assert.equal(run.run().phase, "running");
  await run.passes(57);
  assert.equal(run.run().phase, "running", "59 minutes have not made an hour");
  await run.passes(2);
  const block = "a11ign/toolchain #60 has had a review asking for changes since 10:00Z, and the run is idle waiting on it: its worker was told at 10:00Z and has not pushed";
  assert.ok(run.herdr.calls.some((arguments_) => arguments_[2] === "workspace" && arguments_[3] === "close" && arguments_[4] === "w1"), "the idle agent's workspace is closed");
  assert.equal(logOf(run.store.get(), "NBF-1").some((event) => event.kind === "needs-you"), false, "no person is asked");
  const fresh = run.run();
  assert.deepEqual([fresh.phase, fresh.fallbacks, fresh.freshAgent?.why, fresh.outcome], ["running", ["standing-block"], block, undefined]);
  assert.ok(readFileSync(join(run.dir, BRIEF_FILE), "utf8").includes(replacedLine(block)), "the fresh agent's brief carries the block");
  run.status.set(NAME, "working");
  await run.pass();
  await run.write({ kind: "working", reason: `waits for ${run.url}`, waitingOn: [{ pullRequest: run.url, until: "merged" }], until: "2026-10-28T10:00:00Z" });
  await run.passes(62);
  const ended = run.run();
  assert.equal(ended.phase, "finished");
  assert.equal(ended.outcome?.kind, "needs-human");
  assert.equal(runStatus(ended), "needs-you");
  assert.match(reasonOf(ended), /a11ign\/toolchain #60 has had a review asking for changes since 11:0\dZ, and the run is idle waiting on it: its worker was told at 11:0\dZ and has not pushed/);
});

test("A11-358: when the worker cannot be told, the hour ends Needs you naming the refusal, and the prompt is offered again meanwhile", async () => {
  const run = await waitingRun({ feedback: CHANGES, refusePrompts: true });
  await run.passes(5);
  assert.ok(run.refusal.attempts >= 5, "a refused prompt is offered again on every read");
  assert.equal(run.run().phase, "running");
  run.refusal.on = false;
  await run.pass();
  assert.equal(run.prompts().length, 1, "and delivered once herdr takes it");
  await run.passes(3);
  assert.equal(run.prompts().length, 1, "once delivered, it is not sent again");
  const stuck = await waitingRun({ feedback: CHANGES, refusePrompts: true });
  stuck.store.set({ ...stuck.store.get(), entries: stuck.store.get().entries.map((entry) => ({ ...entry, fallbacks: ["standing-block"] })) });
  await stuck.passes(61);
  assert.equal(stuck.run().phase, "finished");
  assert.match(reasonOf(stuck.run()), /its worker could not be told \(.*herdr refused the prompt.*\)/);
});

test("A11-358: a worker that pushes a fix within the hour is never sent to Needs you", async () => {
  const run = await waitingRun({ feedback: CHANGES });
  await run.passes(30);
  run.pull.head = "head-61";
  run.pull.feedback = {};
  await run.passes(40);
  assert.equal(run.run().phase, "running");
});

const pullRoundWith = async (tickets: Record<string, unknown>) => {
  const clock = { ms: T0 };
  const fixture = poolFixture({ keys: ["NBF-1"], tickets, now: () => clock.ms });
  const host = createFakeCodeHost();
  const { url } = host.seedPull(TOOLCHAIN, 60, { feedback: { feedbackAt: T0 + MIN, authors: ["alice"] } });
  const opened = { repo: "a11ign/lab", url: fakePullUrl("a11ign/lab", 159) };
  host.seedPull("a11ign/lab", 159);
  const queue = fixture.store.get();
  fixture.store.set({ ...queue, entries: [{ ...queue.entries[0], phase: "finished", finishedAt: T0, outcome: { kind: "ready-pr", prs: [{ repo: TOOLCHAIN, url }] }, pullStates: { [url]: "open" }, opened: [opened] }] });
  const pool = fixture.restart({ codeHost: host });
  clock.ms += 5 * MIN;
  pool.watchFeedback();
  await pool.tick();
  await flush();
  const entry = fixture.store.get().entries[0];
  const directory = ticketDirectory(fixture.settings, "NBF-1");
  return { entry, ready: existsSync(join(directory, READY_FILE)), record: existsSync(join(directory, OPENED_FILE)) ? readFileSync(join(directory, OPENED_FILE), "utf8") : null, opened };
};

test("A11-358: a run on a machine with drafts off is given the ready mark in a round that answers feedback too, and a machine that keeps drafts is not", async () => {
  const off = await pullRoundWith({ drafts: false });
  assert.ok(off.entry.review !== undefined && off.entry.rounds === 1, "the round is a review round: the worker answers the feedback");
  assert.equal(off.ready, true, "and it may open a pull request ready, and mark its own ready");
  assert.equal(off.record, `${JSON.stringify(off.opened)}\n`, "and the hook is given the pull requests the run opened before, so the round may mark one ready by its URL");
  const on = await pullRoundWith({});
  assert.equal(on.ready, false, "a machine that keeps drafts gives no mark");
});

test("A11-358: a read of the pull request that fails neither tells the worker again nor starts the hour over", async () => {
  const run = await waitingRun({ feedback: CHANGES });
  await run.passes(2);
  const record = run.run().working?.fed?.[run.url];
  assert.equal(run.prompts().length, 1);
  const read = run.host.readPullFeedback;
  run.host.readPullFeedback = async () => null;
  await run.passes(3);
  assert.deepEqual(run.run().working?.fed?.[run.url], record, "the record the board had is kept while the host cannot be asked");
  run.host.readPullFeedback = read;
  await run.passes(3);
  assert.equal(run.prompts().length, 1, "and the same review is not told again once the host answers");
  assert.deepEqual(run.run().working?.fed?.[run.url], record, "nor does its clock restart");
});

test("A11-358: the pull requests a run opened are watched, but are not the ones a person approved, and a run lost in a restart that had opened one is still queued again", () => {
  const lab = { repo: "a11ign/lab", url: fakePullUrl("a11ign/lab", 159) };
  const listed = { repo: TOOLCHAIN, url: fakePullUrl(TOOLCHAIN, 60) };
  const entry = { outcome: { kind: "draft-pr", prs: [listed] }, opened: [lab] } as unknown as Entry;
  assert.deepEqual(openPulls(entry).map(({ url }) => url), [listed.url, lab.url], "watched");
  assert.deepEqual(listedOpenPulls(entry).map(({ url }) => url), [listed.url], "but Approve, and the review run's mark to ready them, name only what the outcome lists");
  const running = { phase: "running", opened: [lab] } as unknown as Entry;
  assert.equal(doesRequeueOnLoss(running), true, "a run lost in a restart is queued again, as before it opened one: its brief lists the ticket's pull requests");
});

test("A11-358: a record of opened pull requests that cannot be read is said in the log, once, and nothing already recorded is forgotten", async () => {
  const run = await waitingRun({ waits: [{ session: "nothing to do with the pull request" }], feedback: CHANGES });
  const lab = { repo: "a11ign/lab", url: fakePullUrl("a11ign/lab", 159) };
  run.host.seedPull("a11ign/lab", 159);
  writeFileSync(join(run.dir, OPENED_FILE), `${JSON.stringify(lab)}\n`);
  await run.pass();
  assert.deepEqual(run.run().opened, [lab]);
  writeFileSync(join(run.dir, OPENED_FILE), `${JSON.stringify(lab)}\n{torn`);
  const written: string[] = [];
  await passesCapturingStderr(run.passes, written);
  const said = written.filter((text) => text.includes("1 of 2 lines of opened-pulls.jsonl are not a pull request"));
  assert.equal(said.length, 1, "said once, however many reads it takes");
  assert.match(said[0], /NBF-1: 1 of 2 lines of opened-pulls\.jsonl are not a pull request, so a pull request it opened since the last read may not be watched; the pull requests already recorded still are/);
  assert.deepEqual(run.run().opened, [lab], "the pull request recorded before is still the run's");
  writeFileSync(join(run.dir, OPENED_FILE), `${JSON.stringify(lab)}\n${JSON.stringify({ repo: TOOLCHAIN, url: run.url })}\n`);
  await run.pass();
  assert.deepEqual(run.run().opened?.map(({ url }) => url), [lab.url, run.url], "and once the record reads whole, the pull request it was missing is added");
});

test("A11-282: the worker is told of a blocked pull request through herdrAsync, so the watch holds no loop for the prompt, and is told once as before", async () => {
  const asked: string[][] = [];
  const run = await waitingRun({ feedback: CHANGES, promptAsync: async (arguments_) => { asked.push(arguments_); return "{}"; } });
  await run.passes(3);
  const told = asked.filter((arguments_) => arguments_.includes("prompt") && arguments_.includes(PANE));
  assert.equal(told.length, 1, "exactly one prompt, through the async seam");
  assert.match(String(told[0].at(-1)), /^A pull request you wait on or opened needs you: a11ign\/toolchain #60 has a review asking for changes on its current head\. /);
  assert.equal(run.prompts().length, 0, "and none through the synchronous call that holds the board thread");
  assert.equal(run.run().working?.fed?.[run.url]?.sig, "head-60|changes", "the board records what it told");
});

/**
 * Run three passes of the run with stderr kept in `written`.
 * @param passes the run's passes, each of a count
 * @param written the array the stderr writes are pushed to
 */
async function passesCapturingStderr(passes: RunPasses, written: string[]): Promise<void> {
  const restore = captureStderr(written);
  try {
    await passes(3);
  } finally {
    restore();
  }
}

/**
 * Keep what is written to stderr in `written` for the time the passes take.
 * @param written the array the writes are pushed to
 * @returns the function that puts stderr back
 */
function captureStderr(written: string[]): RestoreStderr {
  const write = process.stderr.write;
  process.stderr.write = ((chunk: string) => {
    written.push(chunk);
    return true;
  }) as typeof process.stderr.write;
  return () => {
    process.stderr.write = write;
  };
}

/** NBF-1 whose changes-requested review has stood an hour untold (herdr refused the prompt each time), then asked again with an answer that is held until `release`: the watch is waiting on herdr with the run's end ready. */
async function promptHeldWithTheRunDue() {
  const herdr: HerdrRefusal = { mode: "refuse", release: () => undefined };
  const held = new Promise<string>((resolve) => { herdr.release = () => resolve("{}"); });
  const run = await waitingRun({ feedback: CHANGES, promptAsync: () => (herdr.mode === "refuse" ? Promise.reject(new Error("herdr refused the prompt")) : held) });
  await run.passes(57);
  assert.equal(run.run().phase, "running", "refused prompts end nothing by themselves before the hour");
  herdr.mode = "hold";
  await run.pass(5 * MIN);
  const meanwhile = async (change: EntryChange) => {
    run.store.set({ ...run.store.get(), entries: run.store.get().entries.map((entry) => (entry.ticket.key === "NBF-1" ? change(entry) : entry)) });
    herdr.release();
    await flush();
    await flush();
  };
  return { run, meanwhile };
}

test("A11-282: a run stopped while herdr answers the prompt is not ended needs-human by the watch that standing review would have ended", async () => {
  const { run, meanwhile } = await promptHeldWithTheRunDue();
  await meanwhile((entry) => ({ ...entry, phase: "finished" as const, outcome: { kind: "checked" as const, reason: "stopped by a person" } }));
  assert.deepEqual([run.run().phase, run.run().outcome?.kind], ["finished", "checked"], "the person's stop stands");
});

test("A11-282: a run started again while herdr answers the prompt is not ended needs-human by the watch of the run before", async () => {
  const { run, meanwhile } = await promptHeldWithTheRunDue();
  await meanwhile((entry) => ({ ...entry, workspace: "w9", startedAt: (entry.startedAt ?? 0) + 1 }));
  assert.deepEqual([run.run().phase, run.run().outcome], ["running", undefined], "the run that started again is left running");
});

test("HEY-394: a waiting worker is not told the red of a job no runner took on a pull request it opened", async () => {
  const run = await waitingRun();
  run.host.ciRuns.runs.set(`${TOOLCHAIN}#${RUN_ID}`, ciRun([macJob(TOOLCHAIN), gateJob(TOOLCHAIN)]));
  run.store.set({ ...run.store.get(), entries: run.store.get().entries.map((entry) => ({ ...entry, opened: [{ repo: "toolchain", url: run.url }] })) });
  Object.assign(run.pull, { head: HEAD, feedback: redFeedback(TOOLCHAIN) });
  await run.passes(3);
  assert.deepEqual(run.prompts(), []);
});

/** What a run that waits on toolchain#60 was told and reads after 70 minutes of a review asking for changes there, `source` naming where the board knows that pull request as its blocker NBF-9's, and `until` what it waits for. */
async function afterAReviewOfTheBlocker(source: "listed" | "its run", until: "merged" | "reviewed" = "merged") {
  const url = fakePullUrl(TOOLCHAIN, 60);
  const run = await waitingRun({ waits: [{ pullRequest: url, until }] });
  const blockerRun = { ticket: { key: "NBF-9" }, repos: ["toolchain"], phase: "running", opened: [{ repo: "toolchain", url }] } as unknown as Entry;
  const blocker = { key: "NBF-9", state: "started", status: "In Progress", ...(source === "listed" ? { pulls: { [url]: "open" as const } } : {}) } as unknown as NonNullable<Entry["blockers"]>[number];
  const entries: Entry[] = run.store.get().entries.map((entry) => ({ ...entry, blockers: [blocker] }));
  run.store.set({ ...run.store.get(), entries: source === "its run" ? [...entries, blockerRun] : entries });
  run.pull.feedback = { ...CHANGES, failing: until === "reviewed" ? ["gate"] : [] };
  await run.passes(70);
  return [run.prompts().length, run.run().phase];
}

test("HEY-529: a run that waits for its blocker's pull request to merge is not told of that pull request's review, nor ended for it", async () => {
  assert.deepEqual(await afterAReviewOfTheBlocker("listed"), [0, "running"], "the pull request read with its blockers");
  assert.deepEqual(await afterAReviewOfTheBlocker("its run"), [0, "running"], "the pull request the blocker's run opened since");
});

test("HEY-529: a wait for the review of a blocker's pull request is still told of its red check", async () => {
  const [told] = await afterAReviewOfTheBlocker("listed", "reviewed");
  assert.equal(told, 1);
});

/** A run set up with `options`, whose opened pull requests are `others` and the merged toolchain#60. */
async function openedAndMerged(options: Parameters<typeof waitingRun>[0] = {}, others: readonly string[] = []) {
  const run = await waitingRun({ state: "merged", waits: [{ ciRun: "a11ign/toolchain#1" }], ...options });
  const opened = [run.url, ...others].map((url) => ({ repo: "toolchain", url }));
  run.store.set({ ...run.store.get(), entries: run.store.get().entries.map((entry) => ({ ...entry, opened })) });
  const merged = () => run.prompts().filter((prompt) => prompt.includes("merged, so your wait is over"));
  return { ...run, merged };
}

test("HEY-530: a worker whose pull request merged is told once, also after a later read and a new working note", async () => {
  const run = await openedAndMerged();
  await run.passes(3);
  assert.equal(run.merged().length, 1);
  await run.write({ kind: "working", reason: "still reading", waitingOn: "the check", until: "2026-10-28T10:00:00Z" });
  await run.passes(3);
  assert.equal(run.merged().length, 1);
});

test("HEY-530: a refused prompt of the merge is offered again at the next read", async () => {
  const run = await openedAndMerged({ refusePrompts: true });
  await run.passes(3);
  assert.deepEqual(run.merged(), []);
  run.refusal.on = false;
  await run.passes(3);
  assert.equal(run.merged().length, 1);
});

test("HEY-530: no merge prompt while another of the run's pull requests is open, or when the merge is its declared wait", async () => {
  const other = fakePullUrl(TOOLCHAIN, 61);
  const open = await openedAndMerged({}, [other]);
  open.host.seedPull(TOOLCHAIN, 61, { state: "open" });
  await open.passes(3);
  assert.deepEqual(open.merged(), []);
  const awaited = await openedAndMerged({ waits: [{ pullRequest: fakePullUrl(TOOLCHAIN, 60), until: "merged" }] });
  await awaited.passes(3);
  assert.deepEqual(awaited.merged(), []);
});

test("HEY-530: the merge prompt is sent when the run's other pull request was closed unmerged", async () => {
  const closed = await openedAndMerged({}, [fakePullUrl(TOOLCHAIN, 61)]);
  closed.host.seedPull(TOOLCHAIN, 61, { state: "closed" });
  await closed.passes(3);
  assert.equal(closed.merged().length, 1);
});

test("HEY-530: a hint that a running run's pull request closed has the watch read it in a pass asked for at once, inside its minute", async () => {
  const run = await openedAndMerged({ state: "open" });
  await run.passes(1);
  run.pull.state = "merged";
  await run.pool.hintedReads().recordStanding(fakePullUrl(TOOLCHAIN, 61));
  for (let turn = 0; turn < 50; turn += 1) await flush();
  assert.deepEqual(run.merged(), [], "a hint of a pull request the run did not open reads nothing of it");
  await run.pool.hintedReads().recordStanding(run.url);
  for (let turn = 0; turn < 50; turn += 1) await flush();
  const bare = await waitingRun();
  await bare.pool.hintedReads().recordStanding(bare.url);
  assert.equal(run.merged().length, 1, "no time has passed and no pass of the timer ran");
});
