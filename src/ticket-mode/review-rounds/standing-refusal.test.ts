/**
 * HEY-706: a reviewer that cannot start is said on the card from 10 minutes, and asks a person when no try helps. On 1 January 2027 a renamed repository's pull requests read "review: none yet" for nearly two hours.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeReviewer } from "../../plugins/fakes/reviewer.ts";
import { mergeWaitLine } from "../board-view/pull-requests/pull-readiness.ts";
import { runStatus } from "../board-view/pull-status-and-notes/status-and-holds.ts";
import { reasonOf } from "../board-view/run-reason.ts";
import type { ViewEntry } from "../board-view/view-types-and-filters.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import type { Outcome } from "../queue/queue-entries-and-outcomes.ts";
import { queueEntryView, queueView } from "../queue-view/queue-view.ts";
import type { ViewBoard } from "../queue-view/queue-view.types.ts";
import { loadReviewerGate } from "../reviewer-port/reviewer-port.ts";
import type { RefusedRunOptions } from "./standing-refusal.types.ts";

const REPO = "a11ign/nbl-ui-netbox";
const MINUTE = 60_000;
const SINCE = Date.parse("2027-01-01T22:05:00Z");
const HEAD = "5".repeat(40);
const REFUSED = "a reviewer for it is still starting";


/** A finished run holding pull request 557, whose reviewer refuses to start with `words` (`seatless`: it has no seat for the pull request), on a clock the test moves. */
async function refusedRun({ words = REFUSED, seatless = false }: RefusedRunOptions = {}) {
  await loadReviewerGate();
  const clock = { minutes: 0 };
  const now = () => SINCE + clock.minutes * MINUTE;
  const fixture = poolFixture({ keys: ["NBF-1"], now, tickets: { reviewer: "atomic", drafts: false } });
  const host = createFakeCodeHost("worker-bot");
  const { url } = host.seedPull(REPO, 557, { head: HEAD, body: "Closes NBF-1\n", settled: true, trust: "inside" });
  const reviewer = createFakeReviewer();
  await reviewer.load();
  if (seatless) Object.assign(reviewer, { seatLabelOf: () => null });
  const queue = fixture.store.get();
  const outcome = { kind: "ready-pr", prs: [{ repo: "nbl-ui-netbox", url }] } as Outcome;
  fixture.store.set({ ...queue, entries: [{ ...queue.entries[0], phase: "finished", finishedAt: 15, outcome, pullHeads: { [url]: { head: HEAD, red: [], pending: [] } } as never }] });
  const pool = fixture.restart({ codeHost: host, reviewer });
  reviewer.refuseWith(`no reviewer for ${url}: ${words}`);
  const board = { store: fixture.store, pool, settings: fixture.settings, update: () => null, now } as unknown as ViewBoard;
  const card = () => {
    const sent = present(queueView(board).entries[0], "the run's list entry");
    return mergeWaitLine({ ...sent, pullHeads: { [url]: { head: HEAD, review: null, red: [], pending: [] } } } as unknown as ViewEntry);
  };
  const view = () => fixture.entry("NBF-1") as unknown as ViewEntry;
  const sweepAt = async (minutes: number) => { clock.minutes = minutes; await pool.reviewNewHeads(); };
  const passAt = async (minutes: number) => { clock.minutes = minutes; await pool.startGreenReviewers(); };
  return { fixture, host, reviewer, pool, board, url, card, view, sweepAt, passAt, clock };
}

test("HEY-706: at 9 minutes the card is as before, and from 10 it says since when and why, still awaiting review", async () => {
  const run = await refusedRun();
  await run.sweepAt(0);
  await run.sweepAt(9);
  assert.equal(run.card(), "review: none yet at 55555555");
  assert.equal(run.pool.pullReviews()[run.url], `not reviewed: no reviewer for ${run.url}: ${REFUSED}`);
  run.clock.minutes = 10;
  assert.equal(run.pool.pullReviews()[run.url], `no reviewer since 22:05Z: ${REFUSED}`, "said as the board is served, with no sweep in between");
  assert.equal(run.card(), `review: none yet at 55555555, no reviewer since 22:05Z: ${REFUSED}`);
  assert.deepEqual(queueEntryView(run.board, "NBF-1")?.entry.noReviewer, { [run.url]: `no reviewer since 22:05Z: ${REFUSED}` }, "the run's own page is sent it too");
  assert.equal(runStatus(run.view()), "awaiting-review");
});

test("HEY-706: a refusal's semicolons do not read as the card's next clause", async () => {
  const run = await refusedRun({ words: "pool-b holds it; its lease ends soon" });
  await run.sweepAt(0);
  run.clock.minutes = 10;
  assert.equal(run.card(), "review: none yet at 55555555, no reviewer since 22:05Z: pool-b holds it, its lease ends soon");
});

test("HEY-706: a pull request with no seat asks a person at 10 minutes, on the pass of green heads", async () => {
  const run = await refusedRun({ words: "a11ign/foresay is not a repository the project declares", seatless: true });
  await run.sweepAt(0);
  await run.passAt(9);
  assert.equal(runStatus(run.view()), "awaiting-review");
  await run.passAt(10);
  assert.equal(runStatus(run.view()), "needs-you");
  assert.match(reasonOf(run.view()).line ?? "", /a11ign\/nbl-ui-netbox #557: a11ign\/foresay is not a repository the project declares/);
});

test("HEY-706: a Codex config that cannot be used asks at 10 minutes", async () => {
  const run = await refusedRun({ words: "/home/u/.codex/config.toml does not parse as TOML (x), so Codex could not start on it either" });
  await run.sweepAt(0);
  await run.passAt(10);
  assert.equal(runStatus(run.view()), "needs-you");
});

test("HEY-706: a refusal that may pass stays awaiting review until 60 minutes, then asks", async () => {
  const run = await refusedRun();
  await run.sweepAt(0);
  await run.passAt(59);
  assert.equal(runStatus(run.view()), "awaiting-review");
  await run.passAt(60);
  assert.equal(runStatus(run.view()), "needs-you");
});

test("HEY-706: a spent usage limit says when reviews start again and asks nobody", async () => {
  const run = await refusedRun({ words: "Codex's weekly limit is spent until 2027-01-03 22:02Z, and no fallbackEngine is set, so a review starts after that", seatless: true });
  await run.sweepAt(0);
  await run.passAt(600);
  assert.equal(runStatus(run.view()), "awaiting-review");
  assert.match(run.card() ?? "", /spent until 2027-01-03 22:02Z/);
});

test("HEY-706: a start that goes ahead clears the card and Needs you", async () => {
  const run = await refusedRun();
  await run.sweepAt(0);
  await run.passAt(60);
  run.reviewer.refuseWith(null);
  await run.sweepAt(61);
  assert.equal(runStatus(run.view()), "awaiting-review");
  assert.equal(run.card(), "review: none yet at 55555555");
});

test("HEY-706: a look that tries no start, as while checks run again at the same head, keeps the clock", async () => {
  const run = await refusedRun();
  await run.sweepAt(0);
  run.host.seedPull(REPO, 557, { head: HEAD, body: "Closes NBF-1\n", settled: false, trust: "inside" });
  await run.sweepAt(5);
  run.clock.minutes = 10;
  assert.match(run.pool.pullReviews()[run.url], /^no reviewer since 22:05Z/);
});

test("HEY-706: a refusal worded anew at each try asks a person once", async () => {
  const run = await refusedRun({ words: "checkout failed in /tmp/a", seatless: true });
  await run.sweepAt(0);
  await run.sweepAt(10);
  run.reviewer.refuseWith(`no reviewer for ${run.url}: checkout failed in /tmp/b`);
  await run.sweepAt(13);
  assert.equal(run.fixture.entry("NBF-1").reviewerRefused, "a11ign/nbl-ui-netbox #557: checkout failed in /tmp/a");
  assert.match(run.pool.pullReviews()[run.url], /checkout failed in \/tmp\/b$/, "the line says the latest words");
});

test("HEY-706: a new head starts the clock again", async () => {
  const run = await refusedRun();
  await run.sweepAt(0);
  run.host.seedPull(REPO, 557, { head: "6".repeat(40), body: "Closes NBF-1\n", settled: true, trust: "inside" });
  await run.sweepAt(9);
  run.clock.minutes = 15;
  assert.doesNotMatch(run.pool.pullReviews()[run.url], /no reviewer since/);
  run.clock.minutes = 19;
  assert.match(run.pool.pullReviews()[run.url], /^no reviewer since 22:14Z/);
});

test("HEY-706: a new head with no start tried yet drops the old head's refusal from the card", async () => {
  const run = await refusedRun();
  await run.sweepAt(0);
  run.host.seedPull(REPO, 557, { head: "6".repeat(40), body: "Closes NBF-1\n", settled: false, trust: "inside" });
  await run.sweepAt(5);
  run.clock.minutes = 15;
  assert.doesNotMatch(run.pool.pullReviews()[run.url], /no reviewer since/);
});

test("HEY-706: a pull request no longer listed takes its refusal with it", async () => {
  const run = await refusedRun();
  await run.sweepAt(0);
  await run.passAt(60);
  assert.equal(runStatus(run.view()), "needs-you");
  for (const other of ["a11ign/a11ign", "a11ign/agent-org", "a11ign/lab"]) run.host.seedPull(other, 1, { head: "h", state: "closed" });
  run.host.seedPull(REPO, 557, { head: HEAD, state: "merged" });
  await run.sweepAt(61);
  assert.equal(run.fixture.entry("NBF-1").reviewerRefused, undefined);
});
