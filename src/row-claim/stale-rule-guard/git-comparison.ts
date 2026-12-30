/**
 * What git says of a checkout against a release or `origin/main`, every spawn scrubbed of `GIT_*`.
 * A leaf, like the guard that calls it: `node:` builtins and local leaves only.
 */

import { execFileSync } from "node:child_process";

import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { chooseReleaseTag,LATEST } from "../../lib/versions/release-tag.ts";
import type { CommitsBehindOptions, GitRunner, MovedFilesOptions, RepositoryFilesOptions, RepositoryRootOptions, UnreleasedOptions } from "./git-comparison.types.ts";

/**
 * Every git spawn here scrubs `GIT_*`. A hook or a parent process exports `GIT_DIR`/`GIT_INDEX_FILE`, and
 * a `cwd` is NOT isolation for a git subprocess -- `rev-list` would then answer about the inherited
 * repository while this function believes it asked about `repoRoot`, which is a verdict about the wrong
 * tree wearing the right one's name.
 * @param repositoryRoot the checkout the git command runs in
 */
const gitIn = (repositoryRoot: string): GitRunner => (arguments_) =>
  execFileSync("git", arguments_,
    { cwd: repositoryRoot, encoding: "utf8", env: sandboxGitEnvironment(), stdio: ["ignore", "pipe", "pipe"] });

/** The ref a checkout is compared with when it holds no release tag, and the one the unreleased files are read off. */
const MAIN_REF = "origin/main";

/**
 * How many tracked files at HEAD the pathspec matches, or `null` when git cannot say (the next step then reports that, by its own name).
 * @param given the checkout, the pathspec and the caller's reader
 * @param given.repoRoot the checkout
 * @param given.files the pathspec
 * @param given.run reads git's output, for tests
 */
export function trackedFileCount({ repoRoot, files, run }: RepositoryFilesOptions): number | null {
  const git = run ?? gitIn(repoRoot);
  try {
    return git(["ls-files", "--", ...files]).split("\n").filter(Boolean).length;
  } catch (error) {
    void error;
    return null;
  }
}

/**
 * The rule files `origin/main` holds that `release` does not -- the unreleased merges, repo-relative -- or `[]` when the question cannot be asked. Three-dot: what main
 * changed since the release, which is empty when the local `origin/main` is behind the release rather than a list of the release's own files. Used only to word a log line, never to decide.
 * @param given the checkout, the pathspec, the release and the caller's reader
 * @param given.repoRoot the checkout
 * @param given.files the pathspec
 * @param given.release the newest release, spelled `refs/tags/<tag>`
 * @param given.run reads git's output, for tests
 */
export function unreleasedFiles({ repoRoot, files, release, run }: UnreleasedOptions): string[] {
  const git = run ?? gitIn(repoRoot);
  try {
    return git(["diff", "--no-renames", "--name-only", `${release}...${MAIN_REF}`, "--", ...files]).split("\n").filter(Boolean);
  } catch (error) {
    void error;
    return [];
  }
}

/**
 * THE RELEASE THE HOST CAN RUN, as a ref this checkout holds: the newest `vX.Y.Z` tag, ordered numerically as `update-tool` selects (`chooseReleaseTag`). It is spelled `refs/tags/<tag>` so a branch of the same name cannot be read for it. `null` means "cannot tell the release from main", not "the release is main".
 * @param given the checkout and the caller's reader
 * @param given.repoRoot the checkout
 * @param given.run reads git's output, for tests
 */
export function releaseRefOf({ repoRoot, run }: RepositoryRootOptions): string | null {
  const git = run ?? gitIn(repoRoot);
  try {
    const tag = chooseReleaseTag(git(["tag", "--list"]).split("\n").map((line) => line.trim()).filter(Boolean), LATEST);
    return tag === null ? null : `refs/tags/${tag}`;
  } catch (error) {
    void error;
    return null;
  }
}

/**
 * How many commits `against` has that this checkout does not, TOUCHING THE FILES GIVEN -- or `null` when the comparison cannot be made at all. `against` is the
 * newest release tag when one is held (see `releaseRefOf`) and `origin/main` only when none is, where the answer is logged and never a refusal.
 *
 * `null` is CANNOT_ASK and is never folded into zero, because `Number("")` is 0, and a checkout that cannot say whether its rule is current must not read as up to date.
 * @param given the checkout, the pathspec, the caller's reader and what to compare against
 * @param given.repoRoot the checkout
 * @param given.files the pathspec
 * @param given.run reads git's output, for tests
 * @param given.against the ref to count against, `origin/main` by default
 */
export function commitsBehindOn({ repoRoot, files, run, against = MAIN_REF }: CommitsBehindOptions): number | null {
  const git = run ?? gitIn(repoRoot);
  try {
    const count = Number(git(["rev-list", "--count", `HEAD..${against}`, "--", ...files]).trim());
    return Number.isSafeInteger(count) ? count : null;
  } catch (error) {
    void error;
    return null;
  }
}

/**
 * The work tree this module lives in, by asking git from the module's own directory, not by counting directories up, since that is a statement about one layout. `null` when the module is not inside a git work tree.
 * @param directory the directory to ask git from
 */
export function workTreeOf(directory: string): string | null {
  try {
    return gitIn(directory)(["rev-parse", "--show-toplevel"]).trim() || null;
  } catch (error) {
    void error;
    return null;
  }
}

/**
 * The rule files that actually differ from `against` (the release, or `origin/main` where none is held), repo-relative -- or `[]` when the question
 * cannot be asked. Used only to word the refusal, never to decide it, since a second command deciding the same thing is how two answers come to disagree.
 *
 * It is three-dot so the author's own commits are not named under `Moved`, and `--no-renames` keeps a moved rule file visible under its own path.
 * @param given the checkout, the pathspec and the caller's reader, and what to compare against
 * @param given.repoRoot the checkout
 * @param given.files the pathspec
 * @param given.run reads git's output, for tests
 * @param given.against the ref to compare against, `origin/main` by default
 */
export function movedFiles({ repoRoot, files, run, against = MAIN_REF }: MovedFilesOptions): string[] {
  const git = run ?? gitIn(repoRoot);
  try {
    return git(["diff", "--no-renames", "--name-only", `HEAD...${against}`, "--", ...files])
      .split("\n").filter(Boolean);
  } catch (error) {
    void error;
    return [];
  }
}
