/**
 * #3366: `trackedTopLevelDirectories()` ASKS ABOUT THE PROJECT, WHICHEVER DIRECTORY THE PROCESS IS IN. It ran `git ls-files` with no `cwd`, and the
 * tick's `WorkingDirectory` is the TOOL's checkout, so a Region path such as `packages/...` was not recognised as a path (`pathInProse`) and
 * the gate's claim/blocked decisions were made on a Region that declared less than it said. The effect on those decisions was not measured.
 *
 *   (1) BEHAVIOUR -- the process is in repository A (the tool) and `HOME_CHECKOUT` stands for repository B (the project): B's top-level
 *       directories come back and none only A has.
 *   (2) THE DEFAULT is the project's `HOME_CHECKOUT`, which is what the tick's call sites rely on (they pass nothing).
 *   (3) CONTROLS -- the answer is per checkout (a second checkout is not served from the first one's cache), and a Region path in B's
 *       directory is recognised from A. The positive control that the census marker notices the remedy is in
 *       `git-reads-name-their-checkout.test.ts`.
 */
import assert from "node:assert/strict";
import { realpathSync } from "node:fs";
import { test } from "node:test";

import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { HOME_CHECKOUT } from "../../project/project-config.ts";
import { regionPathsFromBody, standInTrackedListing, trackedTopLevelDirectories } from "../../specs/region-paths.ts";
import type { CheckoutHolding, WorkingDirectoryRead } from "./region-paths-checkout.types.ts";

/** Run `body` with the process working directory in `directory`, restored after. */
function inDirectory<T>(directory: string, body: WorkingDirectoryRead<T>): T {
  const before = enterDirectory(directory);
  try { return body(); } finally { process.chdir(before); }
}

function enterDirectory(directory: string): string {
  const previous = process.cwd();
  process.chdir(directory);
  return previous;
}

const TOOL_FILES = ["src/a.mjs", "host/b.json", "onlyTool/c.txt"];
const PROJECT_FILES = ["packages/lab/d.ts", "scripts/e.mjs", "onlyProject/f.txt"];

/** What `git ls-files` prints in each checkout the stand-in knows. It throws for any other, so a question about an unexpected directory is never answered. */
const listings = new Map<string, readonly string[]>([[HOME_CHECKOUT, PROJECT_FILES]]);
standInTrackedListing((checkout) => {
  const files = listings.get(checkout);
  if (files === undefined) throw new Error(`fatal: not a git repository: ${checkout}`);
  return files.map((file) => `${file}\n`).join("");
});

/** A directory of its own that the stand-in lists as holding `files`. */
function checkoutHolding(files: readonly string[]): CheckoutHolding {
  const directory = realpathSync(temporaryDirectoryForFile("region-paths-unit-"));
  listings.set(directory, files);
  return { dir: directory };
}

test("#3366 (1) BEHAVIOUR: the process is in the TOOL's repository and `trackedTopLevelDirs` lists the PROJECT's directories", () => {
  const [tool, project] = [checkoutHolding(TOOL_FILES), checkoutHolding(PROJECT_FILES)];
  const directories = inDirectory(tool.dir, () => trackedTopLevelDirectories({ checkout: project.dir }));
  assert.deepEqual(directories, ["onlyProject", "packages", "scripts"]);
  assert.deepEqual(directories.filter((d) => ["src", "host", "onlyTool"].includes(d)), [], "no directory only the tool has");
});

test("#3366 (3) CONTROL: the answer is per checkout -- asking about the tool afterwards is not served from the project's cache", () => {
  const [tool, project] = [checkoutHolding(TOOL_FILES), checkoutHolding(PROJECT_FILES)];
  assert.deepEqual(trackedTopLevelDirectories({ checkout: project.dir }), ["onlyProject", "packages", "scripts"]);
  assert.deepEqual(trackedTopLevelDirectories({ checkout: tool.dir }), ["host", "onlyTool", "src"]);
  assert.equal(trackedTopLevelDirectories({ checkout: project.dir }), trackedTopLevelDirectories({ checkout: project.dir }), "memoised: the same array twice");
});

test("#3366 (2) THE DEFAULT is `HOME_CHECKOUT`, from whichever directory the process is in", () => {
  const elsewhere = checkoutHolding(TOOL_FILES);
  const fromElsewhere = inDirectory(elsewhere.dir, () => trackedTopLevelDirectories());
  assert.deepEqual(fromElsewhere, trackedTopLevelDirectories({ checkout: HOME_CHECKOUT }));
  assert.deepEqual(fromElsewhere.filter((d) => d === "onlyTool"), [], "not the directory the process stood in");
  assert.ok(fromElsewhere.length > 0, "positive control: the project has tracked directories, so the comparison above compared something");
});

test("#3366 (3) CONTROL: a Region path in a directory only the project has is recognised from the tool's directory", () => {
  const tool = checkoutHolding(TOOL_FILES);
  const topDirectory = trackedTopLevelDirectories({ checkout: HOME_CHECKOUT })[0];
  assert.ok(topDirectory, "the project has a top-level directory to name");
  const found = inDirectory(tool.dir, () => regionPathsFromBody(`Region: \`${topDirectory}/x.mjs\``));
  assert.deepEqual(found, [`${topDirectory}/x.mjs`]);

});
