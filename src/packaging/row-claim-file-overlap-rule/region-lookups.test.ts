/** Region lookups of the claim: a row's Region section, the `no-code-left` label that clears it, and the failed reads that must read as null (#710, #727, #732). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileOverlapReason, lookupMyRegionFiles, lookupIssueBody, fakeRow, unreached, pr, fakeWorld } from "./row-claim-file-overlap-fixture.ts";
import type { World } from "./row-claim-file-overlap-fixture.ts";

/** A world holding row `number` with `body` and `labels`, and the options a lookup of it is given. */
function rowWorld(number: number, body: string, labels: string[] = []) {
  const world = fakeWorld();
  openRow({ world, number, labels, body });
  return { world, deps: { run: unreached, repo: world.repo } };
}

/**
 * A row of the world with the body and labels a claim reads.
 * @param row the row to join the world
 * @param row.world the fake code host's world the row joins
 * @param row.number the row's issue number
 * @param row.labels the label names the row carries
 * @param row.body the issue body, with a Region section by default
 */
function openRow({ world, number, labels, body = "## Region\n\n```\nsrc/x.ts\n```\n" }: { world: World; number: number; labels: string[]; body?: string; }): void {
  world.rows.set(number, fakeRow(world, number, { body, labels }));
}

test("lookupMyRegionFiles extracts repo-relative paths from the issue body's Region section", () => {
  const { deps } = rowWorld(455, "Region: `packages/agent-org/src/row-claim.ts` and its test under "
    + "`packages/lab/src/packaging/row-claim.test.ts`.");
  const files = lookupMyRegionFiles(455, deps);
  assert.deepEqual(files, ["packages/agent-org/src/row-claim.ts", "packages/lab/src/packaging/row-claim.test.ts"]);
});

test("lookupMyRegionFiles: a Region section naming no path returns [], not null -- a real, different " +
  "state from having no Region at all", () => {
  const { deps } = rowWorld(455, "## Region\n\nJust prose, no paths here.");
  assert.deepEqual(lookupMyRegionFiles(455, deps), []);
});

test("#710 ACCEPTANCE: a body with NO Region section returns null -- CANNOT_ASK, not an empty list and " +
  "not a scan of the whole body's prose", () => {
  const { deps } = rowWorld(455, "Just prose, no Region heading or line anywhere.");
  assert.equal(lookupMyRegionFiles(455, deps), null);
});

test("#710 REGRESSION FIXTURE: #705-vs-#698's real shape -- a file cited in prose as a worked example, " +
  "outside the Region section, is never returned", () => {
  const { deps } = rowWorld(455, "Rescuing `packages/lab/scripts/audit-rule-coverage.ts` from `lead/inventory-bootstrap`.\n\n"
    + "## Region\n\n`scripts/` for the helper, `packages/lab/src/packaging/` for its test.");
  assert.deepEqual(lookupMyRegionFiles(455, deps), []);
});

test("lookupMyRegionFiles returns null, never [], on a failed lookup", () => {
  const { world, deps } = rowWorld(455, "## Region\n\n`src/x.ts`");
  world.failures.set("bodyAndLabelsOf", new Error("gh: authentication required"));
  assert.equal(lookupMyRegionFiles(455, deps), null);
});

/** A row whose Region names `src/x.ts` and whose labels are the caller's. */
const REGION_X = "## Region\n\n```\nsrc/x.ts\n```\n";

test("#727 positive control: a row whose Region names src/x.ts and which carries `no-code-left` asks for NO files -- [], not null", () => {
  const { deps } = rowWorld(4764, REGION_X, ["in-progress", "no-code-left"]);
  assert.deepEqual(lookupMyRegionFiles(4764, deps), []);
});

test("#727 negative control: the same row WITHOUT the label still asks for src/x.ts, so the label is what cleared it", () => {
  assert.deepEqual(lookupMyRegionFiles(4764, rowWorld(4764, REGION_X, ["in-progress"]).deps), ["src/x.ts"]);
  assert.deepEqual(lookupMyRegionFiles(4764, rowWorld(4764, REGION_X, []).deps), ["src/x.ts"], "a row carrying no labels at all reads as unlabelled, never as a failed lookup");
});

test("#727/#732: the label rides the SAME read as the body, and the template check's body read is that one read -- so the claim's batch serves both from one call", () => {
  const { world, deps } = rowWorld(4764, REGION_X, ["no-code-left"]);
  lookupMyRegionFiles(4764, deps);
  const regionAsk = world.calls.splice(0);
  lookupIssueBody(4764, deps);
  const bodyAsk = world.calls.splice(0);
  assert.deepEqual(regionAsk, [`bodyAndLabelsOf ${world.repo}#4764`], "one read of the row, asking for the body and the labels together");
  assert.deepEqual(bodyAsk, regionAsk, "the Region read and the body read ask the code host the same one question (the argument list it sends is `rules-rows.test.ts`'s)");
});

test("#732: lookupIssueBody still reads the body out of a `body,labels` answer, and an answer with no `body` still fails loud (null, never \"\")", () => {
  assert.equal(lookupIssueBody(4764, rowWorld(4764, REGION_X, ["no-code-left"]).deps), REGION_X);
  const bodyless = rowWorld(4764, REGION_X);
  bodyless.world.rules.bodyless.add(4764);
  assert.equal(lookupIssueBody(4764, bodyless.deps), null, "an answer with no body is asked-the-wrong-question, not an empty row");
  assert.equal(lookupIssueBody(4764, rowWorld(4764, "").deps), "", "a genuinely empty body is still a real answer");
});

test("#727: a failed lookup is still null, labelled row or not -- a label nobody could read clears nothing", () => {
  const { world, deps } = rowWorld(4764, REGION_X, ["no-code-left"]);
  world.failures.set("bodyAndLabelsOf", new Error("gh: authentication required"));
  assert.equal(lookupMyRegionFiles(4764, deps), null);
  assert.equal(lookupMyRegionFiles(404, deps), null, "a row that cannot be read is null as well");
});

test("#727: the label is an exact name -- `no-code-left-yet` or a different case clears nothing", () => {
  assert.deepEqual(lookupMyRegionFiles(4764, rowWorld(4764, REGION_X, ["no-code-left-yet", "No-Code-Left"]).deps), ["src/x.ts"]);
});

test("#727 ACCEPTANCE, END TO END: a labelled row is not refused against an unrelated open PR on the files its build edited; the unlabelled row is", () => {
  const open = [pr(723, ["src/x.ts", "src/y.ts"])];
  const labelled = lookupMyRegionFiles(4764, rowWorld(4764, REGION_X, ["no-code-left"]).deps) as string[];
  const unlabelled = lookupMyRegionFiles(4764, rowWorld(4764, REGION_X, []).deps) as string[];
  assert.equal(fileOverlapReason(labelled, open, { rowNumber: 4764 }).reason, null);
  assert.match(fileOverlapReason(unlabelled, open, { rowNumber: 4764 }).reason as string, /#723/,
    "control: the same PR does refuse the row that has not said it holds no code");
});
