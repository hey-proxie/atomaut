/**
 * module: HEY-83 -- a feedback round that ends `reviewed` with the reviewer's block standing and nothing pushed or replied is a person's; a finding that has had two rounds starts no third; and a round that asks the person's session about a finding is
 * left waiting. The shape of A11-583 (a11ign/announcement-emulator#62): changes requested, a one-minute round, no commit, no reply.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import { attentionItems } from "../../../mcp/needs-attention.ts";
import { fakePullUrl } from "../../../plugins/fakes/code-host.ts";
import { STALE_BLOCK_MINUTES } from "../../board-view/pull-reviews/stale-block.ts";
import { workingNote } from "../../board-view/pull-status-and-notes/run-notes.ts";
import { runStatus } from "../../board-view/pull-status-and-notes/status-and-holds.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { approve, respond } from "../../queue/queue-transitions.ts";
import { takeWorkersLogin } from "../../reviewer-port/reviewer-port.ts";
import { sessionAsksRoute } from "../../session-asks/session-asks.ts";
import type { SessionAsksView } from "../../session-asks/session-asks.types.ts";
import type { Run } from "./index.types.ts";
import type { ReviewedCase, RunAction } from "./pool-feedback-round-end.types.ts";
import { block, feedbackRun, FINDING, hasNeedsYou, moveHead, NAME, reasonOf, startQueuedRound, workerReplies, workerStops } from "./pool-feedback-round-fixture.ts";
import { BODY, clock, HEAD, MINUTE, REPO, settled, standoffRun } from "./pool-standoff-fixture.ts";

const OTHER = "Blocker: the retry loop never ends (`src/retry.ts:40`).";

test("HEY-83: a feedback round that ends with no push and no reply at the blocked head is Needs you, quoting the finding, logged, and listed in needs_attention", async () => {
  const run = await feedbackRun();
  await workerStops(run, { kind: "reviewed" });
  assert.equal(run.entry().outcome?.kind, "needs-human", "not reviewed");
  assert.equal(runStatus(run.entry()), "needs-you");
  assert.ok(reasonOf(run).startsWith("The feedback round ended with no new push and no reply, and the reviewer still requests changes on a11ign/nbl-ui-netbox #1 at `h1`."), reasonOf(run));
  assert.ok(reasonOf(run).includes(`> ${FINDING}`), "the reviewer's blocking finding is quoted");
  assert.equal(hasNeedsYou(run), true, "the person's notification");
  const items = attentionItems({ asks: [], queue: run.fixture.store.get(), health: { notStarting: null, queueStalled: false } as never }, clock.ms);
  const item = items.find((each) => each.kind === "needs-you" && each.key === "NBF-1");
  assert.ok(item?.reason.includes(FINDING), JSON.stringify(items));
});

test("HEY-83: a reply from before the block does not answer it", async () => {
  const run = await feedbackRun();
  run.reply("Looking.", 25);
  await workerStops(run, { kind: "reviewed" });
  assert.equal(run.entry().outcome?.kind, "needs-human");
});

test("HEY-83: a stand-off both routes have ended answers nothing", async () => {
  const run = await feedbackRun();
  holdStandoff(run, "done");
  await workerStops(run, { kind: "reviewed" });
  assert.equal(run.entry().outcome?.kind, "needs-human");
});

test("HEY-83: the worker of a stopped round that then pushes and writes reviewed again ends reviewed", async () => {
  const run = await feedbackRun();
  await workerStops(run, { kind: "reviewed" });
  moveHead(run, "h2");
  clock.ms += MINUTE;
  await workerStops(run, { kind: "reviewed" });
  assert.equal(run.entry().outcome?.kind, "reviewed");
});

test("HEY-83: an outcome file that could not be read, corrected after the run lost its workspace, is still applied", async () => {
  const run = await feedbackRun();
  await workerStops(run, { kind: "bogus" });
  dropWorkspace(run);
  moveHead(run, "h2");
  clock.ms += MINUTE;
  await workerStops(run, { kind: "reviewed" });
  assert.equal(run.entry().outcome?.kind, "reviewed");
});

test("HEY-83: a round a person asked for with Respond to review is held to the same", async () => {
  const run = await standoffRun();
  block(run, HEAD);
  clock.ms = 40 * MINUTE;
  run.fixture.store.set(respond(run.fixture.store.get(), "NBF-1", { now: clock.ms }));
  await startQueuedRound(run);
  await workerStops(run, { kind: "reviewed" });
  assert.equal(run.entry().outcome?.kind, "needs-human");
});

const ANSWERED: readonly ReviewedCase[] = [
  { how: "pushed", act: (run) => moveHead(run, "h2") },
  { how: "pushed, and was blocked again at the new head", act: (run) => block(run, "h2") },
  { how: "replied", act: (run) => run.reply("Not a defect: the records are gone, see the log.", 41.5) },
  { how: "found its block already replied to", act: (run) => run.reply("Not a defect: the records are gone, see the log.", 35) },
  { how: "found its block a stand-off the board is still deciding", act: (run) => holdStandoff(run, "open") },
  { how: "edited the description", act: ({ pull }) => Object.assign(pull, { body: `${BODY}\nThe records were deleted on 2026-12-01.` }) },
  { how: "has a pull request that merged meanwhile", act: ({ pull }) => Object.assign(pull, { state: "merged" }) },
  { how: "has replies that cannot be read", act: ({ host }) => Object.assign(host, { readReplies: async () => null }) },
  { how: "has a pull request that cannot be read", act: ({ host }) => Object.assign(host, { readPullFeedback: async () => null }) },
  { how: "has reviews that cannot be read", act: ({ host }) => Object.assign(host, { readReviewState: async () => { throw new Error("GitHub said 502"); } }) },
];

for (const { how, act } of ANSWERED) {
  test(`HEY-83: a feedback round that ${how} ends reviewed`, () => assertEndsReviewed(act));
}

async function assertEndsReviewed(act: RunAction): Promise<void> {
  const run = await feedbackRun();
  act(run);
  await workerStops(run, { kind: "reviewed" });
  assert.equal(run.entry().outcome?.kind, "reviewed");
  assert.equal(hasNeedsYou(run), false);
}

test("HEY-679: the board's comment on why it holds the pull request is no reply of the worker", async () => {
  const run = await feedbackRun();
  run.reply("<!-- board-hold -->\nHeld by the board since 00:00Z. It waits for a review of aaaaaaa.", 41.5);
  await workerStops(run, { kind: "reviewed" });
  assert.equal(run.entry().outcome?.kind, "needs-human");
});

test("HEY-83: a finding that has had two rounds starts no third: the run reads Needs you, quoting it", async () => {
  const run = await twoRoundsOnOneFinding();
  block(run, "aaaaaaa4", FINDING.replace(":12", ":19"));
  await run.pool.watchFeedback();
  await settled();
  assert.equal(run.entry().phase, "finished", "no round is queued");
  assert.equal(runStatus(run.entry()), "needs-you");
  assert.ok(run.entry().handedBack?.startsWith(`The reviewer has blocked ${run.url} on the same finding through 2 rounds: the board stopped.`), run.entry().handedBack);
  assert.ok(run.entry().handedBack?.includes("> Blocker: the round-one fleet records are missing"), run.entry().handedBack);
  assert.equal(hasNeedsYou(run), true);
});

test("HEY-83: a different finding after two rounds on one starts its round, under the same sections and boilerplate", async () => {
  const run = await twoRoundsOnOneFinding();
  block(run, "aaaaaaa4", OTHER);
  await run.pool.watchFeedback();
  await settled();
  assert.notEqual(run.entry().phase, "finished", "the board started the round");
  assert.equal(run.entry().handedBack, undefined);
});

test("HEY-83: Respond to review on a run stopped for a repeated finding gives the finding its rounds again", async () => {
  const run = await twoRoundsOnOneFinding();
  block(run, "aaaaaaa4");
  await run.pool.watchFeedback();
  await settled();
  const answered = respond(run.fixture.store.get(), "NBF-1", { now: clock.ms });
  assert.equal(answered.entries[0].phase, "queued");
  assert.equal(answered.entries[0].findingRounds, undefined);
});

test("HEY-83: a person's Approve drops the rounds counted on each finding, as it drops the count of the board's rounds", async () => {
  const run = await standoffRun();
  const queue = run.fixture.store.get();
  const drafted = { ...queue.entries[0], outcome: { kind: "draft-pr" as const, prs: [{ repo: REPO, url: run.url }] }, findingRounds: { a1: 2 }, rounds: 2 };
  const approved = approve({ ...queue, entries: [drafted] }, "NBF-1", clock.ms).entries[0];
  assert.deepEqual([approved.phase, approved.findingRounds, approved.rounds], ["queued", undefined, undefined]);
});

test("HEY-83: the round the board starts for a stale block counts against its finding", async () => {
  const run = await standoffRun();
  block(run, HEAD);
  await run.pool.watchFeedback();
  clock.ms += (STALE_BLOCK_MINUTES + 1) * MINUTE;
  await run.pool.watchFeedback();
  await settled();
  assert.equal(run.entry().blockAsked?.[run.url], HEAD, "POSITIVE CONTROL: the stale block got its round");
  assert.deepEqual(Object.values(run.entry().findingRounds ?? {}), [1]);
});

test("HEY-83: a round that waited past the hour on its blocked pull request, then replied and wrote reviewed, ends reviewed with no fresh agent", async () => {
  const run = await waitingRound({ ciRun: `${REPO}#7` }, 58);
  clock.ms += 5 * MINUTE;
  run.reply("The records are gone, see the log.", clock.ms / MINUTE);
  await workerStops(run, { kind: "reviewed" });
  assert.equal(run.entry().outcome?.kind, "reviewed");
  assert.equal(run.entry().fallbacks, undefined);
});

test("HEY-83: a round that asks the person's session for something else is still told of the block", async () => {
  const run = await waitingRound({ session: "run `atomaut update` on the Mac", escalation: "access" }, 3);
  assert.equal(run.prompted().length, 1);
});

const ASK = "The finding asks for round-one fleet records that no longer exist. Drop the line, or rerun round one? I recommend dropping it.";

test("HEY-83: a round that asks the person's session about its finding waits, listed in the session's queue, and is not prompted or ended for the block it asked about", async () => {
  const run = await waitingRound({ session: ASK, escalation: "contradicts" }, 90);
  assert.equal(run.entry().phase, "running");
  assert.equal(run.entry().outcome, undefined);
  assert.equal(workingNote(run.entry())?.waiting, true);
  assert.deepEqual(run.prompted(), []);
  const board = { stateDir: run.fixture.settings.stateDir, now: () => clock.ms, queue: run.fixture.store.get };
  const { asks } = present(sessionAsksRoute(board, { method: "GET", path: "/api/session-asks", query: new URLSearchParams() }), "the response listing the session asks")[1] as SessionAsksView;
  assert.deepEqual(asks.map(({ kind, key, ask }) => ({ kind, key, ask })), [{ kind: "waiting-run", key: "NBF-1", ask: ASK }]);
});

test("HEY-83: POSITIVE CONTROL: a round that waits on something else is still told of the block", async () => {
  const run = await waitingRound({ ciRun: `${REPO}#7` }, 3);
  assert.equal(run.prompted().length, 1);
});

/** The run's entry without its workspace, as one whose agent is gone, in the `fixture` that holds it. */
function dropWorkspace({ fixture }: Run): void {
  const queue = fixture.store.get();
  fixture.store.set({ ...queue, entries: [{ ...queue.entries[0], workspace: undefined }] });
  fixture.status.delete(NAME);
}

/** The run of the `fixture` holds a stand-off on `url` at the blocked head, at `stage`. */
function holdStandoff({ fixture, url }: Run, stage: "open" | "done"): void {
  const queue = fixture.store.get();
  fixture.store.set({ ...queue, entries: [{ ...queue.entries[0], standoff: { url, head: HEAD, review: "", reasons: "", reply: null, decisions: null, stage } as Entry["standoff"] }] });
}

/** A run whose finding has had two rounds, each started by the watch and ended with a push. */
async function twoRoundsOnOneFinding(): Promise<Run> {
  const run = await standoffRun();
  clock.ms = 40 * MINUTE;
  await watchedRound(run, "aaaaaaa2");
  clock.ms += MINUTE;
  await watchedRound(run, "aaaaaaa3");
  clock.ms += MINUTE;
  return run;
}

/** One round of the `run` that the watch starts on the reviewer's block at `head`, ended with a push. */
async function watchedRound(run: Run, head: string): Promise<void> {
  block(run, head);
  await run.pool.watchFeedback();
  await settled();
  await startQueuedRound(run);
  moveHead(run, `${head}-pushed`);
  await workerStops(run, { kind: "reviewed" });
  assert.equal(run.entry().outcome?.kind, "reviewed");
}

/** A feedback round whose worker wrote `working` on `wait` while its blocked pull request is one it opened, watched for `minutes` with its agent idle. */
async function waitingRound(wait: Record<string, unknown>, minutes: number) {
  const run = await feedbackRun();
  const queue = run.fixture.store.get();
  run.fixture.store.set({ ...queue, entries: [{ ...queue.entries[0], opened: [{ repo: REPO, url: fakePullUrl(REPO, 1) }] }] });
  await workerStops(run, { kind: "working", reason: "the finding asks for records that do not exist", waitingOn: [wait], until: new Date(clock.ms + 24 * 60 * MINUTE).toISOString() });
  await idleFor(run, minutes);
  const prompted = () => run.fixture.herdr.calls.filter((arguments_) => arguments_.includes("prompt") && String(arguments_.at(-1)).includes("asking for changes"));
  return { ...run, prompted };
}

async function idleFor(run: Run, minutes: number): Promise<void> {
  for (let passed = 0; passed < minutes; passed += 1) await minutePasses(run);
}

async function minutePasses(run: Run): Promise<void> {
  clock.ms += MINUTE;
  await run.pool.tick();
  await settled();
}

test.afterEach(() => takeWorkersLogin(null));

test("HEY-245: an ordinary reply by the workers' App, on a board that acts as another account, ends the round reviewed", async () => {
  takeWorkersLogin("x-workers[bot]");
  const run = await feedbackRun();
  workerReplies(run, { text: "Not a defect: the records are gone, see the log." });
  await workerStops(run, { kind: "reviewed" });
  assert.equal(run.entry().outcome?.kind, "reviewed");
  assert.equal(hasNeedsYou(run), false);
});
