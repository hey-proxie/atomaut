// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every command here is `git`, in a throwaway repository this test creates and deletes.
/**
 * THE CONTRACT OF THE IN-MEMORY GIT for a bare copy of a repository, as the tool's mirror is read. `claim-git-contract.test.support.ts` runs the list against real git and the in-memory one.
 */
import { join } from "node:path";
import { test } from "node:test";
import { assertAsGit, machineGit } from "./claim-git-contract.test.support.ts";
import type { Side, Step } from "./claim-git-contract.test.support.types.ts";

const URL_ = "https://example.invalid/owner/repo.git";

const mirrored = ({ root, memory }: Side): void => {
  if (memory) return memory.mirror(join(root, "checkout"), join(root, "repo.git"), URL_);
  machineGit(root, "clone", "--quiet", "--bare", join(root, "checkout"), join(root, "repo.git"));
  machineGit(join(root, "repo.git"), "config", "remote.origin.url", URL_);
};

const inMirror = (...commandArguments: string[]): Step => ({ in: "repo.git", args: commandArguments });

const STEPS: Step[] = [
  ["tag", "v1"],
  ["commit", "--quiet", "--allow-empty", "-m", "two"],
  { named: "a mirror", happens: mirrored },
  inMirror("config", "--get", "remote.origin.url"),
  inMirror("rev-parse", "--verify", "--quiet", "refs/tags/v1^{commit}"),
  inMirror("rev-parse", "--verify", "--quiet", "refs/tags/v2^{commit}"),
  inMirror("cat-file", "-e", "main^{commit}"),
  inMirror("merge-base", "--is-ancestor", "refs/tags/v1", "main"),
  inMirror("merge-base", "--is-ancestor", "main", "refs/tags/v1"),
];

test("the in-memory git's bare copy answers as git's does", () => assertAsGit(STEPS));
