// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/**
 * `update-tool` against real clones of a real upstream. Nothing here reaches the network or a real `gh`: every git command runs in disposable repositories under this file's temporary directory.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { updateTool } from "../../update-tool-program.ts";
import { sandboxGitEnvironment } from "../../lib/git/git-sandbox.ts";
import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";

/**
 * git in a directory, with every `GIT_*` variable stripped so a leaked one cannot reach a real repository.
 * @param directory the directory git runs in
 */
const gitAt = (directory: string) => (arguments_: string[]) => execFileSync("git", arguments_, { cwd: directory, env: sandboxGitEnvironment(), encoding: "utf8" });

/** One upstream and its two clones for the file, at `first` with `second` pushed upstream since: each case dirties or branches a clone of its own. */
const SCRATCH = realpathSync(temporaryDirectoryForFile("a11y-update-tool-"));

const clonesBehindUpstream = (() => {
  let built: ReturnType<typeof cloneUpstream> | undefined;
  return () => (built ??= cloneUpstream(SCRATCH));
})();

/**
 * An upstream and its clones `tool` and `project` under `scratch`.
 * @param scratch an empty directory
 */
function cloneUpstream(scratch: string) {
  const upstream = join(scratch, "upstream");
  const tool = join(scratch, "tool");
  const project = join(scratch, "project");
  execFileSync("git", ["init", "-q", "-b", "main", upstream], { env: sandboxGitEnvironment() });
  commitFile(upstream, "first");
  for (const clone of [tool, project]) execFileSync("git", ["clone", "-q", upstream, clone], { env: sandboxGitEnvironment(), encoding: "utf8" });
  commitFile(upstream, "second");
  return { tool, project, at: gitAt };
}

/**
 * Commits `file.txt` holding `name` to the repository at `directory`.
 * @param directory the repository
 * @param name the commit's subject and the file's line
 */
function commitFile(directory: string, name: string) {
  writeFileSync(join(directory, "file.txt"), `${name}\n`);
  gitAt(directory)(["add", "file.txt"]);
  gitAt(directory)(["-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "-m", name]);
}

test("#2793: `update-tool` REFUSES a tree with a modified tracked file, naming it, and moves nothing", () => {
  const { tool, at } = clonesBehindUpstream();
  const first = at(tool)(["rev-parse", "HEAD"]).trim();
  writeFileSync(join(tool, "file.txt"), "edited by hand\n");
  assert.match(at(tool)(["status", "--porcelain"]), /file\.txt/, "POSITIVE CONTROL: the fixture is dirty BEFORE it is refused");
  assert.throws(() => updateTool(tool, { run: at(tool) }), /uncommitted changes[\s\S]*file\.txt/);
  assert.equal(at(tool)(["rev-parse", "HEAD"]).trim(), first, "HEAD did not move");
  assert.equal(readFileSync(join(tool, "file.txt"), "utf8"), "edited by hand\n", "and the edit was neither stashed nor reset");
});

test("#2793: `update-tool` REFUSES a linked worktree, which detaching would take off its branch", () => {
  const { project, at } = clonesBehindUpstream();
  const linked = `${project}-linked`;
  at(project)(["worktree", "add", "-q", "-b", "elsewhere", linked]);
  assert.throws(() => updateTool(linked, { run: at(linked) }), /not a primary checkout/);
  assert.equal(at(linked)(["rev-parse", "--abbrev-ref", "HEAD"]).trim(), "elsewhere", "the worktree is still on its branch");
  rmSync(linked, { recursive: true, force: true });
});
