/**
 * The two questions the fixture's stand-in git answers, put to the real git: the unit tests of this folder start no program and rest on these answers.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { test } from "node:test";

import { acceptanceTree } from "../../acceptance-commands/suite-and-checkout-commands/acceptance-command-runner.ts";
import { sandboxGitEnvironment } from "../../lib/git/git-sandbox.ts";
import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { fixtureGit, fixtureProjectFiles, writeProject } from "./acceptance-commands-fixture.ts";

const root = realpathSync(temporaryDirectoryForFile("acceptance-project-e2e-"));
writeProject(root, fixtureProjectFiles());
const git = (commandArguments: string[]) => execFileSync("git", commandArguments, { cwd: root, env: sandboxGitEnvironment(), encoding: "utf8" });
git(["init", "-q"]);
git(["add", "-A"]);

const standInSays = (commandArguments: string[]) => fixtureGit(root)({ file: "git", args: commandArguments, env: {}, cwd: root, input: "" })?.stdout;

test("the stand-in lists the files the real index of the fixture project holds", () => {
  assert.equal(standInSays(["ls-files"]), git(["ls-files"]));
});

test("the stand-in names the fixture project's own checkout as the real git does", () => {
  assert.deepEqual(acceptanceTree(root), { worktree: root, primary: root });
  assert.equal(standInSays(["rev-parse"]), git(["rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir"]));
});
