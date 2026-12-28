/** The open pull requests' file lists: one bulk read, the REST pages of a short list, and a failed page that keeps the list and says so (#1419). */
import { fakeWorld, fileOverlapReason, lookupOpenPrFiles, oneRepository, openPull, pr, unreached } from "./row-claim-file-overlap-fixture.ts";

import assert from "node:assert/strict";
import { test } from "node:test";

import type { PullFileList } from "./open-pull-pages.types.ts";

test("lookupOpenPrFiles reads every open PR's files AND their count in one read, and pages nothing when lists are complete", () => {
  const world = fakeWorld();
  openPull({ world, number: 406, files: ["packages/agent-org/src/pulls/merge-guard.ts", "CLAUDE.md"] });
  openPull({ world, number: 472, files: ["packages/lab/src/gates/corpus-snapshot-scope.test.ts"] });
  const files = lookupOpenPrFiles({ run: unreached, log: () => {}, repos: oneRepository(world), trackerRepo: world.repo });
  assert.deepEqual(world.calls, [`openPullsWithFilesOf ${world.repo}`], "one bulk read, and no REST page for a complete list");
  assert.deepEqual(files, [
    { ...pr(406, ["packages/agent-org/src/pulls/merge-guard.ts", "CLAUDE.md"]), closes: [], held: false },
    { ...pr(472, ["packages/lab/src/gates/corpus-snapshot-scope.test.ts"]), closes: [], held: false },
  ]);
});

test("lookupOpenPrFiles returns null, never [], on a failed lookup", () => {
  const world = fakeWorld();
  world.failures.set("openPullsWithFilesOf", new Error("network error"));
  assert.equal(lookupOpenPrFiles({ run: unreached, repos: oneRepository(world), trackerRepo: world.repo }), null);
});

/** #1412's measured shape: its first 100 files are changesets, and its 13 real files lie beyond the cap. */
const CHANGESETS_100 = Array.from({ length: 100 }, (_, i) => `.changeset/entry-${i}.md`);
/** The root manifest is excluded from the comparison, so these tests name packages/cli/package.json, a different file that still collides. */
const REAL_13 = ["package-lock.json", "package.json", "packages/cli/package.json", "packages/evidence/package.json",
  "packages/judge/package.json", "packages/lab/package.json", "packages/lab/scripts/promote-model.mjs",
  "packages/lab/src/packaging/changeset-zero-major.test.ts", "packages/lab/src/packaging/promote-model.test.ts",
  "packages/lab/src/packaging/promotion-refuses-dirty.test.ts", "packages/nvda-worker/package.json",
  "packages/scorer/package.json", "packages/worker-fleet/package.json"];

test("#1419 DONE-WHEN 2: a PR returning 100 of 113 files, the row's file being number 107, is REFUSED as not comparable", () => {
  const all = [...Array.from({ length: 106 }, (_, i) => `src/f${i}.ts`), "packages/agent-org/src/row-claim.ts",
    ...Array.from({ length: 6 }, (_, i) => `src/g${i}.ts`)];
  assert.equal(all.length, 113);
  assert.equal(all.indexOf("packages/agent-org/src/row-claim.ts"), 106, "the row's file is the 107th");
  const { reason } = fileOverlapReason(["packages/agent-org/src/row-claim.ts"], [{ number: 1412, files: all.slice(0, 100), changedFiles: 113 }]);
  assert.ok(reason, "a short list must never read as 'no overlap'");
  assert.match(reason as string, /#1412/);
  assert.match(reason as string, /100 of its 113 changed files/, "both counts are named, so a reader can check them");
});

test("#1419 DONE-WHEN 2: a PR returning 0 of 113 files is REFUSED as not comparable, never skipped as empty", () => {
  const { reason, emptyOtherPrs } = fileOverlapReason(["packages/agent-org/src/row-claim.ts"], [{ number: 1412, files: [], changedFiles: 113 }]);
  assert.match(reason as string, /0 of its 113 changed files/);
  assert.deepEqual(emptyOtherPrs, [], "an empty list with a non-zero count is not the zero-files note");
});

test("#1419 DONE-WHEN 3: #1412's shape -- 100 changesets visible of 113, the row naming packages/cli/package.json -- is REFUSED, never 'ZERO changed files'", () => {
  const { reason, emptyOtherPrs } = fileOverlapReason(["packages/cli/package.json"], [{ number: 1412, files: CHANGESETS_100, changedFiles: 113 }]);
  assert.match(reason as string, /cannot compare with #1412: its file list came back with 100 of its 113 changed files/);
  assert.deepEqual(emptyOtherPrs, [], "the changeset filter emptying a SHORT list must not become the zero-files note");
});

test("#1419 POSITIVE CONTROL: a PR whose list equals its count behaves exactly as before, overlap and no-overlap", () => {
  const full = [...CHANGESETS_100, ...REAL_13];
  assert.match(fileOverlapReason(["packages/cli/package.json"], [pr(1412, full)]).reason as string, /overlaps #1412, which already touches: packages\/cli\/package\.json/);
  assert.equal(fileOverlapReason(["packages/agent-org/src/row-claim.ts"], [pr(1412, full)]).reason, null);
});

test("#1419 DONE-WHEN 4: the empty-list path, decided -- a count of 0 is the note; a complete changeset-only PR is neither note nor refusal", () => {
  const zero = fileOverlapReason(["packages/agent-org/src/row-claim.ts"], [pr(500, [])]);
  assert.deepEqual(zero, { reason: null, emptyOtherPrs: [500] }, "#462's shape stays a note");
  const changesetsOnly = fileOverlapReason(["packages/agent-org/src/row-claim.ts"], [pr(501, [".changeset/a.md", ".changeset/b.md"])]);
  assert.deepEqual(changesetsOnly, { reason: null, emptyOtherPrs: [] },
    "a complete list of changesets touches nothing that can collide, and is not reported as touching no files");
});

test("#1419 a list with NO count is not comparable either -- the count is what makes a list checkable", () => {
  const { reason } = fileOverlapReason(["packages/agent-org/src/row-claim.ts"],
    [{ number: 9, files: ["packages/agent-org/src/row-claim.ts"] } as unknown as PullFileList]);
  assert.match(reason as string, /cannot compare with #9: its file list came back with 1 of no changed-file count/);
});

test("#1419 THE LOOKUP PAGES A SHORT LIST through REST, once and only for that PR, and the overlap is then found", () => {
  const world = fakeWorld();
  openPull({ world, number: 1412, files: [...CHANGESETS_100, ...REAL_13] });
  world.rules.listings.set(1412, { listed: CHANGESETS_100, changedFiles: 113 });
  openPull({ world, number: 1426, files: ["packages/guards/src/walk-scope.ts", "packages/lab/src/packaging/declared-walk-scope.test.ts"] });
  const others = lookupOpenPrFiles({ run: unreached, log: () => {}, repos: oneRepository(world), trackerRepo: world.repo });
  assert.deepEqual(world.calls.filter((call) => call.startsWith("pullFilePathsOf")), [`pullFilePathsOf ${world.repo}#1412`],
    "exactly one REST page-through, for the short PR only");
  assert.equal(others?.find((o) => o.number === 1412)?.files.length, 113);
  assert.match(fileOverlapReason(["packages/cli/package.json"], others ?? []).reason as string, /overlaps #1412, which already touches: packages\/cli\/package\.json/,
    "paged to the real overlap -- the 101st-113th files are compared");
});

test("#1419 a FAILED page keeps the short list and says so -- the rule then refuses it; the whole read never becomes null", () => {
  const said: string[] = [];
  const world = fakeWorld();
  openPull({ world, number: 1412, files: [...CHANGESETS_100, ...REAL_13] });
  world.rules.listings.set(1412, { listed: CHANGESETS_100, changedFiles: 113 });
  world.rules.pagedFilesRefused.set(1412, new Error("HTTP 502"));
  const others = lookupOpenPrFiles({ run: unreached, log: (line) => { said.push(line); }, repos: oneRepository(world), trackerRepo: world.repo });
  assert.notEqual(others, null, "a null read skips B4 entirely, which is this row's defect by another door");
  assert.equal(others?.[0].files.length, 100);
  assert.match(said.join("\n"), /could not page #1412's files past 100 \(HTTP 502\)/);
  assert.match(fileOverlapReason(["packages/cli/package.json"], others ?? []).reason as string, /cannot compare with #1412/);
});
