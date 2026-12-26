// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/**
 * `update-tool` against real clones of a real upstream. Nothing here reaches the network or a real `gh`: every git command runs in a disposable repository that `withGitSandbox` builds.
 */
import type { UpstreamBody } from "./host-tool-install.types.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { updateTool } from "../../update-tool-program.ts";
import { sandboxGitEnvironment, withGitSandbox, type GitSandbox } from "../../lib/git/git-sandbox.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";

/**
 * git in a directory, with every `GIT_*` variable stripped so a leaked one cannot reach a real repository.
 * @param directory the directory git runs in
 */
const gitAt = (directory: string) => (arguments_: string[]) => execFileSync("git", arguments_, { cwd: directory, env: sandboxGitEnvironment(), encoding: "utf8" });

/**
 * An upstream on `main` with one commit and two clones of it (the tool and a project's checkout), each at that commit.
 * @param function_ the test body, given the upstream runner, the commit helper, both clone paths and `gitAt`
 */
function withUpstreamAndClones<T>(function_: UpstreamBody<T>): T {
  return withGitSandbox((sandbox) => {
    const scratch = realpathSync(temporaryDirectory("a11y-update-tool-"));
    return function_(cloneUpstreamInto(sandbox, scratch));
  });
}

function cloneUpstreamInto(sandbox: GitSandbox, scratch: string) {
  sandbox.run(["symbolic-ref", "HEAD", "refs/heads/main"]);
  const commit = (name: string) => commitFile(sandbox, name);
  commit("first");
  const tool = join(scratch, "tool");
  const project = join(scratch, "project");
  for (const clone of [tool, project]) execFileSync("git", ["clone", "-q", sandbox.dir, clone], { env: sandboxGitEnvironment(), encoding: "utf8" });
  return { upstream: sandbox.run, commit, tool, project, at: gitAt };
}

function commitFile(sandbox: GitSandbox, name: string) {
  writeFileSync(join(sandbox.dir, "file.txt"), `${name}\n`);
  sandbox.run(["add", "file.txt"]);
  sandbox.commit(name);
  return sandbox.run(["rev-parse", "HEAD"]).trim();
}

test("#2793: `update-tool` REFUSES a tree with a modified tracked file, naming it, and moves nothing", () => {
  withUpstreamAndClones(({ commit, tool, at }) => {
    const first = at(tool)(["rev-parse", "HEAD"]).trim();
    commit("second");
    writeFileSync(join(tool, "file.txt"), "edited by hand\n");
    assert.match(at(tool)(["status", "--porcelain"]), /file\.txt/, "POSITIVE CONTROL: the fixture is dirty BEFORE it is refused");
    assert.throws(() => updateTool(tool, { run: at(tool) }), /uncommitted changes[\s\S]*file\.txt/);
    assert.equal(at(tool)(["rev-parse", "HEAD"]).trim(), first, "HEAD did not move");
    assert.equal(readFileSync(join(tool, "file.txt"), "utf8"), "edited by hand\n", "and the edit was neither stashed nor reset");
  });
});

test("#2793: `update-tool` REFUSES a linked worktree, which detaching would take off its branch", () => {
  withUpstreamAndClones(({ tool, at }) => {
    const linked = `${tool}-linked`;
    at(tool)(["worktree", "add", "-q", "-b", "elsewhere", linked]);
    assert.throws(() => updateTool(linked, { run: at(linked) }), /not a primary checkout/);
    assert.equal(at(linked)(["rev-parse", "--abbrev-ref", "HEAD"]).trim(), "elsewhere", "the worktree is still on its branch");
    rmSync(linked, { recursive: true, force: true });
  });
});
