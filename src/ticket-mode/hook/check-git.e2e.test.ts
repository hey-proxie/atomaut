// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- runs `git` over repositories this file makes in temporary directories; nothing reaches `gh`, `herdr` or the network
/** THE CONTRACT of the check gate's git: one list of cases, run on real git and on the stand-in the unit tests use. Then the hook over real git, once. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gitOutput, writeStamp } from "../../lib/test-runs/check-stamp.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { main } from "../hook.ts";
import { cliCheckGit } from "./check-gate.ts";
import { memoryCheckGit } from "./check-git-memory.test.support.ts";
import type { World, WorldMaker, WorldCase } from "./check-git.e2e.types.ts";

/** A folder whose name starts with `prefix`, by its real path, which is what git answers with. */
const folder = (prefix: string): string => realpathSync(temporaryDirectory(prefix));

function realRepository(): string {
  const root = folder("check-git-repo-");
  gitOutput(root, ["init", "-q", "-b", "main"]);
  writeFileSync(join(root, "a.txt"), "one\n");
  realCommit(root);
  return root;
}

function realCommit(root: string): void {
  gitOutput(root, ["add", "-A"]);
  gitOutput(root, ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "--allow-empty", "-m", "c"]);
}

function memoryWorld(): World {
  const { git, commit } = memoryCheckGit();
  const repository = () => {
    const root = folder("check-git-memory-");
    writeFileSync(join(root, "a.txt"), "one\n");
    commit(root);
    return root;
  };
  return { git, repository, commit };
}

const WORLDS: Record<string, WorldMaker> = { "real git": () => ({ git: cliCheckGit, repository: realRepository, commit: realCommit }), "the stand-in": memoryWorld };

/** The one list of cases, each run on both. */
const CASES: Record<string, WorldCase> = {
  "the root of a repository is the same from the root and from a folder inside it": ({ git, repository }) => {
    const root = repository();
    mkdirSync(join(root, "a", "b"), { recursive: true });
    assert.equal(git.rootOf(root), root);
    assert.equal(git.rootOf(join(root, "a", "b")), root);
  },
  "a folder in no repository has no root, and the answer is a throw that says why": ({ git }) => {
    assert.throws(() => git.rootOf(folder("check-git-plain-")), /git rev-parse --show-toplevel failed: .*not a git repository/s);
  },
  "a folder that does not exist has no root, though its parent is a repository": ({ git, repository }) => {
    const root = repository();
    assert.throws(() => git.rootOf(join(root, "$WORKTREE")), /git rev-parse --show-toplevel failed/);
  },
  "HEAD's tree is kept by a commit that changes nothing and changed by one that does": ({ git, repository, commit }) => {
    const root = repository();
    const first = git.headTreeOf(root);
    assert.match(first, /^[0-9a-f]{40}$/);
    commit(root);
    assert.equal(git.headTreeOf(root), first, "a tree and not a commit");
    writeFileSync(join(root, "b.txt"), "two\n");
    commit(root);
    assert.notEqual(git.headTreeOf(root), first);
  },
};

for (const [world, make] of Object.entries(WORLDS)) {
  for (const [name, assertCase] of Object.entries(CASES)) test(`${world}: ${name}`, () => assertCase(make()));
}

test("the hook over real git: a push is held with no stamp, let through once the stamp names HEAD's tree, and held again after another commit", () => {
  const root = realRepository();
  writeFileSync(join(root, "package.json"), JSON.stringify({ scripts: { "check:changed": "true" } }));
  writeFileSync(join(root, ".gitignore"), "node_modules/\n");
  realCommit(root);
  const push = () => main(JSON.stringify({ tool_name: "Bash", tool_input: { command: "git push -u origin b" }, cwd: root }), ["pre-tool-use", temporaryDirectory("check-git-ticket-")]);
  assert.match(push().say.join("\n"), /\(no stamp\)/);
  writeStamp(root, cliCheckGit.headTreeOf(root));
  assert.equal(push().code, 0);
  writeFileSync(join(root, "new.ts"), "export {};\n");
  realCommit(root);
  assert.equal(push().code, 2);
  assert.match(push().say.join("\n"), /it last passed on another tree/);
});
