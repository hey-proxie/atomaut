/**
 * What of `update-tool.ts` only real programs can show.
 * FIRST: the import of `host-units-project.ts` below makes the tool a project, which `update-tool.ts` resolves at import.
 * The case (7) clone is made before the release tags exist, because a clone taken after them copies every tag.
 */
import "./packaging/host-units-project.ts";

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { realWorld } from "./install/update/release-world-real.ts";
import { withGitSandbox } from "./lib/git/git-sandbox.ts";
import { inProcess } from "./lib/stand-ins/in-process-command.test.support.ts";
import { temporaryDirectory } from "./lib/temporary-fixture.ts";
import { liveToolVersion } from "./lib/versions/tool-version.ts";
import type { CloneScratch } from "./update-tool.types.ts";
import { moveAndRestart, updateTool } from "./update-tool/update-tool-program.ts";

/**
 * git in the directory `directory`, every `GIT_*` variable stripped. Real git is used, not a fake, because a fake answers any argv and would pass a flag git rejects (exit 129).
 * @param directory the checkout the commands run in
 */
const gitAt = (directory: string) => realWorld().gitIn(directory);

test("#3443 (7): a release commit that is NOT an ancestor of the branch, tagged, is found by a clone that had no tags -- real git", () => {
  withGitSandbox((sandbox) => {
    const made = mkdtempSync(join(tmpdir(), "update-tool-3443-clone-"));
    const scratch = realpathSync(made);
    try {
      assertTaglessCloneFindsRelease({ sandbox, scratch });
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  });
});

function assertTaglessCloneFindsRelease({ sandbox, scratch }: CloneScratch): void {
  cloneBeforeReleases({ sandbox, scratch });
  const found = releasesOnTheClone({ sandbox, scratch });
  assertNewestReleaseFound(found);
  assertRollbackPinsPrevious(found);
}

function cloneBeforeReleases({ sandbox, scratch }: CloneScratch): void {
  sandbox.run(["symbolic-ref", "HEAD", "refs/heads/main"]);
  sandbox.commit("merge one", ["--allow-empty"]);
  for (const clone of [join(scratch, "tool"), join(scratch, "project")]) realWorld().clone(sandbox.dir, clone);
}

function releasesOnTheClone({ sandbox, scratch }: CloneScratch) {
  const [tool, project] = [join(scratch, "tool"), join(scratch, "project")];
  const git = gitAt(tool);
  const projectHead = gitAt(project)(["rev-parse", "HEAD"]);
  const nine = releaseOf(sandbox, "v1.2.9");
  const ten = releaseOf(sandbox, "v1.2.10");
  sandbox.commit("merge two, unreleased", ["--allow-empty"]);
  return { tool, project, git, projectHead, nine, ten };
}

function releaseOf(sandbox: CloneScratch["sandbox"], version: string): string {
  sandbox.run(["checkout", "-q", "--detach", "main"]);
  sandbox.commit(`release ${version}`, ["--allow-empty"]);
  sandbox.run(["tag", version]);
  sandbox.run(["checkout", "-q", "main"]);
  return sandbox.run(["rev-parse", `${version}^{commit}`]).trim();
}

function assertNewestReleaseFound({ tool, git, ten }: ReturnType<typeof releasesOnTheClone>): void {
  git(["fetch", "-q", "origin"]);
  assert.equal(git(["tag", "--list"]).trim(), "", "POSITIVE CONTROL: a plain `git fetch origin` brings no tag down, the release commits being on no branch");
  assert.throws(() => git(["cat-file", "-e", `${ten}^{commit}`]), "and the release commit itself is not in the clone");
  assert.equal(updateTool(tool, { run: git }), `atomaut v1.2.10 (${ten})`);
  assert.equal(git(["rev-parse", "HEAD"]).trim(), ten, "the tool is at the newest release, not at origin/main");
  assert.notEqual(git(["rev-parse", "HEAD"]).trim(), git(["rev-parse", "origin/main"]).trim());
  assert.equal(liveToolVersion(git), "v1.2.10", "and the reader says so from the checkout");
}

function assertRollbackPinsPrevious({ tool, project, git, projectHead, nine }: ReturnType<typeof releasesOnTheClone>): void {
  assert.equal(updateTool(tool, { run: git, toolVersion: "v1.2.9" }), `atomaut v1.2.9 (${nine})`, "pinning the previous tag is the whole rollback");
  assert.equal(git(["rev-parse", "HEAD"]).trim(), nine);
  assert.throws(() => updateTool(tool, { run: git, toolVersion: "v1.2.8" }), /pins v1\.2\.8/);
  assert.equal(git(["rev-parse", "HEAD"]).trim(), nine, "an absent pin moved nothing");
  assert.equal(gitAt(project)(["rev-parse", "HEAD"]), projectHead, "the project checkout beside the tool was never moved");
  assert.equal(gitAt(project)(["tag", "--list"]).trim(), "", "and never fetched from");
}

test("#714: the move asks for the install, and `main` hands it the real one and restarts the units when only node_modules changed", async () => {
  const lacking = await updatedWithoutMoving(toolCheckout());
  assert.deepEqual([...new Set(lacking.events)], ["fresh tree", "checkout", "restart"], "the install is made before the checkout call, and the units restart though HEAD did not change");
  assert.equal(installedDependency(lacking.root), "1.0.0", "the real installer ran pnpm and swapped its node_modules in");
  assert.match(lacking.stdout, /installed dep for v1\.0\.0 into /);
  const again = await updatedWithoutMoving(lacking.root);
  assert.deepEqual(again.events, ["checkout"], "control: with the dependency held, nothing is installed and nothing restarts");
});

/** A checkout of the tool that holds no `node_modules`, in a folder of its own. */
function toolCheckout(): string {
  const root = join(temporaryDirectory("update-tool-main-"), "tool");
  mkdirSync(join(root, ".git"), { recursive: true });
  return root;
}

/**
 * `moveAndRestart` on a checkout already at its release, which declares `dep`: git and the service manager are stand-ins, and the `pnpm` found on the PATH is a script that leaves `dep` installed.
 * @param root the tool's checkout
 */
async function updatedWithoutMoving(root: string) {
  const events: string[] = [];
  const ran = await inProcess(() => moveAndRestart(root, { run: gitAtRelease(events), start: endedWell, exec: () => { events.push("restart"); } }),
    { PATH: pnpmFolder(), npm_execpath: undefined });
  return { ...ran, events, root };
}

const endedWell = () => ({ status: 0, signal: null, stdout: "", stderr: "" });

function gitAtRelease(events: string[]) {
  const answers: Record<string, string> = { "tag": "v1.0.0\n", "rev-parse": "released\n", "ls-tree": "package.json\n", "show": JSON.stringify({ dependencies: { dep: "^1.0.0" } }) };
  return (commandArguments: string[]) => {
    const [command, action] = commandArguments;
    if (command === "checkout") events.push("checkout");
    if (command === "worktree" && action === "add") {
      events.push("fresh tree");
      mkdirSync(commandArguments[3]);
    }
    return answers[command] ?? "";
  };
}

/** A folder whose `pnpm` installs `dep` at 1.0.0 in the directory it is started in. */
function pnpmFolder(): string {
  const folder = temporaryDirectory("update-tool-pnpm-");
  writeFileSync(join(folder, "pnpm"), "#!/bin/sh\n/bin/mkdir -p node_modules/dep\necho '{\"version\":\"1.0.0\"}' > node_modules/dep/package.json\n", { mode: 0o755 });
  return folder;
}

const installedDependency = (root: string): string => JSON.parse(readFileSync(join(root, "node_modules", "dep", "package.json"), "utf8")).version;
