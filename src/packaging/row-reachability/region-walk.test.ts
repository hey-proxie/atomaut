// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- git is the in-memory stand-in (`row-git-memory.test.support.ts`), so no program runs; nothing reaches GitHub
/**
 * What the row walk answers from what git says: which subjects are missing from `main` and which declared paths unmerged branches hold. The cases over real git are `region-walk.e2e.test.ts`'s.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { subjectAndRegionFacts, symbolOnMain, proveOriginMainReadable, onMain, refsCarryingSymbol } from "../../row-reachability-program.ts";
import { declaredRegionFiles, regionPathsFromBody, standInTrackedListing } from "../../specs/region-paths.ts";
import { standInRootListing } from "../../region-paths/root-file-reading.ts";
import { branchWith, commitTo, memoryRows } from "./row-git-memory.test.support.ts";
import type { GitRunner } from "./index.types.ts";
import type { HeldByOptions, Rows } from "./region-walk.types.ts";

standInTrackedListing(() => "docs/guide.md\nelsewhere.mjs\n");
standInRootListing(() => `100644 blob ${"0".repeat(40)}\telsewhere.mjs\n`);

/** A git runner whose every command fails, as an unreadable `origin/main` does. */
const throwing = () => { throw new Error("fatal: bad revision"); };

test("#772: `onMain` THROWS when `origin/main` cannot be read -- it never reports the path absent", () => {
  assert.throws(() => onMain("packages/lab/src/dataset-paths.mjs", { run: throwing }), /bad revision/,
    "an unreadable origin/main must reach main()'s CANNOT_ASK path, never `return false` -- `cat-file -e` "
    + "gives 128 for a missing PATH and a missing REVISION alike, so `false` here would report the whole "
    + "Region unlanded");
});

test("#772: proving `origin/main` is DRIVEN -- a `rev-parse` that fails must reach CANNOT_ASK", () => {
  assert.throws(() => proveOriginMainReadable({ run: () => { throw new Error("fatal: bad revision"); } }),
    /bad revision/, "an unreadable origin/main must throw out to main()'s CANNOT_ASK path");
  assert.doesNotThrow(() => proveOriginMainReadable({ run: () => "abc123" }),
    "and a readable one must not -- the guard is a refusal, not a wall");
});

const REGION_IS_A_DIRECTORY = "## Region\n\n```\ndocs/\n```\n";

test("#1054 ACCEPTANCE: a directory-prefix Region is SEARCHED -- the walk FINDS contention under it", () => {
  assertDirectoryRegionHeld(memoryRows());
});

function assertDirectoryRegionHeld(rows: Rows): void {
  branchWith(rows, "feature", { path: "docs/guide.md" });
  const facts = subjectAndRegionFacts(REGION_IS_A_DIRECTORY, {
    run: rows.run, refs: () => ["feature"], state: () => "no PR",
    regionFiles: (body: string) => declaredRegionFiles(body, { rootFiles: new Set<string>() }),
  });
  assert.equal(facts.examined.region, 1, "the declared prefix must reach the walk as one entry");
  assert.deepEqual(facts.heldRegions.map((h) => h.path), ["docs/"],
    "a branch changing a file UNDER the declared directory holds that directory");
}

test("#1054 ACCEPTANCE, THE NEGATIVE CONTROL: the same walk says CLEAR when nothing is under the prefix", () => {
  assertDirectoryRegionClear(memoryRows());
});

function assertDirectoryRegionClear(rows: Rows): void {
  branchWith(rows, "feature", { path: "elsewhere.mjs" });
  const facts = subjectAndRegionFacts(REGION_IS_A_DIRECTORY, {
    run: rows.run, refs: () => ["feature"], state: () => "no PR",
    regionFiles: (body: string) => declaredRegionFiles(body, { rootFiles: new Set<string>() }),
  });
  assert.equal(facts.examined.region, 1, "the prefix is still examined -- this is a clear answer, not an absent one");
  assert.deepEqual(facts.heldRegions, [], "a branch outside the declared directory holds nothing in it");
}

test("#1054: the two extractors read one Region section, and the CONTENTION half takes the declared one", () => {
  assertRegionReadersDiffer();
  assertSubjectAndContentionReadSeparately();
});

function assertRegionReadersDiffer(): void {
  assert.deepEqual(regionPathsFromBody(REGION_IS_A_DIRECTORY), [],
    "the prose scan cannot see a directory prefix -- that is the fact, not the bug");
  assert.deepEqual(declaredRegionFiles(REGION_IS_A_DIRECTORY, { rootFiles: new Set<string>() }), ["docs/"],
    "the declared reader can, since #941");
}

function assertSubjectAndContentionReadSeparately(): void {
  const facts = subjectAndRegionFacts(REGION_IS_A_DIRECTORY, { run: memoryRows().run, refs: () => [], state: () => "no PR" });
  assertSubjectAndRegionCounts(facts);
}

function assertSubjectAndRegionCounts(facts: ReturnType<typeof subjectAndRegionFacts>): void {
  assert.equal(facts.examined.paths, 0, "the subject half still reads the whole body and finds no source path");
  assert.equal(facts.examined.region, 1,
    "and the contention half reads the DECLARED section -- if these are ever equal again the copies have re-merged");
}

test("#1054: a path named ONLY in the row's prose is not contention", () => {
  const body = `${REGION_IS_A_DIRECTORY}\n\nThe guard also reads \`elsewhere.mjs\`, which is not ours.\n`;
  const { facts, asked } = proseMentionFacts(memoryRows(), body);
  assertProseMentionIgnored(facts, asked);
});

function proseMentionFacts(rows: Rows, body: string) {
  branchWith(rows, "feature", { path: "elsewhere.mjs" });
  const asked: string[] = [];
  const facts = subjectAndRegionFacts(body, {
    run: recordingDiffs(rows.run, asked), refs: () => ["feature"], state: () => "no PR",
    regionFiles: (b: string) => declaredRegionFiles(b, { rootFiles: new Set<string>() }),
  });
  return { facts, asked };
}

function recordingDiffs(run: GitRunner, asked: string[]): GitRunner {
  return (arguments_: string[]) => {
    if (arguments_[0] === "diff") {
      asked.push(arguments_.at(-1)!);
    }
    return run(arguments_);
  };
}

function assertProseMentionIgnored(facts: ReturnType<typeof subjectAndRegionFacts>, asked: string[]): void {
  assert.deepEqual(facts.heldRegions, [], "the prose mention must not become a held region");
  assert.ok(!asked.includes("elsewhere.mjs"),
    "and it must never be ASKED about -- a clear answer about a path it queried would pass this by luck");
}

const GUIDE_REGION = "## Region\n\n```\ndocs/guide.md\n```\n";

/** The paths the walk finds held over `rows` by the branch `feature`, for a `body`, a PR `state` and a `run`. */
function heldBy(rows: Rows, { body = GUIDE_REGION, state = "no PR", run = rows.run }: HeldByOptions = {}): string[] {
  const facts = subjectAndRegionFacts(body, {
    run, refs: () => ["feature"], state: () => state, regionFiles: (b: string) => declaredRegionFiles(b, { rootFiles: new Set<string>() }),
  });
  return facts.heldRegions.map((held) => held.path);
}

test("a declared path that is not on main is not searched for holders", () => {
  const rows = memoryRows();
  branchWith(rows, "feature", { path: "docs/new.md" });
  assert.deepEqual(heldBy(rows, { body: "## Region\n\n```\ndocs/new.md\n```\n" }), []);
});

test("a branch whose change already landed on main under another commit holds nothing", () => {
  const rows = memoryRows();
  branchWith(rows, "feature", { path: "docs/guide.md" });
  commitTo(rows, "docs/guide.md", "changed\n");
  rows.publish();
  assert.deepEqual(heldBy(rows), []);
});

test("a branch that is only behind main holds nothing", () => {
  const rows = memoryRows();
  branchWith(rows, "feature", { path: "elsewhere.mjs" });
  commitTo(rows, "docs/guide.md", "main moved on\n");
  rows.publish();
  assert.deepEqual(heldBy(rows), []);
});

test("a branch whose PR is merged holds nothing, and one whose PR is open holds", () => {
  const rows = memoryRows();
  branchWith(rows, "feature", { path: "docs/guide.md" });
  assert.deepEqual(heldBy(rows, { state: "PR #1 MERGED" }), []);
  assert.deepEqual(heldBy(rows, { state: "PR #1 OPEN" }), ["docs/guide.md"]);
});

test("a diff git cannot make does not hold a path", () => {
  const rows = memoryRows();
  branchWith(rows, "feature", { path: "docs/guide.md" });
  const run = (arguments_: string[]) => {
    if (arguments_[0] === "diff") throw new Error("fatal: bad revision");
    return rows.run(arguments_);
  };
  assert.deepEqual(heldBy(rows, { run }), []);
});

test("a symbol only the checked-out commit holds is not on main", () => {
  const rows = memoryRows();
  commitTo(rows, "local.mjs", "export const onlyLocal = true;\n");
  assert.equal(symbolOnMain("onlyLocal", { run: rows.run }), false);
});

/** A git runner that fails with exit status 128, as a revision that cannot be read does. */
const unreadable = () => { throw Object.assign(new Error("fatal: bad revision"), { status: 128 }); };

test("a main that cannot be searched throws, and never reads as the symbol absent", () => {
  assert.throws(() => symbolOnMain("anySymbol", { run: unreadable }), /bad revision/);
});

test("a symbol missing from main names each branch that carries it, with the injected PR state", () => {
  const rows = memoryRows();
  branchWith(rows, "first", { path: "first.mjs", text: "export const notYetLanded = 1;\n" });
  branchWith(rows, "second", { path: "second.mjs", text: "export const notYetLanded = 2;\n" });
  const facts = subjectAndRegionFacts("About `notYetLanded`.\n", { run: rows.run, refs: () => ["first", "second"], state: (ref) => `state of ${ref}` });
  assert.deepEqual(facts.subjectsMissing, [{ name: "notYetLanded", refs: ["first (state of first)", "second (state of second)"] }]);
});

test("a branch that cannot be searched throws, and never reads as not carrying the symbol", () => {
  const rows = memoryRows();
  assert.throws(() => refsCarryingSymbol("anySymbol", ["nothing"], { run: rows.run }), /exit 128/);
});
