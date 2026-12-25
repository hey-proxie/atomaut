// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the code host, the reviewer, the tracker, herdr and the clock are all injected fakes; nothing is spawned
/** module: HEY-325 -- a queued review round is marked while its pull requests are approved, so the start order can put it ahead of new tickets */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { PullRead, ReviewWord } from "../board-view/pull-review-state.types.ts";
import { APP_LOGIN, clock, HEAD, MINUTE, settled, standoffRun, trackerWith } from "../pool/standoff/pool-standoff-fixture.ts";
import { emptyQueue } from "../queue-store/queue.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { logEvent } from "../queue/run-log.ts";
import { markApprovedRounds } from "./approved-rounds.ts";
import type { TestPool } from "./approved-rounds.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";

const [ONE, TWO] = ["https://github.com/a/b/pull/1", "https://github.com/a/b/pull/2"];

/** The mark of the round after one pass over a pool that read `verdicts`, starting from `over`. */
function markAfter(verdicts: Readonly<Record<string, ReviewWord | null>>, over: Partial<Entry> = {}): true | undefined {
  const { ctx, round } = poolWith(verdicts, over);
  markApprovedRounds(ctx);
  return round().approvedPulls;
}

/** A pool holding one queued round for two pull requests, which `over` replaces the fields of, and whose last look read `verdicts`, by address. */
function poolWith(verdicts: Readonly<Record<string, ReviewWord | null>>, over: Partial<Entry> = {}): TestPool {
  const entry = { ticket: { key: "NBF-1" }, phase: "queued", review: [{ repo: "b", url: ONE }, { repo: "b", url: TWO }], ...over } as unknown as Entry;
  let queue: Queue = { ...emptyQueue(1), entries: [entry] };
  const pullReads = new Map(Object.entries(verdicts).map(([url, verdict]) => [url, { verdict } as PullRead]));
  const context = { store: { get: () => queue, set: (next: Queue) => { queue = next; } }, pullReads } as unknown as PoolContext;
  return { ctx: context, round: () => queue.entries[0] };
}

test("HEY-325: a round is marked once every open pull request of it is read approved", () => {
  assert.equal(markAfter({ [ONE]: "approved", [TWO]: "approved" }), true);
  assert.equal(markAfter({ [ONE]: "approved" }), undefined, "one of them is not read yet");
  assert.equal(markAfter({ [ONE]: "approved", [TWO]: "changes requested" }), undefined);
  assert.equal(markAfter({ [ONE]: "approved" }, { pullStates: { [TWO]: "merged" } }), true, "a merged one is no longer open");
});

test("HEY-325: the mark is kept while a pull request is unread, and removed once a read says it is not approved", () => {
  const marked: Partial<Entry> = { approvedPulls: true };
  assert.equal(markAfter({}, marked), true);
  assert.equal(markAfter({ [ONE]: "approved" }, marked), true);
  assert.equal(markAfter({ [ONE]: null }, marked), undefined, "a new head has no review yet");
  assert.equal(markAfter({ [TWO]: "changes requested" }, marked), undefined);
});

test("HEY-325: a talk session and a run that is not a round are not marked", () => {
  assert.equal(markAfter({ [ONE]: "approved", [TWO]: "approved" }, { talk: true }), undefined);
  assert.equal(markAfter({ [ONE]: "approved", [TWO]: "approved" }, { phase: "running" }), undefined);
});

test("HEY-325: the pass that fills slots marks a round queued since the last watch", async () => {
  const tracker = trackerWith("## Why\n\nScore it.");
  const body = `**Review of #1 at \`${HEAD}\`, by reviewer-1: convinced (CI run 41)**\n\nReasons.\n`;
  const run = await standoffRun({ first: { state: "APPROVED", body }, login: APP_LOGIN, tracker });
  const queue = logEvent(run.fixture.store.get(), "NBF-1", { at: clock.ms, body: { kind: "finished", outcome: "reviewed" } });
  run.fixture.store.set({ ...queue, max: 0, entries: [{ ...queue.entries[0], phase: "queued", review: [{ repo: "nbl-ui-netbox", url: run.url }] }] });
  clock.ms += MINUTE;
  await run.pool.reviewNewHeads();
  await run.pool.tick();
  await settled();
  assert.equal(run.entry().approvedPulls, true);
});
