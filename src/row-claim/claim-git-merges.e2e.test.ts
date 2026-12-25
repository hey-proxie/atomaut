// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every command here is `git`, in a throwaway repository this test creates and deletes.
/**
 * THE CONTRACT OF THE IN-MEMORY GIT for merges: fast-forwards, a three-way merge, a conflict and its end. `claim-git-contract.test.support.ts` runs the list against real git and the in-memory one.
 */
import { test } from "node:test";
import { assertAsGit } from "./claim-git-contract.test.support.ts";
import type { Step } from "./claim-git-contract.test.support.types.ts";

/** `side` and `main` each change their own file, then the same one. */
const STEPS: Step[] = [
  ["checkout", "-q", "-b", "side"], { write: "side.txt", text: "side\n" }, ["add", "-A"], ["commit", "-q", "-m", "side"],
  ["checkout", "-q", "main"], { write: "f.txt", text: "main\n" }, ["add", "-A"], ["commit", "-q", "-m", "here"],
  ["merge", "--no-edit", "side"],
  ["log", "-1", "--format=%s%n%cn%n%ce", "HEAD"],
  ["checkout", "-q", "side"], { write: "f.txt", text: "side's\n" }, ["add", "-A"], ["commit", "-q", "-m", "clash"],
  ["merge", "--no-edit", "main"],
  ["diff", "--name-only", "--diff-filter=U"],
  { write: "f.txt", text: "both\n" }, ["add", "f.txt"],
  ["commit", "-q", "--no-edit"],
];

test("the in-memory git merges, conflicts and commits as git does", () => assertAsGit(STEPS));
