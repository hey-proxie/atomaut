/**
 * library: the checkout a test run is pointed at ON PURPOSE, tested through a clone of it (HEY-76)
 *
 * Some tests read facts only a real project tree has, and skip against the runner's fixture (`test-host.ts`). `AGENT_ORG_TEST_PROJECT_TREE` names such a
 * checkout. THE RUN NEVER GETS THE CHECKOUT ITSELF: a test that writes a declaration would write its real `project.json`, which is the HEY-74 incident
 * again. The run gets a clone of its committed `HEAD`, so uncommitted changes are not seen, and the clone keeps no remote that leads back.
 *
 * NOTHING HERE MAY IMPORT `project-config.ts` OR WHAT REACHES IT, for `test-host.ts`'s reason.
 */
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { sandboxGitEnv } from "./lib/git-env.ts";

/** The opt-in: a path to a checkout of a project. Unset or empty, the run serves the fixture project. */
export const PROJECT_TREE_ENV = "AGENT_ORG_TEST_PROJECT_TREE";

/** What the opt-in names is not the top of a git checkout with a commit. It fails the run: falling back to the fixture would skip in silence. */
export class ProjectTreeRefusal extends Error {
  constructor(path: string) {
    super(`${PROJECT_TREE_ENV} names ${path}, which is not a git checkout: unset it to run against the fixture project`);
  }
}

/** The absolute path of the checkout `env` names, a relative one read from the working directory, or `null` when it names none. */
export function namedTreeIn(env: NodeJS.ProcessEnv): string | null {
  const named = env[PROJECT_TREE_ENV];
  return named ? resolve(named) : null;
}

/**
 * Clone the committed `HEAD` of the checkout at `named` into `into`, detached, writing nothing in `named`. Returns `into`.
 *
 * `--shared` copies no objects and writes nothing to the source; from a shallow source git ignores it and copies them instead. WITH NO `origin`,
 * nothing can push to the source, and a reader of `origin/main` falls back to `HEAD` rather than reading the source's local branch.
 */
export function cloneProjectTree(named: string, into: string): string {
  const head = headOfCheckout(named);
  git(named, ["clone", "--quiet", "--shared", "--no-checkout", named, into]);
  git(into, ["checkout", "--quiet", "--detach", head]);
  git(into, ["remote", "remove", "origin"]);
  return into;
}

/** The commit checked out at `path`, which must be the top of a checkout: git cannot clone a folder inside one. */
function headOfCheckout(path: string): string {
  const [top = "", head = ""] = topAndHeadOf(path);
  if (top === "" || realpathSync(top) !== realpathSync(path)) throw new ProjectTreeRefusal(path);
  return head;
}

/** The top folder and the commit git reads from `path`, or nothing when it reads none: git's words are about its argument, not about the variable. */
function topAndHeadOf(path: string): string[] {
  try {
    return git(path, ["rev-parse", "--show-toplevel", "HEAD"]).split("\n");
  } catch {
    return [];
  }
}

/** Run `git` with `args` in `cwd`, with the machine's hooks off, and return what it printed. */
function git(cwd: string, args: readonly string[]): string {
  return execFileSync("git", ["-c", "core.hooksPath=/dev/null", ...args], { cwd, env: sandboxGitEnv(), encoding: "utf8", stdio: "pipe" });
}
