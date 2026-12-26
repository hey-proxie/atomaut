// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- reaches `fileOverlapReason` through `row-claim/file-overlap-rule.ts`, whose own `lookup*` readers spawn `gh`; nothing here calls one (#2542)
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { fileOverlapReason } from "../../row-claim/file-overlap-rule.ts";
import { declaredRegionFiles } from "../../specs/region-paths.ts";

const MODULE = "packages/agent-org/src/work-gate/pr-orders.ts";
const SHIM = "packages/agent-org/src/work-gate.ts";

/**
 * A row body whose fenced Region names the given files, in the shape `row-file.ts` files them.
 * @param files the file paths the Region names
 */
const rowBody = (...files: string[]) => `## Region\n\n\`\`\`\n${files.join("\n")}\n\`\`\`\n`;

/**
 * An open PR whose file list is COMPLETE (the count is compared to the list).
 * @param number the PR number
 * @param files the file paths the PR changes
 */
const pr = (number: number, files: string[]) => ({ number, files, changedFiles: files.length });

/**
 * The Region as B4 reads it, from the row body -- with no root files, so the read does not depend on `origin/main`.
 * @param files the file paths the row body names
 */
const regionOf = (...files: string[]) => declaredRegionFiles(rowBody(...files), { rootFiles: new Set() }) ?? [];

/**
 * The reason, if any, that the Region of `mine` waits behind an open PR numbered `number` whose Region names `theirs`.
 * @param mine the file the first Region names
 * @param theirs the file the open PR's Region names
 * @param number the open PR's number
 */
const overlapBetween = (mine: string, theirs: string, number: number) => fileOverlapReason(regionOf(mine), [pr(number, regionOf(theirs))]).reason;

test("#2542: the module the row moves the orders into exists, and is a path a Region can name", () => {
  const inTool = new URL(`../../${MODULE.replace(/^packages\/agent-org\/src\//, "")}`, import.meta.url);
  assert.ok(existsSync(inTool), `${MODULE} must exist or the Regions below name nothing`);
  assert.deepEqual(regionOf(MODULE), [MODULE], "the fenced Region parses to the module's own path");
});

test("#2542 DONE-WHEN 2: two Regions that both name work-gate/pr-orders.ts COLLIDE", () => {
  const first = regionOf(MODULE, "packages/lab/src/packaging/work-gate.test.ts");
  const second = pr(2600, regionOf(MODULE));
  const { reason } = fileOverlapReason(first, [second]);
  assert.ok(reason, "one fix to an order in the module must wait behind another fix to an order in the module");
  assert.match(reason as string, /#2600/, "and the refusal names the PR it waits behind");
  assert.match(reason as string, /work-gate\/pr-orders\.ts/, "and the file it collides on");
});

test("#2542: the control is not a function that refuses everything -- a Region NOT naming the module goes through", () => {
  const unrelated = pr(2601, regionOf("packages/agent-org/src/wake.ts"));
  assert.equal(fileOverlapReason(regionOf(MODULE), [unrelated]).reason, null,
    "POSITIVE CONTROL for the collision above: the same call with the file changed is quiet");
  assert.equal(overlapBetween("packages/agent-org/src/wake.ts", MODULE, 2602), null,
    "and it is symmetric: a Region on the other file is not held back by a PR on the module");
});

test("#2542: a Region naming the SHIM still collides with a PR on the shim, and not with one on the module", () => {
  assert.ok(overlapBetween(SHIM, SHIM, 2603),
    "the registries stay in the shim, so two fixes to them still serialise: the split does not reach them");
  assert.equal(overlapBetween(SHIM, MODULE, 2604), null,
    "but a fix to the shim and a fix to an order in the module do NOT wait for each other");
});

/** Every family module under `work-gate/`, spelled the way a Region names it (the project's tree, as MODULE above). */
const FAMILIES = ["pr-orders", "lab-job-orders", "org-health", "pr-owners", "row-call-count-orders", "claim-stall-tick"]
  .map((name) => `packages/agent-org/src/work-gate/${name}.ts`);

function assertFamilyExistsAndNamesItself(family: string) {
  const inTool = new URL(`../../${family.replace(/^packages\/agent-org\/src\//, "")}`, import.meta.url);
  assert.ok(existsSync(inTool), `${family} must exist or the Regions below name nothing`);
  assert.deepEqual(regionOf(family), [family], `the fenced Region parses to ${family}'s own path`);
}

test("#2898: every family module exists, and a Region names it as itself", () => {
  for (const family of FAMILIES) {
    assertFamilyExistsAndNamesItself(family);
  }
});

test("#2898 DONE-WHEN 2, THE NEGATIVE: Regions naming two DIFFERENT family modules do NOT collide", () => {
  const pairs = FAMILIES.flatMap((mine) => FAMILIES.filter((theirs) => theirs !== mine).map((theirs) => ({ mine, theirs })));
  for (const [index, { mine, theirs }] of pairs.entries()) {
    assert.equal(overlapBetween(mine, theirs, 2901 + index), null,
      `a fix to ${mine} must not wait behind a fix to ${theirs}`);
  }
  assert.equal(pairs.length, FAMILIES.length * (FAMILIES.length - 1));
  assert.ok(FAMILIES.length >= 6, "the split has at least the five families #2542 and #2898 moved, plus the lab-job orders");
});

function assertSameFamilyCollides(family: string) {
  const { reason } = fileOverlapReason(regionOf(family), [pr(2950, regionOf(family))]);
  assert.ok(reason, `two fixes to ${family} must still serialise: the control is not a function that never refuses`);
  assert.match(reason as string, new RegExp(family.split("/").at(-1)!.replace(".", String.raw`\.`)));
}

test("#2898, POSITIVE CONTROL for the negative above: the SAME family module on both sides collides, for each family", () => {
  for (const family of FAMILIES) {
    assertSameFamilyCollides(family);
  }
});

test("#2898: the shim and any family module do NOT wait for each other, in either direction", () => {
  for (const family of FAMILIES) {
    assert.equal(overlapBetween(SHIM, family, 2960), null, `a fix to the shim must not wait behind a fix to ${family}`);
    assert.equal(overlapBetween(family, SHIM, 2961), null, `a fix to ${family} must not wait behind a fix to the shim`);
  }
});
