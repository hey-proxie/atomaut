/** The checks of the reads that list pull requests and work: unqueued approvals, merged pulls, a queued head and open work. */

import type { Subject } from "../../rows-support.types.ts";
import { expect, isObject, isString } from "../../suite.ts";
import type { Conditional } from "../../suite.types.ts";
import { withFeature } from "../probe-guards.ts";

export const REPOSITORY_LIST_CHECKS: Readonly<Record<string, Conditional<Subject>>> = {
  "readApprovedUnqueued answers each repository on its own, and says one it cannot read, never an empty list": withFeature("readApprovedUnqueued", "the code host has no readApprovedUnqueued, which is optional (contract 5.6)", async ({ host, probe }) => {
    const answered = await host.readApprovedUnqueued([probe.repository, "not a repository"]);
    if (answered === null) return;
    expect(answered.map(({ repository }) => repository).join(",") === `${probe.repository},not a repository`, "readApprovedUnqueued must answer each repository asked, in order");
    expect(answered[1].pulls === null, "readApprovedUnqueued must answer pulls: null for a repository it cannot read: never an empty list");
    expect(answered[0].pulls === null || answered[0].pulls.every((pull) => isString(pull.url) && Number.isSafeInteger(pull.number) && isString(pull.title) && isString(pull.author) && typeof pull.draft === "boolean" && Array.isArray(pull.holds)),
      `readApprovedUnqueued(${probe.repository}) must read { url, repository, number, title, author, draft, holds, removal }`);
  }),
  "readMergedPulls answers each repository on its own, and says one it cannot read, never an empty list": withFeature("readMergedPulls", "the code host has no readMergedPulls, which is optional (contract 5.9)", async ({ host, probe }) => {
    const answered = await host.readMergedPulls([probe.repository, "not a repository"], { since: "2026-01-01T00:00:00Z", until: "2026-01-02T00:00:00Z" });
    expect(answered.map(({ repository }) => repository).join(",") === `${probe.repository},not a repository`, "readMergedPulls must answer each repository asked, in order");
    expect(answered[1].pulls === null, "readMergedPulls must answer pulls: null for a repository it cannot read: never an empty list");
    expect(answered[0].pulls === null || answered[0].pulls.every((pull) => isString(pull.url) && Number.isSafeInteger(pull.number) && isString(pull.openedAt) && isString(pull.mergedAt) && Array.isArray(pull.removals)),
      `readMergedPulls(${probe.repository}) must read { url, repository, number, openedAt, mergedAt, firstReviewAt, approvedAt, removals }`);
  }),
  "readQueuedHead answers null for a pull request and a merge group it cannot read": withFeature("readQueuedHead", "the code host has no readQueuedHead, which is optional (contract 5.6)", async ({ host, probe }) => {
    expect(await host.readQueuedHead(probe.missing, "0".repeat(40)) === null, "readQueuedHead must answer null for what it cannot read");
    expect(await host.readQueuedHead(probe.pull, "0".repeat(40)) === null, "readQueuedHead must answer null for a merge group it does not hold");
  }),
  "readOpenWork answers null for what it cannot read and for a pull request that is not open, and reads what an open one holds": withFeature("readOpenWork", "the code host has no readOpenWork, which is optional (contract 4.4)", async ({ host, probe }) => {
    expect(await host.readOpenWork(probe.missing) === null, "readOpenWork must answer null for what it cannot read: null is never 'it holds nothing'");
    if (probe.closed !== undefined) expect(await host.readOpenWork(probe.closed) === null, "readOpenWork must answer null for a pull request that is closed: what it held is readClosedWork's");
    if (probe.merged !== undefined) expect(await host.readOpenWork(probe.merged) === null, "readOpenWork must answer null for a pull request that merged, whose work is on its base");
    const held = await host.readOpenWork(probe.pull);
    expect(isObject(held) && held.url === probe.pull && Number.isSafeInteger(held.number) && isString(held.base) && isString(held.branch) && isString(held.head) && Array.isArray(held.commits) && Array.isArray(held.files) && typeof held.filesComplete === "boolean",
      `readOpenWork(${probe.pull}) must read { number, url, base, branch, head, commits, files, filesComplete }`);
    expect(held.commits.every((commit) => isString(commit.sha) && isString(commit.subject)) && held.files.every(isString), "each commit must be { sha, subject }, and each file a path");
  }),
};
