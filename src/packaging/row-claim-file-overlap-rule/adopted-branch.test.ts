/** A split pull request on the branch being adopted is that row's own work, and no other is excluded (#2769). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileOverlapReason, lookupOpenPrFiles, unreached, openPull, oneRepository, fakeWorld, REGION_FILE, prClosing } from "./row-claim-file-overlap-fixture.ts";

const ADOPTED = "agent/reachable-region-2760";
/**
 * A pull request that overlaps the Region with `closes: []`, the sanctioned split shape, on the branch being adopted.
 * @param over fields that replace the defaults, such as the branch
 */
const splitPr = (over: Record<string, unknown> = {}) => ({ ...prClosing(2766, [REGION_FILE], []), branch: ADOPTED, ...over });

test("#2769 THE POSITIVE: a `Closes: none` PR from the adopted branch does NOT block the adopting claim", () => {
  const { reason } = fileOverlapReason([REGION_FILE], [splitPr()], { rowNumber: 2760, adoptedBranch: ADOPTED });
  assert.equal(reason, null, "#2766 WAS #2760's work; the released claim's PR could not get a fresh CI run without this");
});

test("#2769 CONTROL: the same PR with NO `adoptedBranch` still refuses -- a fresh claim is unchanged (#2101 stands)", () => {
  assert.match(fileOverlapReason([REGION_FILE], [splitPr()], { rowNumber: 2760 }).reason as string, /overlaps #2766/);
  assert.match(fileOverlapReason([REGION_FILE], [splitPr()], { rowNumber: 2760, adoptedBranch: null }).reason as string, /overlaps #2766/);
});

test("#2769 NEGATIVE: a PR from ANOTHER branch on the same file still refuses, adopting or not", () => {
  const stranger = splitPr({ number: 2790, branch: "agent/someone-else-2790" });
  assert.match(fileOverlapReason([REGION_FILE], [stranger], { rowNumber: 2760, adoptedBranch: ADOPTED }).reason as string, /overlaps #2790/);
  const unnamed = { ...prClosing(2791, [REGION_FILE], []) };
  assert.match(fileOverlapReason([REGION_FILE], [unnamed], { rowNumber: 2760, adoptedBranch: ADOPTED }).reason as string, /overlaps #2791/,
    "a PR whose branch was not read is not matched by an empty-vs-empty accident");
});

test("#2769 NEGATIVE: an empty `adoptedBranch` matches nothing, and a same-named branch in ANOTHER repository is not this row's", () => {
  assert.match(fileOverlapReason([REGION_FILE], [splitPr({ branch: "" })], { rowNumber: 2760, adoptedBranch: "" }).reason as string, /overlaps #2766/);
  const layer = splitPr({ repo: "a11ign/nvda-worker", repoKey: "nvda-worker" });
  assert.match(fileOverlapReason([`nvda-worker:${REGION_FILE}`], [layer], { rowNumber: 2760, adoptedBranch: ADOPTED }).reason as string,
    /overlaps #2766 in a11ign\/nvda-worker/);
});

test("#2769 the exclusion is PER PR: the adopted branch's PR is skipped and a THIRD party's overlap is still found", () => {
  const third = splitPr({ number: 2792, branch: "agent/third-2792" });
  assert.match(fileOverlapReason([REGION_FILE], [splitPr(), third], { rowNumber: 2760, adoptedBranch: ADOPTED }).reason as string, /overlaps #2792/);
});

test("#2769 the adopted PR is excluded BEFORE #1419's comparability refusal -- a truncated list on its own PR is not a reason to refuse", () => {
  const truncated = splitPr({ files: [REGION_FILE], changedFiles: 113 });
  assert.equal(fileOverlapReason([REGION_FILE], [truncated], { rowNumber: 2760, adoptedBranch: ADOPTED }).reason, null);
});

test("#2769 THE LOOKUP READS `headRefName` ON THE READ IT ALREADY MAKES and hands the rule `branch`, absent when not read", () => {
  const world = fakeWorld();
  openPull({ world, number: 2766, files: [REGION_FILE], over: { body: "Closes: none -- Done-when 3 is still open", headRefName: ADOPTED } });
  openPull({ world, number: 2790, files: [REGION_FILE], over: { body: "" } });
  const others = lookupOpenPrFiles({ run: unreached, log: () => {}, repos: oneRepository(world), trackerRepo: world.repo }) ?? [];
  assert.equal(world.calls.length, 1, "one read of the open pull requests, `headRefName` among what it returns");
  assert.deepEqual(others.map((o) => o.branch), [ADOPTED, undefined]);
  assert.match(fileOverlapReason([REGION_FILE], others, { rowNumber: 2760, adoptedBranch: ADOPTED }).reason as string, /overlaps #2790/,
    "END TO END from the lookup's own shape: #2766 is skipped by branch, the branchless #2790 is not");
});
