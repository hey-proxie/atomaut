/** The checks of an equal-patch approval and of a pull request's record. */

import type { Subject } from "../../rows-support.types.ts";
import { expect, isObject, isString } from "../../suite.ts";
import type { Conditional } from "../../suite.types.ts";
import { withFeature } from "../probe-guards.ts";

export const PULL_RECORD_CHECKS: Readonly<Record<string, Conditional<Subject>>> = {
  "readEqualPatchApproval answers an approval, \"none\" or null, and null for a pull request it cannot read": withFeature("readEqualPatchApproval", "the code host has no readEqualPatchApproval, which is optional (contract 4.3)", async ({ host, probe }) => {
    expect(await host.readEqualPatchApproval(probe.missing, "0000000", "a11ign-reviewer") === null, `readEqualPatchApproval(${probe.missing}) must answer null for a pull request it cannot read: null is never "none"`);
    const answer = await host.readEqualPatchApproval(probe.pull, "0000000", "a11ign-reviewer");
    const isApproval = isObject(answer) && isString(answer.commit) && isString(answer.review) && typeof answer.at === "number";
    expect(answer === null || answer === "none" || isApproval, `readEqualPatchApproval(${probe.pull}) must answer { commit, review, at }, "none" or null`);
  }),
  "readPullRecord answers null for a pull request it cannot read, and a record with every field for one it holds": withFeature("readPullRecord", "the code host has no readPullRecord, which is optional (contract 4.4)", async ({ host, probe }) => {
    expect(await host.readPullRecord(probe.missing) === null, `readPullRecord(${probe.missing}) must answer null for a pull request it cannot read: null is never "it has none of these"`);
    const record = await host.readPullRecord(probe.pull);
    expect(isObject(record) && record.url === probe.pull && record.repository === probe.repository && Number.isSafeInteger(record.number) && [record.title, record.body, record.author, record.base, record.branch, record.head].every(isString)
      && ["open", "merged", "closed"].includes(record.state) && typeof record.draft === "boolean", `readPullRecord(${probe.pull}) must read { url, repository, number, title, body, author, state, draft, base, branch, head }`);
    const { merge } = record;
    expect(isObject(merge) && ["mergeable", "conflicting", "unknown"].includes(merge.mergeable) && (merge.mergeState === null || isString(merge.mergeState)) && typeof merge.armed === "boolean" && typeof merge.queued === "boolean",
      "a record's merge must be { mergeable, mergeState, reviewDecision, armed, queued }");
    expect([record.reviews, record.inlineComments, record.checks, record.overlapping].every(Array.isArray) && record.files.every(isString) && typeof record.filesComplete === "boolean" && typeof record.overlapComplete === "boolean",
      "a record's reviews, inline comments, checks, files and overlapping pull requests must be lists, with filesComplete and overlapComplete");
    expect(record.overlapping.every((other) => isString(other.url) && other.url !== probe.pull && other.sharedFiles.length > 0), "an overlapping pull request is another one, and shares at least one file");
  }),
  "readPullRecord's labels, when given, are the names of the pull request's labels": withFeature("readPullRecord", "the code host has no readPullRecord, which is optional (contract 4.4)", async ({ host, probe }) => {
    const record = await host.readPullRecord(probe.pull);
    const labels = record?.labels;
    expect(labels === undefined || (Array.isArray(labels) && labels.every(isString)), "a record's labels, when given (contract 4.6), must be a list of names");
  }),
};
