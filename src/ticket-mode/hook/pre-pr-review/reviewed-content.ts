/**
 * The run's checkouts as they stand, each changed file by the fingerprint of its own patch against the merge base with the default branch (HEY-678).
 * Anything that cannot be read is null, so the gate asks for the review as it did before.
 */
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";

import { worktreesIn } from "../../pool/pool-paths.ts";
import { defaultBranchOf } from "../../pull-opening/pr-base-rule.ts";
import { SEARCH_ROOTS_FILE } from "../../worker-files/worker-files.ts";
import { isExempt, NO_PATCH } from "./review-record.ts";
import type { CheckoutContent, Content, Files } from "./review-record.types.ts";
import type { Git, GitRun, Range, SearchRoots } from "./reviewed-content.types.ts";

/** The most changed files a checkout is compared by: the hook has 30 seconds, and one that runs out of them holds nothing back. */
const MOST_FILES = 150;
/** Plain patches whatever the checkout's or the user's git settings are. */
const PLAIN = ["--no-renames", "--no-ext-diff", "--no-textconv", "--no-color", "--src-prefix=a/", "--dst-prefix=b/"];

/**
 * The checkouts of the run whose ticket folder is `ticketDirectory`, or null when there are none or one cannot be read.
 * @param ticketDirectory the run's ticket folder, whose search roots name the worktree root
 * @param run runs git in a folder
 */
export function readContent(ticketDirectory: string, run: GitRun): Content | null {
  try {
    const folders = checkoutsOf(ticketDirectory);
    return folders.length === 0 ? null : Object.fromEntries(folders.map((folder) => [folder, checkoutContent(folder, run)]));
  } catch {
    return null;
  }
}

function checkoutsOf(ticketDirectory: string): string[] {
  const { worktreeRoot } = JSON.parse(readFileSync(join(ticketDirectory, SEARCH_ROOTS_FILE), "utf8")) as SearchRoots;
  const folder = join(worktreeRoot, basename(ticketDirectory));
  return worktreesIn(folder).map((name) => join(folder, name));
}

function checkoutContent(folder: string, run: GitRun): CheckoutContent {
  const git: Git = (commandArguments, given) => run(folder, commandArguments, given);
  const base = git(["merge-base", "HEAD", `origin/${defaultBranchOf(git)}`]).trim();
  const [commit = "", committed, branch = ""] = git(["rev-parse", "HEAD", "HEAD^{tree}", "--abbrev-ref", "HEAD"]).trim().split("\n", 3);
  const tree = workingTree(folder, git);
  const head = filesChanged(git, { from: base, to: commit });
  return { branch, commit, tree, head, working: tree === committed ? head : filesChanged(git, { from: base, to: tree }) };
}

/**
 * The tree the working files of the checkout at `folder` make, untracked ones included, written by `git` from an index of its own so the checkout's is
 * left alone.
 */
function workingTree(folder: string, git: Git): string {
  const scratch = mkdtempSync(join(tmpdir(), "review-index-"));
  try {
    return treeThrough(join(scratch, "index"), folder, git);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/** The tree of `folder`'s files, written by `git` through a copy of its index at `index`. */
function treeThrough(index: string, folder: string, git: Git): string {
  const own = resolve(folder, git(["rev-parse", "--git-path", "index"]).trim());
  if (existsSync(own)) copyFileSync(own, index);
  const apart = { env: { GIT_INDEX_FILE: index } };
  git(["add", "--all"], apart);
  return git(["write-tree"], apart).trim();
}

/** Each file changed from `from` to `to`, but the exempt ones, with its fingerprint, as `git` shows it. */
function filesChanged(git: Git, { from, to }: Range): Files {
  const fields = git(["diff", "--raw", "-z", "--no-abbrev", "--no-renames", from, to]).split("\0");
  const paths = fields.filter((_, at) => at % 2 === 1);
  if (paths.length > MOST_FILES) throw new RangeError(`${paths.length} files are more than the gate compares`);
  return Object.fromEntries(paths.map((path, at) => [path, fields[at * 2]] as const).filter(([path]) => !isExempt(path))
    .map(([path, raw]) => [path, fingerprint(git, raw, [from, to, "--", `:(literal)${path}`])]));
}

/** The new mode of a file, its blobs before and after and the id of its patch, from its `raw` line and `which` diff `git` shows it in. */
function fingerprint(git: Git, raw: string, which: string[]): string {
  const [, mode, before, after] = raw.split(" ", 4);
  return `${mode} ${before} ${after} ${patchId(git, which) ?? NO_PATCH}`;
}

/** The id of the patch `git` shows for `which`, which no line number changes and every space does; null for a file it shows no lines of, which its blob then stands for. */
function patchId(git: Git, which: string[]): string | null {
  const patch = git(["diff", ...PLAIN, "--unified=3", ...which]);
  if (!patch.includes("\n@@ ")) return null;
  const id = git(["patch-id", "--verbatim"], { input: patch }).split(" ", 1)[0];
  return id === "" ? null : id;
}
