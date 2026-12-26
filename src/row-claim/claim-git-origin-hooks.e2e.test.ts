// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every command here is `git`, in a throwaway repository this test creates and deletes.
/**
 * THE CONTRACT OF THE IN-MEMORY GIT for `origin`'s hook and its default branch. `claim-git-contract.test.support.ts` runs the list against real git and the in-memory one.
 */
import { join } from "node:path";
import { test } from "node:test";
import { writeFileSync } from "node:fs";
import { assertAsGit, machineGit } from "./claim-git-contract.test.support.ts";
import type { Side, Step } from "./claim-git-contract.test.support.types.ts";

const hooked = ({ root, memory }: Side): void => {
  if (memory) return memory.remote(join(root, "checkout")).refuse("refused by the test");
  writeFileSync(join(root, "checkout-origin.git", "hooks", "pre-receive"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
};

const developIsDefault = ({ root, memory }: Side): void => {
  if (memory) return memory.remote(join(root, "checkout")).setDefault("develop");
  machineGit(join(root, "checkout-origin.git"), "symbolic-ref", "HEAD", "refs/heads/develop");
};

const STEPS: Step[] = [
  ["symbolic-ref", "refs/remotes/origin/HEAD"],
  { named: "another default", happens: developIsDefault },
  ["ls-remote", "--symref", "origin", "HEAD"],
  ["push", "-q", "origin", "main:develop"],
  ["ls-remote", "--symref", "origin", "HEAD"],
  ["symbolic-ref", "refs/remotes/origin/HEAD"],
  { named: "a hook", happens: hooked },
  ["commit", "--quiet", "--allow-empty", "-m", "late"],
  ["push", "origin", "main"],
  ["ls-remote", "origin", "refs/heads/main"],
];

test("the in-memory git's origin names its default and runs its hook as git's does", () => assertAsGit(STEPS));
