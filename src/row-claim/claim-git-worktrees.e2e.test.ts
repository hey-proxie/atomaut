// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every command here is `git`, in a throwaway repository this test creates and deletes.
/**
 * THE CONTRACT OF THE IN-MEMORY GIT for worktrees and the branches they hold. `claim-git-contract.test.support.ts` runs the list against real git and the in-memory one.
 */
import { test } from "node:test";
import { assertAsGit, gone } from "./claim-git-contract.test.support.ts";
import type { Step } from "./claim-git-contract.test.support.types.ts";

const STEPS: Step[] = [
  ["branch", "held", "origin/main"],
  ["branch", "held"],
  ["worktree", "add", "-q", "../tree", "held"],
  ["checkout", "-q", "held"],
  ["branch", "-D", "held"],
  { in: "tree", args: ["switch", "--quiet", "-c", "next"] },
  ["worktree", "add", "-B", "held", "../again", "origin/main"],
  ["worktree", "add", "--detach", "../loose", "origin/main"],
  ["worktree", "remove", "--force", "../loose"],
  gone("../again"),
  ["worktree", "add", "-q", "../again", "held"],
  ["worktree", "prune"],
  ["switch", "--quiet", "--detach"],
];

test("the in-memory git keeps worktrees and branches as git does", () => assertAsGit(STEPS));
