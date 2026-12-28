/**
 * THE RECORD OF GIT'S LISTS, ASKED AS THE PRODUCT ASKS IT (`tree-listing.ts`), from plain data: no test here starts a program.
 * `tree-listing.e2e.test.ts` holds the same answers to a real repository.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { compareCodeUnits } from "../lib/code-unit-order.ts";
import { present } from "../lib/present.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { HOME_CHECKOUT } from "../project/project-config.ts";
import { answerListingsFrom, recordedListing } from "../region-paths/recorded-listings.ts";
import { rootFilesOnMain } from "../region-paths/root-file-reading.ts";
import { directoryReservations, slashlessDirectoryEntries, standInTrackedListing, trackedTopLevelDirectories } from "../specs/region-paths.ts";
import { RUN_ROOT_ENV } from "./private-temporary.ts";
import { SPAWN_LIMIT_ENV } from "./test-spawn-count-preload.ts";
import setup, { answerFrom, recordIn } from "./tree-listing.ts";
import type { Listings } from "./tree-listing.types.ts";

/** What the run recorded of the project checkout, asked before any test here replaces the record. */
const fromTheRun = recordedListing(HOME_CHECKOUT, ["ls-files"]);
const directoriesOfTheRun = trackedTopLevelDirectories();

const BLOB = `100644 blob ${"0".repeat(40)}`;
const TRACKED = 'README.md\ndocs/a.md\n"docs/\\303\\251.md"\ndocsite/b.md\nsrc/deep/c.ts\n';
const LISTED: Listings = { "/project": {
  "ls-files": { out: TRACKED },
  "ls-tree origin/main --": { failed: "fatal: Not a valid object name origin/main" },
  "ls-tree HEAD --": { out: `${BLOB}\tREADME.md\n` },
} };

test("the run hands this unit test file the project checkout's listing, and the product reads it", () => {
  assert.equal(typeof fromTheRun, "string");
  const tracked = present(fromTheRun, "the listing the run hands the test").split("\n").filter((line) => line.includes("/")).map((line) => line.split("/", 1)[0]);
  assert.ok(tracked.length > 0, "the fixture project tracks directories");
  assert.deepEqual(directoriesOfTheRun, [...new Set(tracked)].toSorted(compareCodeUnits));
});

test("a directory that was not recorded is left to git", () => {
  const record = answerFrom(LISTED);
  assert.equal(record("/elsewhere", ["ls-files"]), undefined);
  assert.equal(record("/project/docs", ["ls-files"]), undefined);
  assert.equal(record("constructor", ["ls-files"]), undefined);
});

test("a recorded listing is answered as git printed it, and a recorded failure throws", () => {
  const record = answerFrom(LISTED);
  assert.equal(record("/project", ["ls-files"]), TRACKED);
  assert.equal(record("/project", ["ls-tree", "HEAD", "--"]), `${BLOB}\tREADME.md\n`);
  assert.throws(() => record("/project", ["ls-tree", "origin/main", "--"]), /Not a valid object name/);
  assert.equal(record("/project", ["ls-tree", "-z", "HEAD"]), undefined, "a listing that was not recorded");
});

const under = (folder: string) => answerFrom(LISTED)("/project", ["ls-files", "--", folder])?.split("\n").filter(Boolean);

test("`ls-files -- <folder>/` is the recorded lines under that folder, a quoted one included", () => {
  assert.deepEqual(under("docs/"), ["docs/a.md", String.raw`"docs/\303\251.md"`]);
  assert.deepEqual(under("src/deep/"), ["src/deep/c.ts"]);
  assert.deepEqual(under("nowhere/"), []);
});

test("a pathspec git reads as more than a folder's name is left to git", () => {
  const record = answerFrom(LISTED);
  for (const spec of ["docs", "*/", "do?s/", ":(top)docs/", "./docs/", "docs/../", "/docs/", ""]) {
    assert.equal(record("/project", ["ls-files", "--", spec]), undefined, spec);
  }
  assert.equal(record("/project", ["ls-files", "--", "docs/", "src/"]), undefined);
});

test("a run with no record has none to hand out", () => {
  assert.equal(recordIn(undefined), undefined);
  assert.equal(recordIn("/no/such/run"), undefined);
});

test("a run started inside a counted run records nothing, so it adds no program to the file that started it", async () => {
  const runRoot = temporaryDirectory("nested-run-");
  const before = { [RUN_ROOT_ENV]: process.env[RUN_ROOT_ENV], [SPAWN_LIMIT_ENV]: process.env[SPAWN_LIMIT_ENV] };
  Object.assign(process.env, { [RUN_ROOT_ENV]: runRoot, [SPAWN_LIMIT_ENV]: "/the/outer/run" });
  await setup();
  putBack(before);
  assert.equal(recordIn(runRoot), undefined);
});

/** Gives each variable of `before` the value it had, or takes it out. */
function putBack(before: Record<string, string | undefined>): void {
  for (const [name, value] of Object.entries(before)) {
    if (value === undefined) Reflect.deleteProperty(process.env, name);
    else process.env[name] = value;
  }
}

test("the three readers ask the record before git: the root files, the directories and the count beneath one", () => {
  const body = "## Region\n\n```\ndocs/\nsrc/deep\n```\n";
  const plain = { ...LISTED["/project"], "ls-files": { out: "README.md\ndocs/a.md\ndocs/b.md\ndocsite/c.md\nsrc/deep/d.ts\n" } };
  answerListingsFrom(answerFrom({ "/named": plain, [HOME_CHECKOUT]: plain, [process.cwd()]: plain }));
  assert.deepEqual(rootFilesOnMain({ repoRoot: "/named" }), { files: new Set(["README.md"]), source: "HEAD" });
  assert.deepEqual(trackedTopLevelDirectories({ checkout: "/named" }), ["docs", "docsite", "src"]);
  assert.deepEqual(directoryReservations(body), [{ entry: "docs/", files: 1 + 1 }], "docs/ and not docsite/");
  assert.deepEqual(slashlessDirectoryEntries(body), ["src/deep"]);
});

test("a test's own stand-in wins over the record", () => {
  standInTrackedListing(() => "own/a.ts\n");
  assert.deepEqual(trackedTopLevelDirectories({ checkout: "/named" }), ["own"]);
});
