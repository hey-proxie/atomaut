// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- git runs in one disposable repository `withGitSandbox` builds; nothing reaches the network or `gh`.
/**
 * ONE LIST OF CASES, RUN AGAINST REAL GIT AND AGAINST THE IN-MEMORY ONE that `tick-survives-a-renamed-program.test.ts` is driven by, so the stand-in cannot drift; and the incident once with real git.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { programsLostByMove, updateTool } from "../../update-tool-program.ts";
import { sandboxGitEnvironment, withGitSandbox, type GitSandbox } from "../../lib/git/git-sandbox.ts";
import { memoryToolGit } from "../titles-git-memory/update-tool-git-memory.test.support.ts";
import type { ToolGit } from "../titles-git-memory/update-tool-git-memory.test.support.types.ts";

const OLD_FILES = ["src/bin.mjs", "src/work-tick.mjs"];
const NEW_FILES = ["src/bin.mjs", "src/work-tick.ts"];
const UNIT = "a11ign-work-tick.service";

const scratchPrefix = join(tmpdir(), "tool-git-contract-");
const scratch = realpathSync(mkdtempSync(scratchPrefix));
after(() => rmSync(scratch, { recursive: true, force: true }));

const write = (path: string, text: string) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};

/**
 * An upstream with v1.0.0 and, tagged after the clone, v1.0.1 which renames a program: the tool is left detached at v1.0.0 and has not fetched v1.0.1.
 * @param sandbox the upstream
 */
function buildTool(sandbox: GitSandbox): string {
  releaseOld(sandbox);
  const tool = join(scratch, "tool");
  execFileSync("git", ["clone", "-q", sandbox.dir, tool], { env: sandboxGitEnvironment(), encoding: "utf8" });
  gitAt(tool)(["checkout", "--detach", "refs/tags/v1.0.0", "--quiet"]);
  sandbox.run(["mv", "src/work-tick.mjs", "src/work-tick.ts"]);
  sandbox.commit("the release under test");
  sandbox.run(["tag", "v1.0.1"]);
  return tool;
}

function releaseOld(sandbox: GitSandbox): void {
  sandbox.run(["symbolic-ref", "HEAD", "refs/heads/main"]);
  for (const file of OLD_FILES) write(join(sandbox.dir, file), `// ${file}\n`);
  sandbox.run(["add", "."]);
  sandbox.commit("old programs");
  sandbox.run(["tag", "v1.0.0"]);
}

const gitAt = (directory: string): ToolGit => (arguments_) => execFileSync("git", arguments_, { cwd: directory, env: sandboxGitEnvironment(), encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });

const memory = () => memoryToolGit({ releases: { "v1.0.0": OLD_FILES, "v1.0.1": NEW_FILES }, fetched: ["v1.0.0"], head: "v1.0.0" });

const HOLDERS = (tool: string) => [{ holder: UNIT, text: `[Service]\nWorkingDirectory=${tool}\nExecStart=/usr/bin/node src/work-tick.mjs\n` }];

/**
 * The questions `update-tool.ts` asks, in the order one run asks them, with each answer in a form that does not depend on commit ids.
 * @param git the git under test
 */
function answersOf(git: ToolGit) {
  const head = () => git(["rev-parse", "HEAD"]).trim();
  const before = { tags: git(["tag", "--list"]), head: head(), clean: git(["status", "--porcelain", "--untracked-files=no"]) };
  assert.throws(() => git(["rev-parse", "refs/tags/v1.0.1"]), "a tag not fetched is unknown, not empty");
  git(["fetch", "--force", "--tags", "--quiet", "origin"]);
  const fetchedTags = git(["tag", "--list"]);
  const target = git(["rev-parse", "refs/tags/v1.0.1"]).trim();
  const files = [git(["ls-tree", "-r", "--name-only", "HEAD"]), git(["ls-tree", "-r", "--name-only", "refs/tags/v1.0.1"])];
  const declared = git(["ls-tree", "--name-only", "refs/tags/v1.0.1", "--", "package.json"]);
  git(["checkout", "--detach", "refs/tags/v1.0.1", "--quiet"]);
  return { tags: before.tags, clean: before.clean, fetchedTags, files, declared, moved: before.head !== target, arrived: head() === target };
}

test("#4392 contract: the stand-in answers each question of one update as git does", () => {
  withGitSandbox((sandbox) => {
    const tool = buildTool(sandbox);
    incidentWithRealGit(sandbox.dir);
    assert.deepEqual(answersOf(memory()), answersOf(gitAt(tool)));
    modifiedIsSaid(tool);
  });
});

/**
 * The incident on the real checkout, which leaves it where it was: a held move changes nothing but the tags it fetched.
 * @param origin the upstream a second checkout is cloned from
 */
function incidentWithRealGit(origin: string): void {
  const probe = join(scratch, "probe");
  execFileSync("git", ["clone", "-q", origin, probe], { env: sandboxGitEnvironment() });
  const git = gitAt(probe);
  git(["checkout", "--detach", "refs/tags/v1.0.0", "--quiet"]);
  const said = updateTool(probe, { run: git, toolVersion: "latest", lostByMove: (tag) => programsLostByMove({ tag, root: probe, run: git, holders: HOLDERS(probe) }) });
  assert.match(said, /HELD .*NOT moved to v1\.0\.1.*host-install-pending/);
}

function modifiedIsSaid(tool: string): void {
  write(join(tool, "src/bin.mjs"), "// edited\n");
  const modified = memoryToolGit({ releases: {}, fetched: [], head: "v1.0.1", modified: [" M src/bin.mjs"] });
  const asked = ["status", "--porcelain", "--untracked-files=no"];
  assert.equal(modified(asked), gitAt(tool)(asked));
}
