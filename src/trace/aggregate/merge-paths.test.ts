// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every source is an injected fixture; `aggregate` is a pure function and calls no `gh`
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { parseMergePaths, readMergePaths } from "../trace.ts";
import { ROW_REPO } from "./aggregate-fixture.ts";

test("parseMergePaths: the paths of each `Merge pull request #n` commit or squash commit ending `(#n)`, and nothing of a commit that names no pull request", () => {
  const text = ["@@\tsha3957\tMerge pull request #3957 from a11ign/agent/x", "", ".agent-org/roles/liaison.md", "packages/guards/a.test.ts", "@@\tsha0\tA direct commit", "", "docs/x.md", "@@\tsha265\tfix(#254): a squash-merged pull request (#265)", "", "src/y.mjs", "@@\tsha3954\tMerge pull request #3954 from a11ign/agent/y", "", ".github/workflows/release.yml"].join("\n");
  const paths = parseMergePaths(text, ROW_REPO);
  assert.deepEqual([...paths], [[`${ROW_REPO}#3957`, [".agent-org/roles/liaison.md", "packages/guards/a.test.ts"]], [`${ROW_REPO}#265`, ["src/y.mjs"]], [`${ROW_REPO}#3954`, [".github/workflows/release.yml"]]]);
});

test("parseMergePaths: a merge commit repeated once per parent keeps its FIRST section, the first parent's, and a later parent's diff replaces nothing (reviewer-agent-org-350)", () => {
  const text = ["@@\tsha7\tMerge pull request #7 from a11ign/agent/x", "", "packages/agent-org/keep.mjs", "@@\tsha7\tMerge pull request #7 from a11ign/agent/x", "", "docs/unrelated.md", "@@\tsha8\tMerge pull request #8 from a11ign/agent/y", "", "docs/y.md"].join("\n");
  assert.deepEqual([...parseMergePaths(text, ROW_REPO)], [[`${ROW_REPO}#7`, ["packages/agent-org/keep.mjs"]], [`${ROW_REPO}#8`, ["docs/y.md"]]]);
});

test("readMergePaths: the command as run, on a real merge whose first parent holds an unrelated change, reads the pull request's own paths and not the first parent's other work", () => {
  const checkout = mkdtempSync(join(tmpdir(), "merge-paths-"));
  try {
    mergeBesideOtherWork(checkout);
    assertReadsOnlyThePullRequest(checkout);
  } finally { rmSync(checkout, { recursive: true, force: true }); }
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
  assert.deepEqual([...paths], [[`${ROW_REPO}#7`, ["packages/agent-org/keep.mjs"]]]);
  assert.equal(readMergePaths({ checkout: join(checkout, "absent"), rowRepo: ROW_REPO, since: 0 }).paths.size, 0);
}
