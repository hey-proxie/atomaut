// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- herdr, git, the tracker, the code host and the clock are injected; nothing is spawned
/**
 * A11-261: the sweep reads what a ticket's pushes cost in CI from the code host, keeps it on the queue, warns the worker once past the budget, and holds the run at twice it: a live run is stopped and queued again, its next round starts on the
 * board's next pass with the reason in its brief. The board is `watch.test.support.ts`'s.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { branchCiKey } from "../../plugins/fakes/checks/code-host-ci.ts";
import { herdrName } from "../pool/pool.ts";
import { logOf } from "../queue/run-log.ts";
import { waitNote } from "../board-view/pull-status-and-notes.ts";
import { FINISHED_READ_MS } from "./watch.ts";
import { ciViewOf } from "./view.ts";
import { HOLD_GAP_MS, holdReason, warnPrompt } from "./budget.ts";
import { PUSH_ONCE_RULE } from "./rules.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { runsOf } from "./store.ts";
import type { RequeuedEvent, RoundEvent } from "./watch.types.ts";
import { board, BRANCH, job, KEY, MINUTE, REPOSITORY, run, T0 } from "./watch.test.support.ts";

test("A11-261: the sweep reads the workflow runs of the ticket's branch in the clone's repository, even before a pull request exists, and keeps them on the queue", async () => {
  const rig = await board({ runs: [run(2, [job(["ubuntu-latest"], 3)], { status: "in_progress" }), run(1, [job(["macos-14"], 1), job(["ubuntu-latest"], 2)])] });
  assert.equal(rig.entry(KEY).phase, "running");
  assert.equal(rig.entry(KEY).ticket.branch, BRANCH);
  await rig.sweep();
  assert.deepEqual(rig.fake.branchCi.asked, [{ repository: REPOSITORY, branch: BRANCH, settled: [] }]);
  assert.deepEqual(runsOf(rig.store.get(), KEY).map(({ id }) => id).toSorted((a, b) => a - b), [1, 2]);
  assert.deepEqual(ciViewOf(rig.store.get(), rig.entry(KEY), 10)?.ticket, { pushes: 2, jobs: 3, weighted: 15 }, "10 for the macOS minute, 2 and 3 for the Linux ones");
});

test("A11-261: a completed run is settled: its jobs are kept and the host is told not to read it again, while a run still going is read each time", async () => {
  const rig = await board({ budget: 0, runs: [run(2, [job(["ubuntu-latest"], 1)], { status: "in_progress" }), run(1, [job(["macos-14"], 1)])] });
  await rig.sweep();
  rig.fake.branchCi.runs.set(branchCiKey(REPOSITORY, BRANCH), [run(2, [job(["ubuntu-latest"], 4)]), run(1, [job(["macos-14"], 1)])]);
  await rig.sweep();
  assert.deepEqual(rig.fake.branchCi.asked.map(({ settled }) => settled), [[], [[1, 1]]], "the second read is told run 1 is settled, at attempt 1");
  assert.deepEqual(ciViewOf(rig.store.get(), rig.entry(KEY), 0)?.ticket, { pushes: 2, jobs: 2, weighted: 14 }, "run 1's jobs were kept, and run 2 finished and is counted");
  await rig.sweep();
  assert.deepEqual(rig.fake.branchCi.asked.at(-1)?.settled.toSorted((a, b) => compareCodeUnits(String(a), String(b))), [[1, 1], [2, 1]], "both are settled now");
});

test("HEY-198: a completed run re-run between two sweeps is read again on the sweep that lists its newer attempt, and its new jobs are counted", async () => {
  const rig = await board({ budget: 0, finished: true, runs: [run(1, [job(["ubuntu-latest"], 1)], { attempt: 1 })] });
  await rig.sweep();
  rig.fake.branchCi.runs.set(branchCiKey(REPOSITORY, BRANCH), [run(1, [job(["ubuntu-latest"], 1), job(["macos-14"], 1)], { attempt: 2 })]);
  rig.advance(FINISHED_READ_MS);
  await rig.sweep();
  assert.deepEqual(rig.fake.branchCi.asked.map(({ settled }) => settled), [[], [[1, 1]]], "the second read holds run 1 at attempt 1");
  assert.deepEqual(ciViewOf(rig.store.get(), rig.entry(KEY), 0)?.ticket, { pushes: 1, jobs: 2, weighted: 11 }, "the first attempt's job and the re-run's, once each");
  rig.advance(FINISHED_READ_MS);
  await rig.sweep();
  assert.deepEqual(rig.fake.branchCi.asked.at(-1)?.settled, [[1, 2]], "now held at attempt 2");
});

test("HEY-198: the hold sees the minutes of an attempt that started and finished between two sweeps", async () => {
  const rig = await board({ budget: 10, runs: [run(1, [job(["ubuntu-latest"], 2)], { attempt: 1 })] });
  await rig.sweep();
  assert.equal(rig.entry(KEY).phase, "running", "2 of 10 minutes: neither warned nor held");
  rig.fake.branchCi.runs.set(branchCiKey(REPOSITORY, BRANCH), [run(1, [job(["ubuntu-latest"], 2), job(["macos-14"], 2)], { attempt: 2 })]);
  await rig.sweep();
  assert.equal(rig.entry(KEY).phase, "queued", "22 minutes is past twice the budget");
  assert.deepEqual(rig.record()?.held, 2);
});

test("A11-261: the run's figures count from its first start and the ticket's count every push of the branch", async () => {
  const before = run(1, [job(["ubuntu-latest"], 5)], { createdAt: new Date(T0 - 3600_000).toISOString() });
  const rig = await board({ budget: 0, runs: [run(2, [job(["macos-14"], 1)], { createdAt: new Date(T0 + 2 * MINUTE).toISOString() }), before] });
  await rig.sweep();
  assert.equal(rig.entry(KEY).ciSince, T0 + MINUTE, "recorded once, when the run first started");
  const view = ciViewOf(rig.store.get(), rig.entry(KEY), 0)!;
  assert.deepEqual([view.run, view.ticket], [{ pushes: 1, jobs: 1, weighted: 10 }, { pushes: 2, jobs: 2, weighted: 15 }]);
});

test("A11-261: past the budget the live worker is told in its pane, once, and the sweep records the warning", async () => {
  const rig = await board({ budget: 10, runs: [run(1, [job(["macos-14"], 1), job(["ubuntu-latest"], 3)])] });
  await rig.sweep();
  assert.deepEqual(rig.prompts().map((arguments_) => [arguments_.at(-3), arguments_.at(-2), arguments_.at(-1)]), [["prompt", rig.entry(KEY).pane, warnPrompt(13, 10)]], "one line, naming the total and where the board holds the run, sent to the run's pane (A11-279)");
  assert.equal(rig.record()?.warned, 13);
  assert.equal(rig.entry(KEY).phase, "running", "a warning stops nothing");
  await rig.sweep();
  await rig.sweep();
  assert.equal(rig.prompts().length, 1, "never again for this ticket");
});

test("A11-282: the warning is asked of herdr through herdrAsync, so the sweep holds no loop for it, and the worker is told once as before", async () => {
  const asked: string[][] = [];
  const rig = await board({ budget: 10, runs: [run(1, [job(["macos-14"], 1), job(["ubuntu-latest"], 3)])], promptAsync: async (arguments_) => { asked.push(arguments_); return "{}"; } });
  await rig.sweep();
  assert.deepEqual(asked.map((arguments_) => [arguments_.at(-3), arguments_.at(-1)]), [["prompt", warnPrompt(13, 10)]], "the warning goes to the run's pane through the async seam");
  assert.equal(rig.prompts().length, 0, "and not through the synchronous call that holds the board thread");
  assert.equal(rig.record()?.warned, 13, "taken, so recorded");
});

test("A11-261: a worker whose pane refuses the warning is told again by the next sweep, and the warning is recorded only once it was taken", async () => {
  const rig = await board({ budget: 10, runs: [run(1, [job(["macos-14"], 1), job(["ubuntu-latest"], 3)])] });
  rig.prompting.refusal = "the pane is busy";
  await rig.sweep();
  assert.equal(rig.record()?.warned, undefined);
  rig.prompting.refusal = null;
  await rig.sweep();
  assert.deepEqual([rig.record()?.warned, rig.prompts().length], [13, 1], "the refused prompt never reached the pane, and the next one did");
});

test("A11-261: at twice the budget a live run is stopped and queued again with its session, and the card says why", async () => {
  const rig = await board({ budget: 10, runs: [run(1, [job(["macos-14"], 2), job(["ubuntu-latest"], 5)])] });
  await rig.sweep();
  const entry = rig.entry(KEY);
  const reason = holdReason(25, 10, 2);
  assert.equal(reason, "Held: CI ~25 min, over twice this ticket's budget of 10");
  assert.equal(entry.phase, "queued");
  assert.equal(rig.closes().length, 1, "its workspace was closed, as the update drain closes one");
  assert.equal(entry.session, `session-${herdrName(KEY)}`, "the Claude session its agent had is kept");
  assert.deepEqual(entry.ciHold, { reason, at: rig.clock(), passes: 0 });
  assert.equal(waitNote(entry, rig.store.get().entries), reason, "the card shows why");
  assert.deepEqual([rig.record()?.warned, rig.record()?.held], [25, 2]);
  assert.equal(rig.prompts().length, 0, "the hold says it all: no warning beside it");
  assert.deepEqual(logOf(rig.store.get(), KEY).filter(({ kind }) => kind === "requeued").map((event) => (event as RequeuedEvent).why), ["ci-budget"]);
});

test("A11-261: the held run starts its next round on the board's next pass, resuming its session, with the reason and the push-once rule at the head of its brief, and no person is asked", async () => {
  const rig = await board({ budget: 10, runs: [run(1, [job(["macos-14"], 2), job(["ubuntu-latest"], 5)])] });
  await rig.sweep();
  const startsBefore = rig.starts().length;
  mkdirSync(join(rig.root, "transcripts", "p"), { recursive: true });
  writeFileSync(join(rig.root, "transcripts", "p", `session-${herdrName(KEY)}.jsonl`), "{}\n");
  await rig.tick();
  assert.equal(rig.entry(KEY).phase, "queued", "held through the pass that follows");
  assert.equal(rig.starts().length, startsBefore);
  await rig.tick();
  const resumed = rig.starts().at(-1)!;
  assert.equal(rig.starts().length, startsBefore + 1, "started again, on the pass after");
  assert.ok(resumed.includes("--resume") && resumed.includes(`session-${herdrName(KEY)}`), "it resumes the stopped run's own session");
  assert.ok(["starting", "running"].includes(rig.entry(KEY).phase));
  assert.equal(rig.entry(KEY).ciHold, undefined);
  assert.equal(rig.entry(KEY).outcome, undefined, "never a needs-human");
  const text = rig.brief();
  assert.ok(text.startsWith(`# ${KEY}: ${KEY}\n\n## The board held this run\n\nHeld: CI ~25 min, over twice this ticket's budget of 10.`), text.slice(0, 200));
  assert.ok(text.includes(PUSH_ONCE_RULE));
  assert.equal(rig.entry(KEY).rounds, undefined, "a hold is not one of the review rounds the cap counts");
  assert.deepEqual(logOf(rig.store.get(), KEY).filter(({ kind }) => kind === "round").map((event) => (event as RoundEvent).cause), ["ci-budget"]);
});

test("A11-261: a run that goes on pushing is held again at each further whole budget, and not before", async () => {
  const rig = await board({ budget: 10, runs: [run(1, [job(["macos-14"], 2)])] });
  await rig.sweep();
  assert.equal(rig.record()?.held, 2);
  await rig.tick();
  await rig.tick();
  assert.ok(["starting", "running"].includes(rig.entry(KEY).phase));
  rig.status.set(herdrName(KEY), "working");
  await rig.tick();
  rig.worktreesMade();
  await rig.sweep();
  assert.equal(rig.closes().length, 1, "no new hold at the same multiple");
  rig.advance(HOLD_GAP_MS);
  rig.push(2, [job(["macos-14"], 1)]);
  await rig.sweep();
  assert.equal(rig.closes().length, 2, "held again at three times the budget");
  assert.equal(rig.record()?.held, 3);
  assert.equal(rig.entry(KEY).ciHold?.reason, holdReason(30, 10, 3));
});

test("A11-261: a budget of 0 never warns or holds, and the figures still show", async () => {
  const rig = await board({ budget: 0, runs: [run(1, [job(["macos-14"], 90)])] });
  await rig.sweep();
  assert.equal(rig.prompts().length, 0);
  assert.equal(rig.closes().length, 0);
  assert.equal(rig.entry(KEY).phase, "running");
  assert.deepEqual([rig.record()?.warned, rig.record()?.held], [undefined, undefined]);
  assert.deepEqual(ciViewOf(rig.store.get(), rig.entry(KEY), 0), { run: { pushes: 1, jobs: 1, weighted: 900 }, ticket: { pushes: 1, jobs: 1, weighted: 900 }, budget: 0, state: "ok" });
});

test("A11-261: a ticket under its budget is neither warned nor held", async () => {
  const rig = await board({ budget: 10, runs: [run(1, [job(["ubuntu-latest"], 10)])] });
  await rig.sweep();
  assert.deepEqual([rig.prompts().length, rig.closes().length, rig.entry(KEY).phase], [0, 0, "running"], "ten weighted minutes is the budget, not past it");
});

test("A11-261: a code host without readBranchCi changes nothing, and says so once", async () => {
  const rig = await board({ readsBranches: false });
  const before = rig.store.get();
  await rig.sweep();
  await rig.sweep();
  assert.equal(rig.store.get().ciSpend, undefined);
  assert.deepEqual(rig.store.get().entries, before.entries);
  assert.equal(rig.prompts().length + rig.closes().length, 0);
});

test("A11-261: a branch the code host cannot read changes nothing: no run is counted, warned or held", async () => {
  const rig = await board({ budget: 10, runs: [run(1, [job(["macos-14"], 3)])] });
  await rig.sweep();
  assert.equal(rig.closes().length, 1);
  rig.fake.branchCi.runs.delete(branchCiKey(REPOSITORY, BRANCH));
  const held = rig.record();
  await rig.sweep();
  assert.deepEqual(rig.record(), held, "a read that cannot be made never reads as no runs");
});

test("A11-261: a finished run with a pull request open is read and its next round is told why, but it is not stopped", async () => {
  const rig = await board({ budget: 10, finished: true, runs: [run(1, [job(["macos-14"], 3)])] });
  await rig.sweep();
  assert.equal(rig.entry(KEY).phase, "finished");
  assert.equal(rig.closes().length, 0);
  assert.equal(rig.prompts().length, 0, "it has no pane");
  assert.equal(rig.entry(KEY).ciTold, holdReason(30, 10, 3), "its next round is told why");
  assert.equal(rig.entry(KEY).ciHold, undefined, "and nothing holds it");
  assert.equal(rig.record()?.held, 3);
});

test("A11-261: a run still starting, or one a person is talking to, is left for a later sweep, and the hold is not recorded", async () => {
  const rig = await board({ budget: 10, runs: [run(1, [job(["macos-14"], 3)])] });
  rig.store.set({ ...rig.store.get(), entries: rig.store.get().entries.map((entry) => ({ ...entry, talk: true })) });
  await rig.sweep();
  assert.equal(rig.closes().length, 0);
  assert.equal(rig.record()?.held, undefined);
  rig.store.set({ ...rig.store.get(), entries: rig.store.get().entries.map(({ talk: _talking, ...entry }) => entry) });
  await rig.sweep();
  assert.equal(rig.closes().length, 1, "once nobody is talking to it");
});

test("A11-261: a workspace herdr will not close is left running, nothing is queued beside it, and the next sweep tries again", async () => {
  const rig = await board({ budget: 10, runs: [run(1, [job(["macos-14"], 3)])] });
  rig.herdr.closing.refusal = "the pane is busy";
  await rig.sweep();
  assert.deepEqual([rig.entry(KEY).phase, rig.entry(KEY).ciHold, rig.record()?.held], ["running", undefined, undefined]);
  rig.herdr.closing.refusal = null;
  await rig.sweep();
  assert.equal(rig.entry(KEY).phase, "queued");
  assert.equal(rig.record()?.held, 3);
});

test("A11-261: a finished run whose workflow runs are all settled is not asked about every sweep, but once every fifteen minutes, and at once while one of its runs is still going", async () => {
  const rig = await board({ budget: 0, finished: true, runs: [run(1, [job(["ubuntu-latest"], 1)])] });
  await rig.sweep();
  await rig.sweep();
  assert.equal(rig.fake.branchCi.asked.length, 1, "read once, then left");
  rig.advance(FINISHED_READ_MS - 1);
  await rig.sweep();
  assert.equal(rig.fake.branchCi.asked.length, 1);
  rig.advance(1);
  await rig.sweep();
  assert.deepEqual(rig.fake.branchCi.asked.map(({ settled }) => settled), [[], [[1, 1]]], "asked again after the quiet time, and told run 1 is settled");
  rig.fake.branchCi.runs.set(branchCiKey(REPOSITORY, BRANCH), [run(2, [job(["ubuntu-latest"], 1)], { status: "in_progress" }), run(1, [job(["ubuntu-latest"], 1)])]);
  rig.advance(FINISHED_READ_MS);
  await rig.sweep();
  await rig.sweep();
  assert.equal(rig.fake.branchCi.asked.length, 4, "a run still going is asked about every sweep");
});

test("A11-261: no more than three tickets are read for the first time in one sweep, the rest follow on the next, and none is read again before its quiet time is over", async () => {
  const rig = await board({ budget: 0, finished: true, others: 4, runs: [run(1, [job(["ubuntu-latest"], 1)])] });
  for (let n = 2; n <= 5; n++) rig.fake.branchCi.runs.set(branchCiKey(REPOSITORY, `nbf-${n}`), [run(10 * n, [job(["ubuntu-latest"], 1)])]);
  await rig.sweep();
  assert.deepEqual(rig.fake.branchCi.asked.map(({ branch }) => branch), ["nbf-1", "nbf-2", "nbf-3"]);
  await rig.sweep();
  assert.deepEqual(rig.fake.branchCi.asked.map(({ branch }) => branch), ["nbf-1", "nbf-2", "nbf-3", "nbf-4", "nbf-5"], "the two left, and not the three read already");
  await rig.sweep();
  assert.equal(rig.fake.branchCi.asked.length, 5);
});

test("A11-261: a finished run whose branch ran nothing is asked about once, not every sweep", async () => {
  const rig = await board({ budget: 0, finished: true, runs: [] });
  await rig.sweep();
  await rig.sweep();
  await rig.sweep();
  assert.equal(rig.fake.branchCi.asked.length, 1);
  assert.deepEqual([rig.record()?.runs, rig.record()?.historyReadAt], [{}, rig.clock()], "only that its history, which holds no run, was read");
  assert.equal(ciViewOf(rig.store.get(), rig.entry(KEY), 10), undefined, "and the card has no CI line");
});

test("A11-261: a finished run whose branch could not be read is asked again by the next sweep, not left for the quiet time, and is counted once it can be", async () => {
  const rig = await board({ budget: 10, finished: true, runs: [run(1, [job(["macos-14"], 3)])] });
  rig.fake.branchCi.runs.delete(branchCiKey(REPOSITORY, BRANCH));
  await rig.sweep();
  assert.equal(rig.fake.branchCi.asked.length, 1);
  assert.equal(rig.record(), undefined, "nothing is counted from a read that failed");
  rig.fake.branchCi.runs.set(branchCiKey(REPOSITORY, BRANCH), [run(1, [job(["macos-14"], 3)])]);
  await rig.sweep();
  assert.equal(rig.fake.branchCi.asked.length, 2, "the next sweep asked again");
  assert.deepEqual(ciViewOf(rig.store.get(), rig.entry(KEY), 10)?.ticket, { pushes: 1, jobs: 1, weighted: 30 });
  await rig.sweep();
  assert.equal(rig.fake.branchCi.asked.length, 2, "and once it was read in full, the quiet time holds");
});

test("A11-261: a ticket whose branch keeps failing does not take the first reads of the others", async () => {
  const rig = await board({ budget: 0, finished: true, others: 4, runs: [] });
  rig.fake.branchCi.runs.delete(branchCiKey(REPOSITORY, BRANCH));
  for (let n = 2; n <= 5; n++) rig.fake.branchCi.runs.set(branchCiKey(REPOSITORY, `nbf-${n}`), [run(10 * n, [job(["ubuntu-latest"], 1)])]);
  await rig.sweep();
  await rig.sweep();
  const readBranches = new Set(rig.fake.branchCi.asked.map(({ branch }) => branch));
  assert.deepEqual([...readBranches].toSorted(compareCodeUnits), ["nbf-1", "nbf-2", "nbf-3", "nbf-4", "nbf-5"], "nbf-1 failed twice, and the other four were all read in two sweeps");
  assert.equal(rig.store.get().ciSpend?.["NBF-5"] !== undefined, true);
});
