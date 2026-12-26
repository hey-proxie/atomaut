// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every command here is `git`, in a throwaway repository this test creates and deletes.
/**
 * THE CONTRACT OF THE IN-MEMORY GIT for a tree's files: status, ignoring, cleaning, `diff --stat`, tags and their checkout. `claim-git-contract.test.support.ts` runs the list against real git and the in-memory one.
 */
import { join } from "node:path";
import { test } from "node:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { assertAsGit, gone } from "./claim-git-contract.test.support.ts";
import type { Step } from "./claim-git-contract.test.support.types.ts";

const excluding: Step = {
  named: "excluded",
  happens: ({ root }) => {
    mkdirSync(join(root, "checkout", ".git", "info"), { recursive: true });
    writeFileSync(join(root, "checkout", ".git", "info", "exclude"), "ignored.txt\n", { flag: "a" });
  },
};

const STEPS: Step[] = [
  ["tag", "v1"],
  ["update-ref", "refs/agent-org/kept", "HEAD"],
  ["for-each-ref", "refs/agent-org/kept"],
  ["remote", "add", "second", "https://example.invalid/owner/repo.git"],
  ["log", "-1", "--format=%ct", "HEAD"],
  excluding,
  ["check-ignore", "--quiet", "ignored.txt"],
  ["check-ignore", "--quiet", "kept.txt"],
  { write: "ignored.txt", text: "x\n" }, { write: "new/one.txt", text: "x\n" }, { write: "b.txt", text: "x\n" }, { write: "f.txt", text: "two\n" },
  ["status", "--porcelain"],
  ["status", "--porcelain", "-z"],
  ["clean", "-fdq"],
  ["add", "-A"],
  ["commit", "--quiet", "-m", "two"],
  ["diff", "--stat", "v1..HEAD"],
  ["rev-parse", "--verify", "--quiet", "refs/tags/v1^{commit}"],
  ["cat-file", "-e", "HEAD^{commit}"],
  ["switch", "--quiet", "v1"],
  ["checkout", "--quiet", "v1"],
  ["rev-parse", "--abbrev-ref", "HEAD"],
  gone("f.txt"),
  ["status", "--porcelain"],
];

test("the in-memory git reads a tree's files and tags as git does", () => assertAsGit(STEPS));
