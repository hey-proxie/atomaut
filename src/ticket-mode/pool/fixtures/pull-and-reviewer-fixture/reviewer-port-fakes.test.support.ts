/** The reviewer on, and a reviewer port that only records its starts. */

import type { ReviewerPort, ReviewerRef } from "../../../reviewer-port/reviewer-port.ts";

/** The tickets with the reviewer on, for a machine that is not drafts. */
export const REVIEWING = { reviewer: "atomic", drafts: false };

/** The teardown a fake reviewer port does not exercise: nothing is closed, retired or listed. */
export const idleTeardown: Pick<ReviewerPort, "close" | "retire" | "listedPulls"> = { close: async () => ({ state: "gone" }), retire: async () => ({ retired: true, report: null }), listedPulls: async () => [] };

/** The verdict a fake reviewer port does not exercise (A11-83): its reviewer is still working, so nothing is posted, prompted or said. */
export const idleVerdict: Pick<ReviewerPort, "settled" | "verdictFileOf" | "repostVerdict" | "reprompt"> = {
  settled: async () => "working", verdictFileOf: () => null, repostVerdict: async () => ({ posted: true }), reprompt: async () => ({ prompted: true }),
};

/** A reviewer port that records each start and reports none live, so only the pool's own once-per-head memory stops a second start. */
export function fakeReviewer() {
  const starts: ReviewerRef[] = [];
  const port: ReviewerPort = { async start(ref) { starts.push(ref); return { label: "reviewer-7" }; }, live: async () => false, ...idleTeardown, ...idleVerdict };
  return { port, starts };
}
