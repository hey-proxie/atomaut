// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every source is an injected fixture; `aggregate` is a pure function and calls no `gh`
/** The reading of the log as run, on a real merge, is in `merge-paths.e2e.test.ts`; this file starts no program. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseMergePaths } from "../trace.ts";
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
