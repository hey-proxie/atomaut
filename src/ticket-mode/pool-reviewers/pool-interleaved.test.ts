/** module: HEY-535 -- what was read before the verdict search's await is not written over what arrived during it */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { SESSION_AUTHOR } from "../decisions/answered-question.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { reviewerPostsAs } from "../pool/standoff/pool-standoff-fixture.ts";
import { flagRecorded } from "../pool-watch/feedback-watch/feedback-flags.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { REVIEWER_LOGIN } from "../reviewer-port/reviewer-port.ts";
import { judgedReads, judgeQuestion } from "./pool-answered-question.ts";
import type { During } from "./pool-interleaved.types.ts";
import { attemptFirstPost } from "./unposted-verdicts.ts";

const URL = "https://github.com/a11ign/a11ign/pull/7";
const HEAD = "h1";
const KEY = `${URL}@${HEAD}`;
const QUESTION = { at: 5, text: ["> no new capture is needed", "Reading 1 (hold the plan): score the records.", "Reading 2 (accept the departure): record the capture.", "I recommend Reading 2."].join("\n\n") };
const ENTRY = { ticket: { key: "A-1", description: "" }, phase: "finished", outcome: { kind: "ready-pr", prs: [{ repo: "a11ign", url: URL }] } } as unknown as Entry;
const READ = { head: HEAD, reviewing: false, question: QUESTION, decision: QUESTION.text };
const LOOK = { at: 10, rereview: { replies: [{ author: SESSION_AUTHOR, url: URL, text: "yes" }] } };

/** A pool with one question on one pull request, whose verdict search runs `during` while it is awaited. */
function asked(during: During) {
  let queue = { entries: [ENTRY] };
  const reads: string[] = [];
  const context = {
    store: { get: () => queue, set: (next: typeof queue) => { queue = next; } },
    pullReads: new Map([[URL, READ]]),
    reviewerMemory: { looks: new Map([[KEY, LOOK]]), heads: new Map(), unclaimed: new Map() },
    reviewerRereviewed: new Set(), reviewerStarted: new Set(), reviewerReposts: new Map(), refusedHeads: new Set(),
    reviewer: { verdictFileOf: async () => { during(context); return null; } },
    codeHost: { readReviewState: async () => { reads.push(URL); return null; } },
    settings: { stateDir: "/nonexistent", autoAnswer: { reviews: true } },
    now: () => 20,
  } as unknown as PoolContext;
  return { context, reads };
}

test("a read replaced while the checkout was searched is not judged by the standing of the question before it", async () => {
  const next = { head: "h2", reviewing: true, question: { at: 15, text: "new" }, decision: "new" } as never;
  const { context } = asked((pool) => pool.pullReads.set(URL, next));
  context.pullReads.set("https://github.com/a11ign/a11ign/pull/8", READ as never);
  const judged = await judgedReads(context, ENTRY);
  assert.deepEqual(judged.get(URL), next);
  assert.equal(judged.size, 2, "the reads of other pull requests are kept");
});

test("a look of a start made while the checkout was searched is not given the old look's answer time", async () => {
  const { context } = asked((pool) => pool.reviewerMemory.looks.set(KEY, { at: 100 } as never));
  await judgeQuestion(context, { url: URL, head: HEAD, question: QUESTION, isLive: false });
  assert.deepEqual(context.reviewerMemory.looks.get(KEY), { at: 100 });
});

test("a run that was given a stand-off while the checkout was searched has no model asked for it", async () => {
  const { context, reads } = asked((pool) => pool.store.set({ entries: [{ ...ENTRY, standoff: { url: URL, head: HEAD, stage: "open" } } as unknown as Entry] } as never));
  context.pullReads.set(URL, { ...READ, reviewing: false } as never);
  context.reviewerMemory.looks.set(KEY, { at: 10 } as never);
  await flagRecorded(context, ["A-1"], new Map());
  assert.deepEqual(reads, []);
});

const BLOCKED = [{ author: REVIEWER_LOGIN, state: "CHANGES_REQUESTED", commit: HEAD, at: 1, body: "no" }];

for (const [which, reviews] of [["first review", []], ["re-review", BLOCKED]] as const) {
  test(`an attempt recorded while the checkout was searched is not made again, for a ${which}`, async () => {
    await reviewerPostsAs(REVIEWER_LOGIN);
    const prompted: string[] = [];
    const { context } = asked((pool) => pool.reviewerReposts.set(KEY, { attempts: 1 }));
    context.reviewerStarted.add(KEY);
    context.reviewerRereviewed.add(KEY);
    context.reviewerMemory.looks.set(KEY, { at: 10 } as never);
    Object.assign(context, { fit: { owed: new Set() } });
    const reviewer = { ...present(context.reviewer, "the reviewer of the pool context"), reprompt: async () => { prompted.push(URL); return { prompted: true as const }; } };
    await attemptFirstPost({ ctx: context, reviewer, url: URL, state: { head: HEAD, reviews } as never }, {});
    assert.deepEqual(prompted, []);
    assert.deepEqual(context.reviewerReposts.get(KEY), { attempts: 1 });
  });
}
