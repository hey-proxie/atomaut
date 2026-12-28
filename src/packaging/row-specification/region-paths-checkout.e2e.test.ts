/**
 * The end-to-end half of `region-paths-checkout.test.ts`: git really is run in the checkout it is asked about.
 *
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
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";

import { type GitSandbox, withGitSandbox } from "../../lib/git/git-sandbox.ts";
import { trackedTopLevelDirectories } from "../../specs/region-paths.ts";
import type { WorkingDirectoryRead } from "./region-paths-checkout.types.ts";

/**
 * #1400: this file's git sandboxes are made in a directory of its own, and the `after` removes it. The run's private TMPDIR (`private-temporary.ts`) is
 * then never asked to remove anything this file made: a sandbox left behind here (CI named one, `region-paths-checkout.test.ts left 1 in its
 * TMPDIR`, on 2026-10-11 and 2026-10-13) is removed by this file's own cleanup. The run's TMPDIR is put back first; nothing outside `temporaries.own` is touched.
 */
const temporaries = { run: undefined as string | undefined, own: "" };
before(() => {
  temporaries.run = process.env.TMPDIR;
  temporaries.own = mkdtempSync(join(tmpdir(), "region-paths-checkout-"));
  process.env.TMPDIR = temporaries.own;
});
after(() => {
  if (temporaries.run === undefined) delete process.env.TMPDIR;
  else process.env.TMPDIR = temporaries.run;
  rmSync(temporaries.own, { recursive: true, force: true });
});

/** Commit `files` (paths with a directory) into `box`. */
function seed(box: GitSandbox, files: string[]): void {
  for (const file of files) {
    mkdirSync(dirname(join(box.dir, file)), { recursive: true });
    writeFileSync(join(box.dir, file), "x\n");
  }
  box.run(["add", "."]);
  box.commit("seed");
}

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

test("contract: git lists the directories of the checkout asked about, from another repository, and refuses a directory that is none", () => {
  withGitSandbox((tool) => withGitSandbox((project) => {
    seed(tool, TOOL_FILES);
    seed(project, PROJECT_FILES);
    assert.deepEqual(inDirectory(tool.dir, () => trackedTopLevelDirectories({ checkout: project.dir })), ["onlyProject", "packages", "scripts"]);
  }));
  assert.throws(() => trackedTopLevelDirectories({ checkout: temporaries.own }), /not a git repository/);
});

test("#1400 CONTROL: this file's git sandboxes are made in the directory the file owns, so its `after` removes them", () => {
  withGitSandbox((box) => {
    assert.equal(dirname(box.dir), realpathSync(temporaries.own), "the sandbox sits in the file's own directory, not the run's private TMPDIR");
  });
});
