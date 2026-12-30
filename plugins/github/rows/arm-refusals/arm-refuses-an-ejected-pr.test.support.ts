/** The sweep over one open pull request (#3460): the fixtures and what `gh` answers, shared by the unit and end-to-end tests. */
import type { GhCases } from "../../../../src/pulls/auto-arm-sweep-process.test.support.types.ts";
import { printed } from "./sweep-drive.test.support.ts";

const COMMIT = { __typename: "PullRequestCommit" };
const added = (createdAt: string) => ({ __typename: "AddedToMergeQueueEvent", createdAt });
const removed = (createdAt: string, reason = "failed_checks") => ({ __typename: "RemovedFromMergeQueueEvent", createdAt, reason });

/** #3460's timeline, oldest first: two commits, then four ADDED / REMOVED `failed_checks` pairs. Last removal 14:48:06Z. */
export const TIMELINE_3460 = [COMMIT, COMMIT,
  added("2026-10-04T14:08:56Z"), removed("2026-10-04T14:20:02Z"),
  added("2026-10-04T14:20:19Z"), removed("2026-10-04T14:27:45Z"),
  added("2026-10-04T14:28:56Z"), removed("2026-10-04T14:36:27Z"),
  added("2026-10-04T14:40:24Z"), removed("2026-10-04T14:48:06Z")];
export const LAST_REMOVAL = "2026-10-04T14:48:06Z";

const pullRequest = (nodes: unknown[]) => ({ mergeQueueEntry: null, timelineItems: { nodes } });
export const EJECTED_3460 = pullRequest(TIMELINE_3460);

/** Each control is #3460's fixture with ONE thing changed. */
export const CONTROLS: Record<string, unknown> = {
  "(2) a PullRequestCommit AFTER the last removal": pullRequest([...TIMELINE_3460, COMMIT]),
  "(2) the queue events deleted": pullRequest([COMMIT, COMMIT]),
  "(3) the last removal is a person's dequeue, not failed_checks": pullRequest([...TIMELINE_3460.slice(0, -1), removed(LAST_REMOVAL, "manual")]),
  "it is IN the queue now, whatever the history says": { ...EJECTED_3460, mergeQueueEntry: { state: "QUEUED" } },
};

export const REPO = "a11ign/a11ign";

/** `ejection` is the queue read, or "fail". */
export const casesFor = (ejection: unknown): GhCases => [
  ["*timelineItems*", ejection === "fail" ? { fail: "HTTP 502" } : { out: JSON.stringify(ejection) }],
  ["*api graphql*", printed('[{"number":3460,"isDraft":false,"merged":false,"autoMergeRequest":null,"mergeQueueEntry":null}]')],
  ["*--json labels*", printed("[]")],
  ["*--json author*", printed("worker-1")],
  ["*--json headRefOid*", printed("11aa53a")],
  ["*check-runs*", printed("9")],
];
