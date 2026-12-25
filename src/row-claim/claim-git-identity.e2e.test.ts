// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every command here is `git`, in a throwaway repository this test creates and deletes.
/**
 * THE CONTRACT OF THE IN-MEMORY GIT for a machine with no git identity, and one given by `-c`. `claim-git-contract.test.support.ts` runs the list against real git and the in-memory one.
 */
import { join } from "node:path";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { assertAsGit, type Side, type Step } from "./claim-git-contract.test.support.ts";

const forgetIdentity = ({ root, memory }: Side): void => {
  if (memory) return memory.remote(join(root, "checkout")).forgetIdentity();
  for (const key of ["user.name", "user.email"]) execFileSync("git", ["config", "--unset", key], { cwd: join(root, "checkout") });
};

const STEPS: Step[] = [
  { named: "no identity", happens: forgetIdentity },
  ["commit", "-q", "--allow-empty", "-m", "nobody"],
  ["-c", "user.name=n", "-c", "user.email=n@example.invalid", "commit", "-q", "--allow-empty", "-m", "somebody"],
  ["log", "-1", "--format=%cn", "HEAD"],
];

test("the in-memory git asks who commits as git does", () => assertAsGit(STEPS));
