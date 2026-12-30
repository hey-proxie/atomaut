/**
 * #3019: A PR EJECTED FROM THE MERGE QUEUE FOR A FAILED CHECK IS ORDERED TO ITS OWNER, NOT COUNTED AS UNARMED.
 * The timeline reading, the failed run and its subtests, and the order those produce.
 */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { forgetActivation } from "../../plugins/active.ts";
import { armedFromApi, ejectionQueryArguments, queueEjectionOf } from "../../pulls/pr-state/pr-armed-state.ts";

afterEach(() => forgetActivation());

const commit = (committedDate: string) => ({ __typename: "PullRequestCommit", commit: { committedDate } });
const added = (createdAt: string) => ({ __typename: "AddedToMergeQueueEvent", createdAt });
const removed = (createdAt: string, reason: string) => ({ __typename: "RemovedFromMergeQueueEvent", createdAt, reason });

const COMMITS_OF_16 = ["10:54:07", "10:58:42", "11:14:57", "11:34:17", "11:39:15"].map((t) => commit(`2026-10-02T${t}Z`));
const QUEUE_EVENTS_OF_16 = [
  added("2026-10-02T13:01:28Z"), removed("2026-10-02T13:03:59Z", "failed_checks"),
  added("2026-10-02T13:09:38Z"), removed("2026-10-02T13:15:05Z", "failed_checks"),
];
/** `#16` as the API returned it, and the same pull request with its queue events deleted (the control). */
const EJECTED_16 = { mergeQueueEntry: null, timelineItems: { nodes: [...COMMITS_OF_16, ...QUEUE_EVENTS_OF_16] } };
test("#3019 done-when 1: a PR whose newest queue event is a failed_checks removal, head unmoved, is EJECTED", () => {
  assert.deepEqual(queueEjectionOf(EJECTED_16), { ejected: true, removedAt: "2026-10-02T13:15:05Z" },
    "the NEWEST removal, not the first of the two");
  assert.equal(armedFromApi(EJECTED_16), false, "and `armed` still reads false -- which is exactly why it was called unarmed");
});

test("#3019 done-when 2: no events, another removal reason, or a removal followed by a push are classified exactly as today", () => {
  const manual = { mergeQueueEntry: null, timelineItems: { nodes: [...COMMITS_OF_16, added("2026-10-02T13:01:28Z"), removed("2026-10-02T13:03:59Z", "dequeued")] } };
  const pushedSince = { mergeQueueEntry: null, timelineItems: { nodes: [...COMMITS_OF_16, ...QUEUE_EVENTS_OF_16, commit("2026-10-02T13:30:00Z")] } };
  const forcePushedSince = { mergeQueueEntry: null, timelineItems: { nodes: [...COMMITS_OF_16, ...QUEUE_EVENTS_OF_16, { __typename: "HeadRefForcePushedEvent" }] } };
  const reQueued = { mergeQueueEntry: { state: "AWAITING_CHECKS" }, timelineItems: { nodes: [...COMMITS_OF_16, ...QUEUE_EVENTS_OF_16, added("2026-10-02T13:40:00Z")] } };
  const stillInTheQueue = { ...EJECTED_16, mergeQueueEntry: { state: "AWAITING_CHECKS" } };
  const candidates = Object.entries({ manual, pushedSince, forcePushedSince, reQueued, stillInTheQueue });
  for (const [what, pr] of candidates) {
    assert.equal(queueEjectionOf(pr)?.ejected, false, `${what} is not an ejection to answer`);
  }
  assert.equal(queueEjectionOf({ mergeQueueEntry: null, timelineItems: { nodes: [] } })?.ejected, false, "no queue history at all");
});

test("#3019 the query names the three things the reading depends on", () => {
  const query = ejectionQueryArguments({ number: 16, repo: "a11ign/agent-org" }).join(" ");
  for (const needle of ["REMOVED_FROM_MERGE_QUEUE_EVENT", "PULL_REQUEST_COMMIT", "HEAD_REF_FORCE_PUSHED_EVENT", "reason"]) {
    assert.ok(query.includes(needle), `without ${needle} the reading cannot tell an ejection from a push or a manual dequeue`);
  }
});
