/** The checks of what is read from a pull request that has merged or closed. */

import type { Subject } from "../../rows-support.types.ts";
import { expect, isObject, isString } from "../../suite.ts";
import type { Conditional } from "../../suite.types.ts";
import { withFeature } from "../probe-guards.ts";

export const ENDED_PULL_CHECKS: Readonly<Record<string, Conditional<Subject>>> = {
  "readMergedFindings reads what a merged pull request found, and answers null for one it cannot read or that has not merged": withFeature("readMergedFindings", "the code host has no readMergedFindings, which is optional (contract 1.4)", async ({ host, probe }) => {
    expect((await host.readMergedFindings(probe.missing)) === null, "readMergedFindings must answer null for what it cannot read: null is never 'it found nothing'");
    expect((await host.readMergedFindings(probe.pull)) === null, "readMergedFindings must answer null for a pull request that has not merged, whose findings are not final");
    if (probe.merged === undefined) return;
    const found = (await host.readMergedFindings(probe.merged));
    expect(isObject(found) && isString(found.title) && Number.isSafeInteger(found.number) && isString(found.body) && Array.isArray(found.sections), `readMergedFindings(${probe.merged}) must read { title, number, body, sections }`);
    expect(found.sections.every((section) => isString(section.file) && isString(section.heading) && isString(section.text)), "each section must be { file, heading, text }");
  }),
  "readMergedDescription reads a merged pull request's title, number and body, and answers null for one it cannot read or that has not merged": withFeature("readMergedDescription", "the code host has no readMergedDescription, which is optional (contract 5.8)", async ({ host, probe }) => {
    expect((await host.readMergedDescription(probe.missing)) === null, "readMergedDescription must answer null for what it cannot read");
    expect((await host.readMergedDescription(probe.pull)) === null, "readMergedDescription must answer null for a pull request that has not merged");
    if (probe.merged === undefined) return;
    const found = (await host.readMergedDescription(probe.merged));
    expect(isObject(found) && isString(found.title) && Number.isSafeInteger(found.number) && isString(found.body), `readMergedDescription(${probe.merged}) must read { title, number, body }`);
  }),
  "readPullMerge answers null for a pull request it cannot read, and how a pull request ended otherwise": withFeature("readPullMerge", "the code host has no readPullMerge, which is optional (contract 4.12)", async ({ host, probe }) => {
    expect(await host.readPullMerge(probe.missing) === null, "readPullMerge must answer null for what it cannot read: null is never 'it is open'");
    const open = await host.readPullMerge(probe.pull);
    expect(isObject(open) && open.state === "open" && open.mergedAt === null && open.mergeCommit === null && open.closedAt === null, `readPullMerge(${probe.pull}) must read an open pull request as { state: "open", mergedAt: null, mergeCommit: null, closedAt: null }`);
    if (probe.merged === undefined) return;
    const merged = await host.readPullMerge(probe.merged);
    expect(isObject(merged) && merged.state === "merged" && (merged.mergedAt === null || isString(merged.mergedAt)) && (merged.mergeCommit === null || isString(merged.mergeCommit)), `readPullMerge(${probe.merged}) must read a merged pull request as { state: "merged", mergedAt, mergeCommit }, each text or null`);
  }),
  "readClosedWork answers null for a pull request it cannot read or that is open, and reads what a closed one still held": withFeature("readClosedWork", "the code host has no readClosedWork, which is optional (contract 1.20)", async ({ host, probe }) => {
    expect(await host.readClosedWork(probe.missing) === null, "readClosedWork must answer null for what it cannot read: null is never 'it held nothing'");
    expect(await host.readClosedWork(probe.pull) === null, "readClosedWork must answer null for a pull request that is open, whose work is not final");
    if (probe.merged !== undefined) expect(await host.readClosedWork(probe.merged) === null, "readClosedWork must answer null for a pull request that merged, whose work is on its base");
    if (probe.closed === undefined) return;
    const held = await host.readClosedWork(probe.closed);
    expect(isObject(held) && Number.isSafeInteger(held.number) && held.url === probe.closed && isString(held.base) && isString(held.branch) && isString(held.head) && Array.isArray(held.commits) && Array.isArray(held.files) && typeof held.filesComplete === "boolean",
      `readClosedWork(${probe.closed}) must read { number, url, base, branch, head, commits, files, filesComplete }`);
    expect(held.commits.length > 0 && held.commits.every((commit) => isString(commit.sha) && isString(commit.subject)), "each commit must be { sha, subject }, and the probe's closed pull request holds one");
    expect(held.files.length > 0 && held.files.every(isString), "the files must be paths, and the probe's closed pull request changes one");
  }),
};
