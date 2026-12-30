/** The fixtures the tests of `approved-unqueued.test.ts` share with the tests moved out of it. */

import type { MergedFixture, MergedPr, OpenPr, ReviewRead } from "../approved-unqueued.types.ts";

export const MIN = 60_000;

export const NOW = Date.parse("2026-10-11T12:00:00Z");

export const ago = (minutes: number) => new Date(NOW - minutes * MIN).toISOString();

export const REPO = "o/home";

export const approvedAgo = (minutes: number): ReviewRead[] => [{ state: "APPROVED", submittedAt: ago(minutes) }];

/**
 * An approved, undrafted, unheld, green pull request that was approved `minutes` ago: the fixture every case starts from.
 * @param over the fields that replace the defaults
 * @param minutes how many minutes before NOW the pull request was approved
 */
export const pr = (over: Partial<OpenPr> = {}, minutes = 16): OpenPr => ({
  repo: REPO, number: 7, title: "a change", isDraft: false, reviewDecision: "APPROVED", labels: [], reviews: approvedAgo(minutes),
  statusCheckRollup: [{ name: "gate", status: "COMPLETED", conclusion: "SUCCESS" }], ...over,
});

export const merged = (number: number, { approvedMin, queuedMin, mergedMin = (queuedMin ?? 0) - 1 }: MergedFixture): MergedPr => ({
  number, mergedAt: ago(mergedMin),
  reviews: approvedMin === undefined ? [] : [{ state: "APPROVED", submittedAt: ago(approvedMin) }],
  queuedAt: queuedMin === null ? [] : [ago(queuedMin)],
});
