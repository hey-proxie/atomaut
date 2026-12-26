// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- real git in a temporary directory this file makes; nothing reaches a network remote
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { readMergePaths } from "../trace.ts";
import { ROW_REPO } from "./aggregate-fixture.ts";

test("readMergePaths: the command as run, on a real merge whose first parent holds an unrelated change, reads the pull request's own paths and not the first parent's other work", () => {
  const checkout = temporaryDirectory("merge-paths-");
  mergeBesideOtherWork(checkout);
  assertReadsOnlyThePullRequest(checkout);
});

function mergeBesideOtherWork(checkout: string) {
  const git = (...commandArguments: string[]) => execFileSync("git", ["-C", checkout, "-c", "user.email=a@b", "-c", "user.name=n", "-c", "commit.gpgsign=false", ...commandArguments], { env: sandboxGitEnvironment(), stdio: ["ignore", "pipe", "pipe"] });
  const commitFile = (path: string, message: string) => { mkdirSync(join(checkout, path, ".."), { recursive: true }); writeFileSync(join(checkout, path), message); git("add", "."); git("commit", "-qm", message); };
  git("init", "-q", "-b", "main");
  commitFile("README", "base");
  git("checkout", "-qb", "pr");
  commitFile("packages/agent-org/keep.mjs", "the pull request");
  git("checkout", "-q", "main");
  commitFile("docs/unrelated.md", "other work on main");
  git("merge", "-q", "--no-ff", "pr", "-m", "Merge pull request #7 from a11ign/agent/x");
  git("update-ref", "refs/remotes/origin/main", "main");
}

function assertReadsOnlyThePullRequest(checkout: string) {
  const { paths, note } = readMergePaths({ checkout, rowRepo: ROW_REPO, since: 0 });
  assert.equal(note, null);
  assert.equal(paths.size, 1, "one merge is read: a wrong checkout has thousands, and the difference of those fills the memory");
  assert.deepEqual([...paths], [[`${ROW_REPO}#7`, ["packages/agent-org/keep.mjs"]]]);
  assert.equal(readMergePaths({ checkout: join(checkout, "absent"), rowRepo: ROW_REPO, since: 0 }).paths.size, 0);
}
