// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- git runs in a disposable repository `withGitSandbox` builds, and the listener is started with a throwaway home; nothing reaches the network or `gh`.
/**
 * What of `update-tool.ts` only real programs can show.
 * FIRST: the import of `PROJECT_ROOT` below makes the tool a project, which `update-tool.ts` resolves at import.
 * The case (7) clone is made before the release tags exist, because a clone taken after them copies every tag.
 */
import { PROJECT_ROOT } from "./packaging/host-units-project.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { updateTool } from "./update-tool.ts";
import { liveToolVersion } from "./lib/tool-version.ts";
import { withGitSandbox, type GitSandbox } from "./lib/git-sandbox.ts";
import { realWorld, runNodeScript } from "./install/update/release-world-real.ts";

/**
 * git in the directory `dir`, every `GIT_*` variable stripped. Real git is used, not a fake, because a fake answers any argv and would pass a flag git rejects (exit 129).
 * @param dir the checkout the commands run in
 */
const gitAt = (dir: string) => realWorld().gitIn(dir);

test("#3443 (7): a release commit that is NOT an ancestor of the branch, tagged, is found by a clone that had no tags -- real git", () => {
  withGitSandbox((sandbox) => {
    const scratch = realpathSync(mkdtempSync(join(tmpdir(), "update-tool-3443-clone-")));
    try {
      assertTaglessCloneFindsRelease({ sandbox, scratch });
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  });
});

function assertTaglessCloneFindsRelease({ sandbox, scratch }: { sandbox: GitSandbox; scratch: string }): void {
  cloneBeforeReleases({ sandbox, scratch });
  const found = releasesOnTheClone({ sandbox, scratch });
  assertNewestReleaseFound(found);
  assertRollbackPinsPrevious(found);
}

function cloneBeforeReleases({ sandbox, scratch }: { sandbox: GitSandbox; scratch: string }): void {
  sandbox.run(["symbolic-ref", "HEAD", "refs/heads/main"]);
  sandbox.commit("merge one", ["--allow-empty"]);
  for (const clone of [join(scratch, "tool"), join(scratch, "project")]) realWorld().clone(sandbox.dir, clone);
}

function releasesOnTheClone({ sandbox, scratch }: { sandbox: GitSandbox; scratch: string }) {
  const [tool, project] = [join(scratch, "tool"), join(scratch, "project")];
  const git = gitAt(tool);
  const projectHead = gitAt(project)(["rev-parse", "HEAD"]);
  const nine = releaseOf(sandbox, "v1.2.9");
  const ten = releaseOf(sandbox, "v1.2.10");
  sandbox.commit("merge two, unreleased", ["--allow-empty"]);
  return { tool, project, git, projectHead, nine, ten };
}

function releaseOf(sandbox: GitSandbox, version: string): string {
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

test("#3443: the listener's journal opens with the atomaut version it loaded, and a project with no `messaging` key still prints its OFF line after it", () => {
  const listener = fileURLToPath(new URL("./messaging/listen.ts", import.meta.url));
  const ran = runNodeScript(listener, { cwd: PROJECT_ROOT, env: { ...process.env, HOME: realpathSync(tmpdir()) } });
  assert.equal(ran.status, 0, `${ran.stdout}${ran.stderr}`);
  const [first, second] = ran.stdout.split("\n");
  assert.match(first, /^atomaut (v\d+\.\d+\.\d+|\(at no release tag: \w+\)|\(version unreadable: .+\))$/, "the version is the first line");
  assert.match(second, /^messaging: OFF/, "POSITIVE CONTROL: the listener ran to its own first line after it, so the version line did not replace anything");
});
