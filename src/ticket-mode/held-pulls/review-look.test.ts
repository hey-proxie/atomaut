import assert from "node:assert/strict";
import { test } from "node:test";

import type { PoolContext } from "../pool/pool-context.types.ts";
import { block } from "../pool/standoff/pool-feedback-round-fixture.ts";
import { clock, settled, standoffRun } from "../pool/standoff/pool-standoff-fixture.ts";
import { REVIEWER_LOGIN } from "../reviewer-port/reviewer-port.ts";
import { sayingOnStderr } from "../server/board-fixture.ts";
import { lookForReviews, MAX_REFRESHES, requestedAt } from "./review-look.ts";

const APPROVED = { state: "APPROVED", body: "Fine." };

/** A finished run that waits on NBF-9, whose requested changes a watch has recorded. */
async function waitingRun() {
  const run = await requestedRun({ waitingOnTicket: { key: "NBF-9", reason: "r", since: 1 } });
  run.fixture.store.set({ ...run.fixture.store.get(), entries: [{ ...run.entry(), pullHeads: { [run.url]: { head: "h2", approved: false, review: "changes-requested" } } }] });
  return run;
}

/** A finished run whose reviewer asks for changes on a new head, with no code host event to say so, and `over` on its entry. */
async function requestedRun(over: Readonly<Record<string, unknown>> = {}) {
  const run = await standoffRun({ first: APPROVED });
  clock.ms = 40 * 60_000;
  block(run, "h2");
  run.fixture.store.set({ ...run.fixture.store.get(), entries: [{ ...run.entry(), ...over }] });
  return run;
}

async function lookAfter(run: Awaited<ReturnType<typeof requestedRun>>, seconds: number): Promise<string> {
  const said: string[] = [];
  clock.ms = 40 * 60_000 + seconds * 1000;
  await sayingOnStderr(said, async () => {
    await run.pool.lookForReviews();
    await settled();
  });
  return said.join("");
}

test("HEY-679: requested changes queue a round at the next 30 s look, with no code host event, and the log says how long after the review", async () => {
  const run = await requestedRun();
  const said = await lookAfter(run, 30);
  assert.notEqual(run.entry().phase, "finished");
  assert.match(said, new RegExp(`NBF-1: queued a round for changes requested on ${run.url}, 30 s after the review\n`));
});

test("HEY-679: a pull request with no round says why a minute after its review, once, and no repository is watched for it", async () => {
  const run = await waitingRun();
  assert.equal(await lookAfter(run, 30), "", "nothing is said before a minute");
  assert.match(await lookAfter(run, 60), new RegExp(`NBF-1: no round is queued for ${run.url}, 60 s after the review: the run waits on NBF-9\n`));
  assert.equal(await lookAfter(run, 90), "", "and it is said once");
  assert.equal(run.entry().phase, "finished");
});

test("HEY-679: changes requested on a pull request recorded as approved are looked at too", async () => {
  const run = await requestedRun();
  run.fixture.store.set({ ...run.fixture.store.get(), entries: [{ ...run.entry(), pullHeads: { [run.url]: { head: "h2", approved: true, review: "approved" } } }] });
  await lookAfter(run, 30);
  assert.notEqual(run.entry().phase, "finished");
});

test("HEY-679: a review the run ended after was answered by it, so nothing is said of it", async () => {
  const run = await requestedRun({ finishedAt: 41 * 60_000 });
  assert.equal(await lookAfter(run, 120), "");
});

test("HEY-679: a pull request the host cannot read is passed over", async () => {
  const run = await requestedRun();
  run.host.readReviewState = async () => { throw new Error("HTTP 502"); };
  assert.equal(await lookAfter(run, 90), "");
  assert.equal(run.entry().phase, "finished");
});

test("HEY-679: a review the feedback watch queues no round for has its repository read at three looks and no more", async () => {
  const run = await requestedRun();
  let reads = 0;
  run.host.readPullFeedback = async () => {
    reads += 1;
    return null;
  };
  const counts: number[] = [];
  for (const seconds of [30, 60, 90, 120, 150]) {
    await lookAfter(run, seconds);
    counts.push(reads);
  }
  assert.equal(counts[2], counts[4], `read at looks: ${counts.join(",")}`);
  assert.ok(counts[0] > 0, "the first look reads it");
});

test("HEY-679: a look has the pull requests not read as changes requested read anew, at most so many, those waiting longest first", async () => {
  const prs = Array.from({ length: MAX_REFRESHES + 3 }, (_, index) => ({ repo: "lab", url: `https://github.com/a11ign/lab/pull/${100 + index}` }));
  const entry = { ticket: { key: "NBF-1" }, phase: "finished", outcome: { kind: "ready-pr", prs }, pullHeads: { [prs[0].url]: { review: "changes-requested" } } };
  const asked: string[] = [];
  const codeHost = { refreshPull: (url: string) => { asked.push(url); }, readReviewState: async () => null };
  const context = { store: { get: () => ({ entries: [entry] }) }, codeHost, now: () => 1 } as unknown as PoolContext;
  await lookForReviews(context, async () => {});
  const first = asked.length;
  await lookForReviews(context, async () => {});
  assert.equal(first, MAX_REFRESHES);
  assert.equal(new Set(asked).size, prs.length - 1, "the two left out are read at the next look, and the requested one never");
});

const review = (state: string, at: number, { author = REVIEWER_LOGIN, commit = "h" } = {}) => ({ author, state, commit, at });
const stateOf = (...reviews: ReturnType<typeof review>[]) => ({ head: "h", reviews }) as unknown as Parameters<typeof requestedAt>[0];

const asked = (...reviews: ReturnType<typeof review>[]) => requestedAt(stateOf(...reviews));

test("HEY-679: changes are requested while an author's newest review at the head, comments aside, asks for them", () => {
  const blocked = review("CHANGES_REQUESTED", 5);
  const approvedLater = review("APPROVED", 9);
  assert.equal(asked(blocked), 5);
  assert.equal(asked(review("COMMENTED", 9), blocked), 5);
  assert.equal(asked(approvedLater, blocked), null);
  const another = review("CHANGES_REQUESTED", 5, { author: "a-person" });
  assert.equal(asked(approvedLater, another), 5);
  const older = review("CHANGES_REQUESTED", 5, { commit: "older" });
  assert.equal(asked(older), null);
});
