// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the code host, herdr and the clock are all injected fakes; nothing is spawned
/** HEY-56: an approved, green pull request with auto-merge off and out of the merge queue is owned by the board, which asks the arm bot to arm it after fifteen minutes, once for each head. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import type { PullFeedback } from "../../plugins/contracts/code-host.ts";
import type { MergeFlow, StackMergeFacts } from "../../plugins/contracts/code-host.types.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { queueNote } from "../board-view/run-reason.ts";
import { firingWaits, unroutedWaits } from "../unrouted-waits/detect.ts";
import type { FiringWait } from "../unrouted-waits/detect.types.ts";
import type { Entry, Outcome } from "../queue/queue-entries-and-outcomes.ts";

const REPO = "a11ign/agent-org";
const NUMBER = 2146;
const URL = `https://github.com/${REPO}/pull/${NUMBER}`;
const HEAD = "c3f2b457e09fb02e0e46763028d538694c498674";
const PUSHED = "d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3";
const ARMED = { repo: REPO, number: NUMBER };
const FLOW: MergeFlow = { autoMerge: true, armWorkflow: true, defaultBranch: "main", private: false, mergeBot: false };
const APPROVED: Partial<PullFeedback> = { reviewDecision: "approved", verdictAtHead: "approved", armed: false };
const READY: Outcome = { kind: "ready-pr", prs: [{ repo: "agent-org", url: URL }] } as Outcome;
const MINUTE = 60_000;
const START = Date.parse("2026-12-15T04:00:00Z");

/** Let the tick a watch may wake, which it does not wait for, finish before the test removes the run's state folder. */
const settled = async () => { for (let i = 0; i < 50; i += 1) await new Promise((resolve) => setImmediate(resolve)); };

type Seen = Readonly<{ feedback?: Partial<PullFeedback>; flow?: MergeFlow | null; base?: string; stack?: Partial<StackMergeFacts>; run?: Partial<Entry> }>;

/** What the arm bot was asked by minute 16 of a run that reads `seen`. */
async function askedAfter16Minutes(seen: Seen) {
  const run = stuckRun(seen);
  await run.watchAt(0);
  await run.watchAt(16);
  return run.requests();
}

/** A finished run whose pull request is approved, green, unarmed and out of the queue, over a code host that reads `seen`. */
function stuckRun(seen: Seen = {}) {
  const clock = { at: START };
  const fixture = poolFixture({ keys: ["NBF-1"], tickets: { drafts: false }, now: () => clock.at });
  const host = createFakeCodeHost("worker-bot");
  host.seedPull(REPO, NUMBER, { head: HEAD, base: seen.base ?? "main", queue: { queued: false, removals: [] }, feedback: { ...APPROVED, ...seen.feedback } });
  if (seen.flow !== null) host.seedMergeFlow(REPO, seen.flow ?? FLOW);
  if (seen.stack !== undefined) host.stackMerges.facts.set(URL, seen.stack);
  const queue = fixture.store.get();
  fixture.store.set({ ...queue, entries: [{ ...queue.entries[0], phase: "finished", finishedAt: START - MINUTE, outcome: READY, ...seen.run }] });
  const pool = fixture.restart({ codeHost: host });
  const watchAt = async (minutes: number) => {
    clock.at = START + minutes * MINUTE;
    await pool.watchFeedback();
    await settled();
  };
  const firingAt = (minutes: number): FiringWait[] => firingWaits(unroutedWaits(fixture.store.get(), []), {}, START + minutes * MINUTE).filter(({ kind }) => kind === "approved-unqueued");
  return { host, watchAt, firingAt, entry: () => fixture.store.get().entries[0], requests: () => host.stackMerges.requests };
}

test("HEY-56: a head unarmed for 16 minutes gets an ask, the signal does not fire at minute 31, and fires 30 minutes after the ask", async () => {
  const run = stuckRun();
  await run.watchAt(0);
  await run.watchAt(14);
  assert.deepEqual(run.requests(), [], "not yet stuck for 15 minutes");
  await run.watchAt(16);
  assert.deepEqual(run.requests(), [ARMED], "asked once it is");
  await run.watchAt(31);
  assert.deepEqual(run.requests(), [ARMED], "and only once at the head");
  assert.deepEqual(run.firingAt(31), [], "the ask owns the wait: 31 minutes unmerged is 15 since it");
  assert.deepEqual(run.firingAt(46), [], "30 minutes since the ask is not past the limit");
  assert.deepEqual(run.firingAt(47).map(({ id, since }) => [id, since]), [[`approved-unqueued:${URL}`, START + 16 * MINUTE]], "still unarmed 31 minutes after the ask");
});

test("HEY-56: the card gets no line for the ask: the record keeps when it was made, and no note", async () => {
  const run = stuckRun();
  await run.watchAt(0);
  await run.watchAt(16);
  assert.deepEqual(run.entry().queueHeads?.[URL], { head: HEAD, step: "asked", removals: 0, armAskedAt: START + 16 * MINUTE });
  assert.equal(queueNote(run.entry()), null);
});

test("HEY-56: a new head gets its own ask, 15 minutes after it is first read stuck", async () => {
  const run = stuckRun();
  await run.watchAt(0);
  await run.watchAt(16);
  Object.assign(run.host.pullAt(URL)!, { head: PUSHED });
  await run.watchAt(20);
  assert.deepEqual(run.requests(), [ARMED], "the new head has only just been read");
  await run.watchAt(36);
  assert.deepEqual(run.requests(), [ARMED, ARMED]);
  assert.equal(run.entry().queueHeads?.[URL]?.head, PUSHED);
});

test("HEY-56: no ask is made where something other than auto-merge keeps the pull request out, or where the board cannot tell or may not ask", async () => {
  const cases: readonly (readonly [string, Seen])[] = [
    ["auto-merge is on", { feedback: { armed: true } }],
    ["the host does not say whether it is armed", { feedback: { armed: undefined } }],
    ["it is stacked on another branch", { base: "admin/blocker" }],
    ["it conflicts with its base", { feedback: { conflicting: true } }],
    ["GitHub asks for changes", { feedback: { reviewDecision: "changes-requested" } }],
    ["the repository has no arm workflow", { flow: { ...FLOW, armWorkflow: false } }],
    ["the repository does not allow auto-merge", { flow: { ...FLOW, autoMerge: false } }],
    ["a private repository's flow is the merge bot", { flow: { ...FLOW, autoMerge: false, private: true, mergeBot: true } }],
    ["its repository's merge flow was never read, so neither the flow nor the default branch is known", { flow: null, base: "admin/blocker" }],
    ["GitHub refused its stack merge", { stack: { stacked: true, refusal: { head: HEAD, reason: "the stack is not mergeable" } } }],
  ];
  for (const [what, seen] of cases) assert.deepEqual(await askedAfter16Minutes(seen), [], what);
});

test("HEY-56: a refused ask is made again by the next watch, and until one is taken the wait counts from when the pull request was first read unmerged", async () => {
  const run = stuckRun();
  run.host.stackMerges.requestRefusal = "workflow not found (HTTP 404)";
  await run.watchAt(0);
  await run.watchAt(16);
  assert.deepEqual(run.entry().queueHeads?.[URL], { head: HEAD, step: "asked", removals: 0, refused: "workflow not found (HTTP 404)" });
  assert.deepEqual(run.firingAt(31).map(({ since }) => since), [START], "nothing armed it, so nobody owns it yet");
  run.host.stackMerges.requestRefusal = null;
  await run.watchAt(32);
  assert.deepEqual(run.requests(), [ARMED]);
  assert.deepEqual(run.entry().queueHeads?.[URL], { head: HEAD, step: "asked", removals: 0, armAskedAt: START + 32 * MINUTE });
});

test("HEY-56: the time a pull request was armed does not count: after auto-merge is turned off it is asked about 15 minutes later, not at once", async () => {
  const run = stuckRun({ feedback: { armed: true } });
  await run.watchAt(0);
  await run.watchAt(60);
  Object.assign(run.host.pullAt(URL)!, { feedback: APPROVED });
  await run.watchAt(61);
  await run.watchAt(76);
  assert.deepEqual(run.requests(), [], "unarmed for 15 minutes or less");
  await run.watchAt(77);
  assert.deepEqual(run.requests(), [ARMED]);
});

test("HEY-56: a run that waits on a person's answer has its approved pull request asked about too, as the arm bot arms it on approval whatever the run says", async () => {
  const run = stuckRun({ run: { outcome: { kind: "needs-human", reason: "which colour?" } as Outcome, review: [{ repo: "agent-org", url: URL }] } });
  await run.watchAt(0);
  await run.watchAt(16);
  assert.deepEqual(run.requests(), [ARMED]);
});
