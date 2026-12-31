/**
 * library: the checkout a test run is pointed at ON PURPOSE, tested through a clone of it (HEY-76)
 *
 * Some tests read facts only a real project tree has, and skip against the runner's fixture (`test-host.ts`). `ATOMAUT_TEST_PROJECT_TREE` names such a
 * checkout. THE RUN NEVER GETS THE CHECKOUT ITSELF: a test that writes a declaration would write its real `project.json`, which is the HEY-74 incident
 * again. The run gets a clone of its committed `HEAD`, so uncommitted changes are not seen, and the clone keeps no remote that leads back.
 *
 * NOTHING HERE MAY IMPORT `project-config.ts` OR WHAT REACHES IT, for `test-host.ts`'s reason.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readlinkSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import type { Git } from "./test-host-project-tree.types.ts";

/** The opt-in: a path to a checkout of a project. Unset or empty, the run serves the fixture project. */
export const PROJECT_TREE_ENV = "ATOMAUT_TEST_PROJECT_TREE";
/** The clone is made as git makes it out of the box: a machine's hooks, remote name or shallow-clone rule would fail the run or act in it. */
const NO_MACHINE_SETTINGS = { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
/** How the entry of a committed symlink begins in `git ls-files --stage`: its file mode. */
const SYMLINK_ENTRY = "120000 ";

/** What the opt-in names cannot be served. It fails the run: falling back to the fixture would skip in silence. */
export class ProjectTreeRefusalError extends Error {
  override name = "ProjectTreeRefusalError";
  constructor(path: string, why = "which is not a git checkout", options?: ErrorOptions) {
    super(`${PROJECT_TREE_ENV} names ${path}, ${why}: unset it to run against the fixture project`, options);
  }
}

/**
 * The absolute path of the checkout `env` names, a relative one read from the working directory, or `null` when it names none.
 * @param environment the environment that names the checkout, if any
 */
export function namedTreeIn(environment: NodeJS.ProcessEnv): string | null {
  const named = environment[PROJECT_TREE_ENV];
  return named ? resolve(named) : null;
}

/**
 * Clone the committed `HEAD` of the checkout at `named` into `into` with `git`, detached, writing nothing in `named`. Returns `into`.
 *
 * `--shared` copies no objects and writes nothing to the source; from a shallow source git ignores it and copies them instead. WITH NO `origin`,
 * nothing can push to the source, and a reader of `origin/main` falls back to `HEAD` rather than reading the source's local branch.
 */
export function cloneProjectTree(named: string, into: string, git: Git = machineGit): string {
  const head = headOfCheckout(named, git);
  git(named, ["clone", "--quiet", "--shared", "--no-checkout", named, into]);
  git(into, ["checkout", "--quiet", "--detach", head]);
  git(into, ["remote", "remove", "origin"]);
  refuseLinksThatLeave(into, named, git);
  return into;
}

/** Refuse the checkout `named` when a committed symlink of its `clone` leads out of it: a test's write through that link would pass the clone by. `git` reads the links. */
function refuseLinksThatLeave(clone: string, named: string, git: Git): void {
  const root = realpathSync(clone);
  const leaving = committedLinksIn(root, git).find((link) => isLeavingTree(root, join(root, link)));
  if (leaving !== undefined) throw new ProjectTreeRefusalError(named, `whose committed symlink \`${leaving}\` leads out of the clone`);
}

/** The paths `git` records as symlinks in the checkout at `root`. */
function committedLinksIn(root: string, git: Git): string[] {
  const entries = git(root, ["ls-files", "--stage", "-z"]).split("\0");
  return entries.filter((entry) => entry.startsWith(SYMLINK_ENTRY)).map((entry) => entry.slice(entry.indexOf("\t") + 1));
}

/** Whether the symlink at `link` ends outside `root`. An absolute target does: a commit cannot know where its clone will be. */
function isLeavingTree(root: string, link: string): boolean {
  const target = readlinkSync(link);
  if (isAbsolute(target)) return true;
  const end = existsSync(link) ? realpathSync(link) : resolve(dirname(link), target);
  return relative(root, end).split(sep)[0] === "..";
}

/** The commit checked out at `path`, which must be the top of a checkout: `git` cannot clone a folder inside one. */
function headOfCheckout(path: string, git: Git): string {
  const [top = "", head = ""] = topAndHeadOf(path, git);
  if (top === "" || realpathSync(top) !== realpathSync(path)) throw new ProjectTreeRefusalError(path);
  return head;
}

/** The top folder and the commit `git` reads from `path`, or nothing when it reads none: git's words are about its argument, not about the variable. */
function topAndHeadOf(path: string, git: Git): string[] {
  try {
    return git(path, ["rev-parse", "--show-toplevel", "HEAD"]).split("\n");
  } catch {
    return [];
  }
}

/**
 * Run `git` with `args` in `cwd`, with the machine's git settings out, and return what it printed.
 * @param cwd the folder git runs in
 * @param commandArguments the arguments to run git with
 */
function machineGit(cwd: string, commandArguments: readonly string[]): string {
  return execFileSync("git", commandArguments, { cwd, env: sandboxGitEnvironment(NO_MACHINE_SETTINGS), encoding: "utf8", stdio: "pipe", maxBuffer: 256 * 1024 * 1024 });
}
