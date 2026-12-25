// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every command here is `git`, in a throwaway repository this test creates and deletes.
/**
 * THE CONTRACT OF THE IN-MEMORY GIT for a new tree: its common folder, a dirty removal and the branches made in it. `claim-git-contract.test.support.ts` runs the list against real git and the in-memory one.
 */
import { test } from "node:test";
import { assertAsGit } from "./claim-git-contract.test.support.ts";
import type { Step } from "./claim-git-contract.test.support.types.ts";

const STEPS: Step[] = [
  ["worktree", "add", "-q", "-b", "fresh", "../fresh"],
  { in: "fresh", args: ["rev-parse", "--path-format=absolute", "--git-common-dir"] },
  { write: "../fresh/dirty.txt", text: "x\n" },
  ["worktree", "remove", "../fresh"],
  { in: "fresh", args: ["checkout", "--quiet", "-b", "step", "origin/main"] },
  ["checkout", "--quiet", "--detach", "origin/main"],
  ["rev-parse", "--verify", "refs/heads/step"],
];

test("the in-memory git makes, refuses and removes a new tree as git does", () => assertAsGit(STEPS));
