/**
 * HEY-108 (A11-310, A11-586, A11-587): a run that ended `needs-human` for lost push access holds no pull request, and a person pushed its branch and opened the pull request with the run's own body ("Closes KEY"). The tracker
 * refresh finds that pull request by the key its body names (`ticketPullsOf`), adopts it as the run's own, and the run's merged pull request then completes the ticket. A mention of the key is no pull request of the ticket, a pull request
 * of an earlier plan step is an earlier run's, and the code host is asked once in ten minutes. Every test runs the real pool over the contract's in-memory tracker and code host.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { needsYouItems } from "../../../mcp/attention/needs-you-items.ts";
import { fakeTicket } from "../../../plugins/fakes/tracker.ts";
import { runStatus } from "../../board-view/pull-status-and-notes/status-and-holds.ts";
import type { ViewEntry } from "../../board-view/view-types-and-filters.ts";
import { closed, logged, parkedNeedsHuman, PR, QUESTION, run, seedMerged, seedPullAt, type World, world } from "../../pool-tracker/pool-blocker-cleared.test.support.ts";
import { retry } from "../../queue/person-actions/queue-retry.ts";
import type { Entry, Queue } from "../../queue/queue-entries-and-outcomes.ts";
import { recordPullStates } from "../../queue/queue-transitions.ts";
import { logEvent } from "../../queue/run-log.ts";
import { loadReviewerGate } from "../../reviewer-port/reviewer-port.ts";
import { reviewedRepositoriesOf, warmOrigins } from "../../reviewer-port/reviewer-port/clone-repositories.ts";
import { programStandIns } from "../fixtures/program-stand-ins.test.support.ts";
import type { Clock } from "../index.types.ts";
import type { Reviewing } from "./pool-naming-adoption.types.ts";

async function reviewing(now?: Clock): Promise<Reviewing> {
  await loadReviewerGate();
  const made = world(now);
  const repositories = reviewedRepositoriesOf(made.settings.clones, await warmOrigins(made.settings.clones, programStandIns().originRun));
  for (const repository of repositories) made.codeHost.seedRepository(repository);
  return { ...made, person: `https://github.com/${repositories[0]}/pull/2311`, repository: repositories[0] };
}

const naming = ({ codeHost }: World): string[] => codeHost.calls.filter((call) => call.startsWith("pullsNaming"));

test("HEY-108: a needs-human run with no pull request, whose merged pull request a person opened with Closes KEY, ends completed, holding it, with its workspace closed and its ticket completed", async () => {
  const made = await reviewing();
  accessHandBack(made, "Closes NBF-1");
  assert.equal(runStatus(run(made)), "needs-you", "the incident: the pull request merged and the card still asks");
  const lines = await logged(() => made.pool.refreshTracker());
  assert.deepEqual(run(made).review, [{ repo: made.person.split("/", 5)[4], url: made.person }]);
  assert.equal(runStatus(run(made)), "completed");
  assert.deepEqual([closed(made).map((arguments_) => arguments_.at(-1)), run(made).workspace, made.tracker.ticketOf("NBF-1")?.statusType], [["w1"], undefined, "completed"]);
  assert.ok(lines.some((line) => line.includes(`NBF-1: ${made.repository} #2311, found on the code host, naming it with Closes/Refs, adopted`)), lines.join(""));
});

test("HEY-108: an open pull request a person opened with Closes KEY is adopted: the run holds it and its state, and stays parked while it is open, as any needs-human run does", async () => {
  const made = await reviewing();
  accessHandBack(made, "Closes NBF-1", "open");
  await made.pool.refreshTracker();
  assert.deepEqual([run(made).review?.map(({ url }) => url), run(made).pullStates?.[made.person]], [[made.person], "open"]);
  assert.deepEqual([runStatus(run(made)), run(made).workspace, closed(made)], ["needs-you", "w1", []]);
});

test("HEY-108: the adopted pull request's merge is seen without the tracker linking it, once the host is asked again, and the run completes", async () => {
  let now = 100;
  const made = await reviewing(() => now);
  accessHandBack(made, "Closes NBF-1", "open");
  await made.pool.refreshTracker();
  seedMerged(made.codeHost, made.person, "Closes NBF-1");
  await made.pool.refreshTracker();
  assert.equal(runStatus(run(made)), "needs-you", "inside the ten minutes the host is not asked again");
  now += 10 * 60_000;
  await made.pool.refreshTracker();
  assert.deepEqual([runStatus(run(made)), run(made).workspace, made.tracker.ticketOf("NBF-1")?.statusType], ["completed", undefined, "completed"]);
});

test("HEY-108: a pull request that only mentions the key is not the ticket's, so nothing is adopted and the run keeps asking", async () => {
  const made = await reviewing();
  accessHandBack(made, "Holds step 2 until NBF-1 merges");
  await made.pool.refreshTracker();
  assert.deepEqual([run(made).review, runStatus(run(made)), closed(made)], [undefined, "needs-you", []]);
});

test("HEY-108: the merged pull request of a plan step is an earlier run's work and is not adopted", async () => {
  const made = await reviewing();
  accessHandBack(made, "Closes NBF-1");
  made.store.set({ ...made.store.get(), entries: [{ ...run(made), steps: [{ step: 1, prs: [made.person] }] } as unknown as Entry] });
  await made.pool.refreshTracker();
  assert.deepEqual([run(made).review, runStatus(run(made))], [undefined, "needs-you"]);
});

test("HEY-108: a pull request the log saw merge before this run started is an earlier run's work and is not adopted", async () => {
  const made = await reviewing();
  accessHandBack(made, "Closes NBF-1");
  made.store.set(logEvent({ ...made.store.get(), entries: [{ ...run(made), startedAt: 500 }] }, "NBF-1", { at: 400, body: { kind: "merged", url: made.person } }));
  await made.pool.refreshTracker();
  assert.deepEqual([run(made).review, runStatus(run(made))], [undefined, "needs-you"]);
});

test("HEY-108: a pull request closed unmerged, and the open pull request of the step this run is stacked on, are not this run's and are not adopted", async () => {
  const closedOne = await reviewing();
  accessHandBack(closedOne, "Closes NBF-1", "closed");
  await closedOne.pool.refreshTracker();
  assert.deepEqual([run(closedOne).review, runStatus(run(closedOne))], [undefined, "needs-you"]);
  const stacked = await reviewing();
  accessHandBack(stacked, "Refs NBF-1\n\nPartial: step 1 of 2: the rest", "open");
  stacked.store.set({ ...stacked.store.get(), entries: [{ ...run(stacked), stepBase: { step: 1, repo: "a11ign", url: stacked.person, branch: "b", head: null } } as unknown as Entry] });
  await stacked.pool.refreshTracker();
  assert.equal(run(stacked).review, undefined);
});

test("HEY-108: a run whose ticket the tracker completed is not searched", async () => {
  const made = await reviewing();
  accessHandBack(made, "Closes NBF-1");
  made.tracker.seed(fakeTicket("NBF-1", { status: "Done", statusType: "completed" }));
  await made.pool.refreshTracker();
  assert.deepEqual([naming(made), run(made).review], [[], undefined]);
});

test("HEY-108: the host's state of a pull request the run holds never replaces one the tracker read as merged", async () => {
  const made = await reviewing();
  parkedNeedsHuman(made, { reason: QUESTION, state: "merged", body: "none" });
  made.store.set({ ...made.store.get(), entries: [{ ...run(made), review: [{ repo: "agent-org", url: PR }, { repo: "agent-org", url: made.person }] }] });
  seedPullAt(made.codeHost, PR, { body: "Closes NBF-1", state: "open" });
  seedPullAt(made.codeHost, made.person, { body: "Closes NBF-1", state: "open" });
  await made.pool.refreshTracker();
  assert.deepEqual([run(made).pullStates?.[PR], run(made).pullStates?.[made.person]], ["merged", "open"]);
});

test("HEY-108: the code host is asked once in ten minutes for a key, and again after them", async () => {
  let now = 100;
  const made = await reviewing(() => now);
  accessHandBack(made, "Mentions NBF-1 only");
  await made.pool.refreshTracker();
  await made.pool.refreshTracker();
  assert.equal(naming(made).length, 1, "the second refresh, in the same ten minutes, does not search");
  now += 10 * 60_000;
  await made.pool.refreshTracker();
  assert.equal(naming(made).length, 2);
});

test("HEY-108: a needs-human run that holds a pull request is given no other, and one whose pull request merged is not searched", async () => {
  const open = await reviewing();
  parkedNeedsHuman(open, { reason: QUESTION, state: "open", body: "none" });
  seedMerged(open.codeHost, open.person, "Closes NBF-1");
  await open.pool.refreshTracker();
  assert.deepEqual(run(open).review?.map(({ url }) => url), [PR], "the pull request it holds stays the only one");
  const merged = await reviewing();
  parkedNeedsHuman(merged, { reason: QUESTION, state: "merged", body: "Refs NBF-9" });
  await merged.pool.refreshTracker();
  assert.deepEqual(naming(merged), []);
});

test("HEY-108: a run whose ticket the tracker cancelled is not searched", async () => {
  const made = await reviewing();
  accessHandBack(made, "Closes NBF-1");
  made.store.set({ ...made.store.get(), entries: [{ ...run(made), trackerState: "canceled" }] });
  await made.pool.refreshTracker();
  assert.deepEqual([naming(made), run(made).review], [[], undefined]);
});

/** NBF-1's run in the world `made`, finished on `kind` with nothing on record, its open pull request on the code host. */
function emptiedRun(made: Reviewing, kind: "no-outcome" | "wrong-repo"): void {
  accessHandBack(made, "Closes NBF-1", "open");
  made.store.set({ ...made.store.get(), entries: [{ ...run(made), outcome: { kind, ...(kind === "wrong-repo" && { where: "elsewhere" }) } as Entry["outcome"] }] });
}

/** NBF-1's run in the world `made`, parked on an access hand-back: it holds no pull request, the tracker links none, and the person's pull request stands in `state` with `body`. */
function accessHandBack(made: Reviewing, body: string, state: "open" | "merged" | "closed" = "merged"): void {
  parkedNeedsHuman(made, { held: false, linked: false, body: "none", reason: "access: the workers App lost push after the repository moved" });
  seedPullAt(made.codeHost, made.person, { body, state });
}

const actOf = (made: Reviewing): string => needsYouItems([run(made) as unknown as ViewEntry], 100)[0].act;

test("HEY-627: a no-outcome run with nothing on record holds its open pull request after a refresh, and its needs-you item names respond and not dismiss", async () => {
  const made = await reviewing();
  emptiedRun(made, "no-outcome");
  assert.match(actOf(made), /dismiss\(/, "before the refresh the item names dismiss");
  await made.pool.refreshTracker();
  assert.deepEqual([run(made).review?.map(({ url }) => url), run(made).pullStates?.[made.person]], [[made.person], "open"]);
  assert.match(actOf(made), /respond\(key: "NBF-1"\)/);
  assert.doesNotMatch(actOf(made), /dismiss\(/);
});

test("HEY-627: a wrong-repo run is not looked up, so its Retry stays in the repository it named", async () => {
  const made = await reviewing();
  emptiedRun(made, "wrong-repo");
  await made.pool.refreshTracker();
  assert.deepEqual([naming(made), run(made).review], [[], undefined]);
});

test("HEY-627: a planning run that adopted a pull request is retried as a planner, not as a review round of it", async () => {
  const made = await reviewing();
  emptiedRun(made, "no-outcome");
  made.store.set({ ...made.store.get(), entries: [{ ...run(made), workspace: undefined, plan: { model: "opus", effort: "max" } }] });
  await made.pool.refreshTracker();
  assert.equal(run(made).review?.length, 1, "POSITIVE CONTROL: adopted");
  const [queued] = retry(made.store.get(), "NBF-1", { now: 200 }).entries;
  assert.deepEqual([queued.phase, queued.review, queued.plan?.model], ["queued", undefined, "opus"]);
  const [asked] = retry({ ...made.store.get(), entries: [{ ...run(made), asked: true }] }, "NBF-1", { now: 200 }).entries;
  assert.equal(asked.review?.length, 1, "a review round a person asked for stays one");
});

test("HEY-627: a planning run that asked, holding a pull request, is retried as a planner too", async () => {
  const made = await reviewing();
  accessHandBack(made, "Closes NBF-1", "open");
  made.store.set({ ...made.store.get(), entries: [{ ...run(made), workspace: undefined, plan: { model: "opus", effort: "max" } }] });
  await made.pool.refreshTracker();
  assert.equal(run(made).review?.length, 1, "POSITIVE CONTROL: adopted");
  const [queued] = retry(made.store.get(), "NBF-1", { now: 200 }).entries;
  assert.deepEqual([queued.phase, queued.review], ["queued", undefined]);
});

test("HEY-627: a run whose lookup the host cannot answer does not stop the next run being looked up", async () => {
  const made = await reviewing();
  emptiedRun(made, "no-outcome");
  const second = { ...run(made), ticket: { ...run(made).ticket, key: "NBF-2" } };
  made.store.set({ ...made.store.get(), entries: [run(made), second] });
  seedPullAt(made.codeHost, made.person, { body: "Closes NBF-2", state: "open" });
  const read = made.codeHost.pullsNaming.bind(made.codeHost);
  made.codeHost.pullsNaming = async (key, repositories) => (key === "NBF-1" ? null : read(key, repositories));
  await logged(() => made.pool.refreshTracker());
  assert.deepEqual(made.store.get().entries.map(({ review }) => review?.length), [undefined, 1]);
});

test("HEY-627: a run queued again while the host is being asked is not given the pull request", async () => {
  const made = await reviewing();
  emptiedRun(made, "no-outcome");
  const read = made.codeHost.pullsNaming.bind(made.codeHost);
  made.codeHost.pullsNaming = async (key, repositories) => {
    made.store.set({ ...made.store.get(), entries: [{ ...run(made), phase: "queued", outcome: undefined }] });
    return read(key, repositories);
  };
  await made.pool.refreshTracker();
  assert.equal(run(made).review, undefined);
});

const HELD = "https://github.com/hey-proxie/atomaut/pull/2311";
const OTHER = "https://github.com/hey-proxie/atomaut/pull/1";

/** The tracker's read of NBF-1 is `read`, and the queue has the run, finished on a question, with {@link HELD} recorded `merged` and held unless `own` says otherwise. */
const DEFAULT_OWN: Partial<Entry> = { review: [{ repo: "atomaut", url: HELD }] };

const queueOf = (read: Record<string, "open" | "merged" | "closed">, own: Partial<Entry> = DEFAULT_OWN): Queue => {
  const entry = { ticket: { key: "NBF-1" }, phase: "finished", outcome: { kind: "needs-human", reason: "x" }, pullStates: { [HELD]: "merged" }, ...own } as unknown as Entry;
  return recordPullStates({ entries: [entry], paused: false, max: 3 } as unknown as Queue, new Map([["NBF-1", read]]), 1000);
};

test("HEY-108: a merged state recorded for a pull request the run holds survives a tracker read that leaves it out, beside the states the read has", () => {
  assert.deepEqual(queueOf({}).entries[0].pullStates, { [HELD]: "merged" });
  assert.deepEqual(queueOf({ [OTHER]: "open" }).entries[0].pullStates, { [HELD]: "merged", [OTHER]: "open" });
});

test("HEY-108: a state the tracker does read wins, and one for a pull request the run does not hold is dropped", () => {
  assert.deepEqual(queueOf({ [HELD]: "closed" }).entries[0].pullStates, { [HELD]: "closed" });
  assert.deepEqual(queueOf({}, {}).entries[0].pullStates, {});
});

test("HEY-108: an open state the tracker leaves out is not kept: it is read again", () => {
  const entry = { ticket: { key: "NBF-1" }, phase: "finished", outcome: { kind: "needs-human", reason: "x" }, pullStates: { [HELD]: "open" }, review: [{ repo: "atomaut", url: HELD }] } as unknown as Entry;
  const next = recordPullStates({ entries: [entry], paused: false, max: 3 } as unknown as Queue, new Map([["NBF-1", {}]]), 1000);
  assert.deepEqual(next.entries[0].pullStates, {});
});
