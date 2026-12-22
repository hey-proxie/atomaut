// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the code host, the reviewer, herdr, the tracker and the clock are all injected fakes; nothing is spawned
/**
 * module: a reviewer is briefed with the ticket's Decisions as the tracker holds them now (HEY-207): several sections, added while the run was running, by `add_decision` or by hand in the tracker.
 * Built on `pool-fixture.ts` with a fake tracker as the pool's source and `decisionRoute` writing to it, as the board serves `add_decision`. The run's copy of its ticket is what the reviewer's brief reads.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import { createFakeReviewer } from "../plugins/fakes/reviewer.ts";
import { createFakeTracker, fakeTicket } from "../plugins/fakes/tracker.ts";
import { boardLogOf } from "./board-log-capture.ts";
import { decisionRoute } from "./decision-route.ts";
import { decisionLanded } from "./pool-decisions-change.ts";
import { herdrName } from "./pool.ts";
import { poolFixture } from "./pool-fixture.ts";
import { ticketTextRead } from "./queue/queue-held-text.ts";
import type { Outcome } from "./queue/queue-entries-and-outcomes.ts";
import { loadReviewerGate, REVIEWER_LOGIN } from "./reviewer-port.ts";
import type { TicketSource } from "./source.ts";

const REPO = "a11ign/nbl-ui-netbox";
const MINUTE = 60_000;
const START = "Fix the toast.\n\n## Done-when\n\n- the toast reads right\n";

/** A run NBF-1 that holds pull request 1 while it runs, over a fake tracker that holds its ticket, with a reviewer. */
async function holding() {
  await loadReviewerGate();
  const clock = { ms: 10 * MINUTE };
  const tracker = createFakeTracker([fakeTicket("NBF-1", { description: START })]);
  const reads = { fail: false, during: () => {} };
  const source: TicketSource = { ...tracker, texts: async (keys) => {
    reads.during();
    return reads.fail ? Promise.reject(new Error("Linear timed out")) : tracker.texts!(keys);
  } };
  const fixture = poolFixture({ keys: ["NBF-1"], tickets: { reviewer: "atomic", drafts: false }, now: () => clock.ms, source, descriptions: { "NBF-1": START } });
  const host = createFakeCodeHost("worker-bot");
  const { url } = host.seedPull(REPO, 1, { head: "h1", body: "Closes NBF-1\n", settled: true, trust: "inside" });
  const reviewer = createFakeReviewer();
  await reviewer.load();
  const entry = () => fixture.store.get().entries[0];
  const set = (more: object) => fixture.store.set({ ...fixture.store.get(), entries: [{ ...entry(), ...more }] });
  set({ phase: "running", opened: [{ repo: "nbl-ui-netbox", url }] });
  const pool = fixture.restart({ codeHost: host, reviewer });
  const add = async (text: string, who: string) => {
    const [status] = await decisionRoute({ source, now: () => clock.ms, landed: (written) => fixture.store.set(decisionLanded(fixture.store.get(), written, clock.ms)) }, "NBF-1", { text, who });
    assert.equal(status, 200);
  };
  const finish = () => set({ phase: "finished", finishedAt: clock.ms, outcome: { kind: "ready-pr", prs: [{ repo: "nbl-ui-netbox", url }] } as Outcome });
  const block = async (head: string) => {
    reviewer.wrote({ pr: url, head }, null);
    clock.ms += 10 * MINUTE;
    host.pullAt(url)!.reviews = [{ author: REVIEWER_LOGIN, state: "CHANGES_REQUESTED", commit: head, at: clock.ms }];
    await pool.reviewNewHeads();
  };
  return { clock, tracker, reads, fixture, host, reviewer, pool, url, entry, add, finish, block };
}

/** A decision of `line` written into NBF-1 by hand in `tracker`, which no board route told the run of. */
const editByHand = async (tracker: ReturnType<typeof createFakeTracker>, line: string) =>
  tracker.updateTicketText!("NBF-1", { description: `${(await tracker.read("NBF-1"))!.description}\n## Decisions (Hand, 2026-12-22)\n\n* **Decision:** ${line}\n` });

/** Fails unless `decisions` holds a decision for each of `names`. */
const holdsAll = (decisions: string | undefined, names: readonly string[]) => names.forEach((name) => assert.ok(decisions?.includes(`* **Decision:** ${name}`), `${name} is in ${decisions}`));

test("HEY-207: the next first review and the next re-review are each briefed with every Decisions section, those added while the run ran and one only the tracker holds", async () => {
  const run = await holding();
  await run.add("Region one.", "Ann");
  await run.add("Region two.", "Bea");
  await run.add("Region three.", "Cyn");
  await run.pool.reviewNewHeads();
  holdsAll(run.reviewer.briefs[0]?.decisions, ["Region one.", "Region two.", "Region three."]);
  run.finish();
  await run.block("h1");
  await editByHand(run.tracker, "Region four.");
  run.host.pullAt(run.url)!.head = "h2";
  await run.pool.reviewNewHeads();
  holdsAll(run.reviewer.briefs[1]?.decisions, ["Region one.", "Region two.", "Region three.", "Region four."]);
  await run.block("h2");
  await run.add("Region five.", "Dee");
  await run.pool.reviewNewHeads();
  assert.equal(run.reviewer.started.length, 3, "the decision re-reviews the blocked head");
  holdsAll(run.reviewer.briefs[2]?.decisions, ["Region one.", "Region two.", "Region three.", "Region four.", "Region five."]);
  assert.deepEqual(run.reviewer.briefs[2]?.rereview?.decisions?.map(({ text }) => text).filter((text) => text.startsWith("* ")), ["* **Decision:** Region five."]);
});

test("HEY-207: a first review reads the tracker, so it holds a decision the run's copy does not", async () => {
  const run = await holding();
  await editByHand(run.tracker, "Only the tracker has it.");
  assert.ok(!run.entry().ticket.description.includes("Only the tracker"));
  await run.pool.reviewNewHeads();
  holdsAll(run.reviewer.briefs[0]?.decisions, ["Only the tracker has it."]);
});

test("HEY-207: a tracker that cannot be read still starts the reviewer on the run's copy, and the board says so", async () => {
  const run = await holding();
  await run.add("Held.", "Ann");
  run.reads.fail = true;
  const lines = await boardLogOf(async () => { await run.pool.reviewNewHeads(); });
  holdsAll(run.reviewer.briefs[0]?.decisions, ["Held."]);
  assert.ok(lines.some((line) => line.includes("NBF-1: its ticket's text could not be refreshed (Linear timed out)")), lines.join(""));
});

test("HEY-207: a run's copy of its ticket moves with what it is briefed with when its round starts, and with a change told to a live worker", async () => {
  const tracker = createFakeTracker([fakeTicket("NBF-1", { description: START })]);
  const made = poolFixture({ keys: ["NBF-1"], max: 1, source: tracker, descriptions: { "NBF-1": "Queued text." } });
  await made.pool.tick();
  assert.equal(made.entry("NBF-1").ticket.description, START, "moved as the round started");
  const changed = `${START}\nAnd it is quick.\n`;
  await tracker.updateTicketText!("NBF-1", { description: changed });
  made.status.set(herdrName("NBF-1"), "working");
  await made.pool.refreshTracker();
  assert.equal(made.entry("NBF-1").ticketChanges?.length, 1, "the worker was told");
  assert.equal(made.entry("NBF-1").ticket.description, changed);
  assert.equal(made.entry("NBF-1").ticket.updatedAt, (await tracker.read("NBF-1"))!.updatedAt);
});

test("HEY-207: a tracker answer older than the text the run holds does not take its copy back", async () => {
  const run = await holding();
  await run.add("Newer.", "Ann");
  const moved = ticketTextRead(run.fixture.store.get(), "NBF-1", { description: run.entry().ticket.description, updatedAt: null });
  run.fixture.store.set({ ...moved, entries: [{ ...run.entry(), ticket: { ...run.entry().ticket, updatedAt: "2026-12-22T12:00:00.000Z" } }] });
  const lagging = ticketTextRead(run.fixture.store.get(), "NBF-1", { description: START, updatedAt: "2026-12-22T11:00:00.000Z" });
  assert.ok(lagging.entries[0].ticket.description.includes("Newer."));
});

test("HEY-207: add_decision on a finished run with an open pull request still starts the worker's round", async () => {
  const run = await holding();
  run.finish();
  run.fixture.store.set({ ...run.fixture.store.get(), entries: [{ ...run.entry(), briefedAgainst: { updatedAt: null, hash: "", description: START, readAt: 0 } }] });
  await run.add("Do it the other way.", "Ann");
  assert.ok(run.entry().ticket.description.includes("Do it the other way."));
  assert.ok(!run.entry().briefedAgainst!.description.includes("Do it the other way."), "what the worker was given does not move");
  assert.equal(run.entry().phase, "queued", "a round is queued to answer it in the write that moves the copy, so no sweep re-reviews the head before it");
  assert.ok(run.entry().review !== undefined);
});

test("HEY-207: a review posted while a fresh reviewer's brief reads the tracker is seen, so no fresh reviewer is started over it", async () => {
  const run = await holding();
  Object.assign(run.reviewer, { settled: async () => "ended", verdictFileOf: () => null });
  run.finish();
  await run.pool.reviewNewHeads();
  run.reads.during = () => {
    if (run.reviewer.reprompted.length > 0) run.host.pullAt(run.url)!.reviews = [{ author: REVIEWER_LOGIN, state: "APPROVED", commit: "h1", at: run.clock.ms }];
  };
  for (let sweep = 0; sweep < 3; sweep += 1) {
    run.clock.ms += MINUTE;
    await run.pool.reviewNewHeads();
  }
  assert.equal(run.reviewer.reprompted.length, 1, "the reviewer that ended with no file was prompted");
  assert.equal(run.reviewer.started.length, 1, "and none was started once its review was there");
});
