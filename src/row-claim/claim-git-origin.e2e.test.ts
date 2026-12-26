// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every command here is `git`, in a throwaway repository this test creates and deletes.
/**
 * THE CONTRACT OF THE IN-MEMORY GIT for `origin`: a push from elsewhere, a refused push and a forced one. `claim-git-contract.test.support.ts` runs the list against real git and the in-memory one.
 */
import { join } from "node:path";
import { test } from "node:test";
import { writeFileSync } from "node:fs";
import { assertAsGit, machineGit } from "./claim-git-contract.test.support.ts";
import type { Side, Step } from "./claim-git-contract.test.support.types.ts";
import type { Remote } from "./claim-git-memory.test.support.types.ts";

const run = (cwd: string, ...commandArguments: string[]) => machineGit(cwd, "-c", "user.name=o", "-c", "user.email=o@example.invalid", ...commandArguments);

/** Another clone pushes to `origin`'s `main`, and a branch on top of it, under `root` or through `memory`. */
const pushedElsewhere = ({ root, memory }: Side): void => {
  if (memory) return pushedToStandIn(memory.remote(join(root, "checkout")));
  run(root, "clone", "--quiet", join(root, "checkout-origin.git"), "other");
  writeFileSync(join(root, "other", "other.txt"), "x\n");
  run(join(root, "other"), "add", "-A");
  run(join(root, "other"), "commit", "--quiet", "-m", "other");
  run(join(root, "other"), "push", "--quiet", "origin", "main");
  writeFileSync(join(root, "other", "blocker.txt"), "x\n");
  run(join(root, "other"), "add", "-A");
  run(join(root, "other"), "commit", "--quiet", "-m", "blocker");
  run(join(root, "other"), "push", "--quiet", "origin", "HEAD:blocker");
};

/** The stand-in's side of {@link pushedElsewhere}, on `origin`. */
function pushedToStandIn(origin: Remote): void {
  origin.commit("main", { "other.txt": "x\n" }, { message: "other" });
  origin.commit("blocker", { "blocker.txt": "x\n" }, { message: "blocker", from: "main" });
}

const STEPS: Step[] = [
  { named: "a push from elsewhere", happens: pushedElsewhere },
  ["commit", "--quiet", "--allow-empty", "-m", "mine"],
  ["push", "--quiet", "origin", "main"],
  ["fetch", "--quiet", "origin", "main"],
  ["log", "-1", "--format=%s", "FETCH_HEAD"],
  ["merge-base", "--is-ancestor", "HEAD", "FETCH_HEAD"],
  ["merge", "--ff-only", "--quiet", "FETCH_HEAD"],
  ["rev-list", "--count", "HEAD..origin/main"],
  ["commit", "--quiet", "--allow-empty", "-m", "apart"],
  ["fetch", "--quiet", "origin"],
  ["merge", "--no-edit", "origin/blocker"],
  ["log", "-1", "--format=%s", "HEAD"],
  ["log", "--format=%s", "origin/main..origin/blocker"],
  ["log", "--first-parent", "--reverse", "--format=%s", "HEAD..origin/main"],
  ["reset", "-q", "--hard", "origin/main"],
  ["push", "-q", "-u", "origin", "HEAD:develop"],
  ["push", "--force", "origin", "main:develop"],
];

test("the in-memory git's origin takes and refuses pushes as git's does", () => assertAsGit(STEPS));
