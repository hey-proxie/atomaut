// no-token: gh -- the code host, the reviewer, herdr and the clock are all injected fakes; nothing is spawned
// module: a re-review that the verdict door refuses is never lost (A11-290) -- its verdict and reasons are in the run's log and on the pull request
import { test } from "node:test";
import assert from "node:assert/strict";
import { verdictAtHead, verdictBearers } from "../review/review-verdict.ts";
import { logOf } from "./queue/run-log.ts";
import { clock, HEAD, MINUTE, PLANNER, refusedFile, settled, standoffRun } from "./pool-standoff-fixture.ts";
import { heldBy, rereviewRecorded } from "./pool-standoff.ts";
import type { PoolContext } from "./pool-context.ts";
import type { Entry, Queue } from "./queue/queue-entries-and-outcomes.ts";

const REASONS = "The 200 KB limit is still exceeded: `dist/app.js` is 340 KB.";

test("A11-290: a re-review the door refused is logged as 'rereview: still not convinced' with the reasons, and commented on the pull request", async () => {
  const { fixture, host, reviewer, url, startRereview, refuseRereview } = await standoffRun();
  await startRereview("The 200 KB limit cannot be met: the plan's own entry point is 300 KB.");
  assert.equal(reviewer.started.length, 2, "the reply started the re-review of the same head");
  await refuseRereview();
  const rereviews = logOf(fixture.store.get(), "NBF-1").filter((event) => event.kind === "rereview");
  assert.equal(rereviews.length, 1);
  const [event] = rereviews;
  assert.ok(event.kind === "rereview" && event.verdict === "not-convinced" && event.url === url && event.head === HEAD && event.reasons.includes(REASONS), "the verdict and the reasons are on the run");
  assert.equal(host.comments.posted.length, 1, "and on the pull request");
  assert.equal(host.comments.posted[0].url, url);
  assert.match(host.comments.posted[0].comment, /^rereview: still not convinced at `h1`\n/);
  assert.ok(host.comments.posted[0].comment.includes(REASONS), "the comment carries the reasons as the re-reviewer wrote them");
});

test("A11-290: the result is recorded once, however many sweeps follow, and the board's own comment starts no re-review and is no verdict", async () => {
  const { host, reviewer, pool, pull, url, startRereview, refuseRereview } = await standoffRun();
  await startRereview("Not a defect in this diff.");
  await refuseRereview();
  for (let sweep = 0; sweep < 3; sweep += 1) {
    clock.ms += 10 * MINUTE;
    await pool.reviewNewHeads();
  }
  assert.equal(host.comments.posted.length, 1, "one comment for one re-review");
  // The host now shows the comment as a reply of the board's own account, which starts a re-review for any other text.
  pull.replies = [...pull.replies, { author: "worker-bot", at: clock.ms, url: `${url}#c`, text: host.comments.posted[0].comment }];
  await pool.reviewNewHeads();
  assert.equal(reviewer.started.length, 2, "the record answers nothing");
  const bearers = verdictBearers({ comments: [{ body: host.comments.posted[0].comment, createdAt: "2026-10-26T10:00:00Z", author: { login: "worker-bot" } }], reviews: [] });
  assert.equal(verdictAtHead({ comments: bearers, head: HEAD }).verdict, null, "and the gate reads it as no verdict");
});

test("A11-290: a re-review whose reviewer is still working, wrote nothing since it began, or wrote no file records nothing", async () => {
  const { fixture, host, reviewer, pool, ref, startRereview, refuseRereview } = await standoffRun();
  await startRereview("Not a defect in this diff.");
  await pool.reviewNewHeads();
  assert.equal(logOf(fixture.store.get(), "NBF-1").filter((event) => event.kind === "rereview").length, 0, "the reviewer is still working");
  await refuseRereview(null);
  assert.equal(logOf(fixture.store.get(), "NBF-1").filter((event) => event.kind === "rereview").length, 0, "it ended with no file: nothing to record, and the reprompt path is the first review's");
  assert.equal(host.comments.posted.length, 0);
  assert.equal(reviewer.started.length, 2);
  assert.equal(ref.head, HEAD);
});

test("A11-290: an approval the door refused is recorded too, with no stand-off, so a lost approval is visible", async () => {
  const { fixture, host, startRereview, refuseRereview, entry } = await standoffRun();
  await startRereview("Fixed: the limit is now 400 KB, by the planner's amendment.");
  await refuseRereview(refusedFile("convinced", "The amended limit is met."));
  const [event] = logOf(fixture.store.get(), "NBF-1").filter((each) => each.kind === "rereview");
  assert.ok(event.kind === "rereview" && event.verdict === "convinced");
  assert.match(host.comments.posted[0].comment, /^rereview: convinced, but the verdict door refused it at `h1`/);
  assert.equal(entry().standoff, undefined, "an approval is no stand-off");
});

test("A11-290: the stand-off opens on the run with the review it answered, the reply and the re-review; a host that cannot comment still gets the log", async () => {
  const { fixture, host, startRereview, refuseRereview, entry } = await standoffRun();
  delete (host as { commentOnPull?: unknown }).commentOnPull;
  await startRereview("Disputes a decision: the plan says 200 KB.");
  await refuseRereview();
  assert.deepEqual({ ...entry().standoff }, {
    url: entry().standoff!.url, head: HEAD, review: "The bundle is over the plan's 200 KB limit.", reasons: refusedFile("not convinced"), reply: "Disputes a decision: the plan says 200 KB.", decisions: null, stage: "open",
  });
  assert.equal(logOf(fixture.store.get(), "NBF-1").filter((event) => event.kind === "rereview").length, 1);
});

test("A11-290: a verdict file written before the re-review began is the first review's, not the re-review's result", async () => {
  const { fixture, host, pool, startRereview, refuseRereview } = await standoffRun();
  clock.ms = Date.now() + 60 * MINUTE;
  await startRereview("Not a defect in this diff.");
  await refuseRereview();
  await pool.reviewNewHeads();
  assert.equal(logOf(fixture.store.get(), "NBF-1").filter((event) => event.kind === "rereview").length, 0, "the file is older than the look the re-review started with");
  assert.equal(host.comments.posted.length, 0);
});

test("A11-290: a verdict file the reviewer left itself, that the door never refused, is no refused re-review", async () => {
  const { fixture, host, startRereview, refuseRereview } = await standoffRun();
  await startRereview("Not a defect in this diff.");
  await refuseRereview(refusedFile("not convinced"), "verdict.md");
  assert.equal(logOf(fixture.store.get(), "NBF-1").filter((event) => event.kind === "rereview").length, 0, "only the copy the door keeps of what it refused is read");
  assert.equal(host.comments.posted.length, 0);
});

test("A11-290: a pull request no run holds is recorded once on the pull request, however often the board restarts", async () => {
  const { fixture, host, reviewer, startRereview, refuseRereview } = await standoffRun({ held: false });
  await startRereview("Not a defect in this diff.");
  await refuseRereview();
  assert.equal(host.comments.posted.length, 1);
  await fixture.restart({ codeHost: host, reviewer }).reviewNewHeads();
  await fixture.restart({ codeHost: host, reviewer }).reviewNewHeads();
  assert.equal(host.comments.posted.length, 1, "the comment already on the pull request says it was recorded");
});

test("A11-290: the scan of the reviewer's checkout is made once for a re-review that is recorded, not on every sweep", async () => {
  const { reviewer, pool, startRereview, refuseRereview } = await standoffRun();
  await startRereview("Not a defect in this diff.");
  await refuseRereview();
  let looked = 0;
  const spied = reviewer as { verdictFileOf: (ref: { pr: string; head: string }) => string | null };
  const original = spied.verdictFileOf.bind(reviewer);
  spied.verdictFileOf = (ref) => { looked += 1; return original(ref); };
  for (let sweep = 0; sweep < 3; sweep += 1) await pool.reviewNewHeads();
  assert.equal(looked, 0);
});

test("A11-290: replies that cannot be read are not 'no reply': nothing is recorded or routed until they can, and then a disputed decision goes to the planner", async () => {
  const { fixture, host, pool, entry, startRereview, refuseRereview } = await standoffRun({ tickets: PLANNER });
  await startRereview("Plan cannot be met: the plan's 200 KB limit is below the entry point's 300 KB.");
  const reads = host as { readReplies: typeof host.readReplies };
  const readable = reads.readReplies.bind(host);
  reads.readReplies = async () => null;
  await refuseRereview();
  await pool.reviewNewHeads();
  assert.equal(logOf(fixture.store.get(), "NBF-1").filter((event) => event.kind === "rereview").length, 0, "the worker's reply is unknown, so the result is held");
  assert.equal(entry().standoff, undefined);
  assert.equal(host.comments.posted.length, 0);
  reads.readReplies = readable;
  await pool.reviewNewHeads();
  assert.equal(logOf(fixture.store.get(), "NBF-1").filter((event) => event.kind === "rereview").length, 1, "the next sweep records it");
  assert.match(entry().standoff?.reply ?? "", /Plan cannot be met/);
  clock.ms += MINUTE;
  await pool.watchFeedback();
  assert.equal(entry().standoff?.stage, "planner", "and the dispute reaches the planner, not the worker");
  await settled();
});

/** A pool over a queue whose finished run HEY-152 recorded its pull request, and a re-review of it, under a repository's old name; `moves` is what the board has learned of the repository. */
const OLD_NAME = "https://github.com/a11ign/agent-org/pull/7";
const NEW_NAME = "https://github.com/hey-proxie/atomaut/pull/7";
function transferredPool(moves?: Readonly<Record<string, string>>): PoolContext {
  const entry = { ticket: { key: "HEY-152" }, phase: "finished", outcome: { kind: "ready-pr", prs: [{ repo: "a11ign/agent-org", url: OLD_NAME }] } } as unknown as Entry;
  const rereview = { kind: "rereview", url: OLD_NAME, head: HEAD, at: 5 * MINUTE };
  const queue = { entries: [entry], max: 1, paused: false, runLog: { "HEY-152": [rereview] }, ...(moves === undefined ? {} : { repoMoves: moves }) } as unknown as Queue;
  return { store: { get: () => queue }, refusedHeads: new Set<string>() } as unknown as PoolContext;
}

test("HEY-152: heldBy finds the run that recorded a pull request under the repository's old name from the address the code host lists now, and finds none without the move", () => {
  const moved = transferredPool({ "a11ign/agent-org": "hey-proxie/atomaut" });
  assert.equal(heldBy(moved, NEW_NAME)?.ticket.key, "HEY-152");
  assert.equal(heldBy(moved, OLD_NAME)?.ticket.key, "HEY-152", "and still finds it under the name it was recorded with");
  assert.equal(heldBy(moved, "https://github.com/hey-proxie/atomaut/pull/8"), undefined, "another pull request of the repository is no run's");
  assert.equal(heldBy(transferredPool(), NEW_NAME), undefined, "the cause: with no move the same pull request is no run's");
});

test("HEY-152: a re-review recorded in the run's log under the old name is recorded for the new address too, with the move and not without it", () => {
  const re = { url: NEW_NAME, head: HEAD, since: 4 * MINUTE };
  assert.equal(rereviewRecorded(transferredPool({ "a11ign/agent-org": "hey-proxie/atomaut" }), re), true);
  assert.equal(rereviewRecorded(transferredPool(), re), false);
});

test("HEY-152: when two runs hold one pull request under both names, heldBy answers the one that holds it under the address asked for, as it did before the move", () => {
  const ctx = transferredPool({ "a11ign/agent-org": "hey-proxie/atomaut" });
  const queue = ctx.store.get();
  const newer = { ticket: { key: "HEY-200" }, phase: "finished", outcome: { kind: "ready-pr", prs: [{ repo: "hey-proxie/atomaut", url: NEW_NAME }] } } as unknown as Entry;
  const both = { get: () => ({ ...queue, entries: [...queue.entries, newer] }) } as unknown as PoolContext["store"];
  const pool = { ...ctx, store: both } as PoolContext;
  assert.equal(heldBy(pool, NEW_NAME)?.ticket.key, "HEY-200");
  assert.equal(heldBy(pool, OLD_NAME)?.ticket.key, "HEY-152");
});
