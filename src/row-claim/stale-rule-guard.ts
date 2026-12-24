#!/usr/bin/env node
/**
 * A leaf module: it imports `node:` builtins and the local leaves named below, nothing from a package. A package specifier here would die with ERR_MODULE_NOT_FOUND before `pnpm install`, because `row-claim.ts` is reachable from a pre-install entry; `pre-install-import-graph.test.ts` proves it.
 */
import { execFileSync } from "node:child_process";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { localImports } from "../lib/local-import-closure.ts";
import { sandboxGitEnv } from "../lib/git-env.ts";
import { LATEST, chooseReleaseTag } from "../lib/release-tag.ts";

/**
 * Every git spawn here scrubs `GIT_*`. A hook or a parent process exports `GIT_DIR`/`GIT_INDEX_FILE`, and
 * a `cwd` is NOT isolation for a git subprocess -- `rev-list` would then answer about the inherited
 * repository while this function believes it asked about `repoRoot`, which is a verdict about the wrong
 * tree wearing the right one's name.
 */
const gitIn = (repoRoot: string): (args: string[]) => string => (args) =>
  execFileSync("git", args,
    { cwd: repoRoot, encoding: "utf8", env: sandboxGitEnv(), stdio: ["ignore", "pipe", "pipe"] });

/** The ref a checkout is compared with when it holds no release tag, and the one the unreleased files are read off. */
const MAIN_REF = "origin/main";

/** The repository an installed copy of the rule was made from: the one `compare` is asked about. */
export const REPOSITORY = "a11ign/agent-org";

/** GitHub's compare lists at most 300 files: a list that long may have been cut, and a cut list cannot clear anything. */
const COMPARE_FILE_CAP = 300;

/**
 * Does a changed path fall under the rule pathspec? Entries ending `/` are directories, the rest are files.
 * @param file a changed path, repo-relative
 * @param spec the rule pathspec
 */
const underPathspec = (file: string, spec: string[]) => spec.some((entry) => (entry.endsWith("/") ? file.startsWith(entry) : file === entry));

const cannotAskInstalled = (entry: string, why: string) => `CANNOT ASK whether the INSTALLED copy of the rule (${entry}) is current: ${why}\n`
  + "  This refuses rather than assuming it is up to date.";

const cannotAskNoTree = (dir: string) => `CANNOT ASK whether this checkout's copy of the rule is current: ${dir} is not inside a git work tree, so there is\n`
  + "  no repository to compare against `origin/main`. This refuses rather than assuming it is up to date.";

const cannotAskNothingTracked = (root: string, spec: string[]) => `CANNOT ASK whether this checkout's copy of the rule is current: the rule pathspec `
  + `(${spec.length === 0 ? "empty" : spec.join(", ")}) matches no tracked file in ${root}, so a count of "0 commits behind" would be read off\n`
  + "  nothing. The tool's own layout is not the one this guard was asked about; this refuses rather than assuming it is up to date.";

/**
 * The refusal, or `null` when this checkout's copy of the rule is the one the host can run. Policy changes by merge, so a checkout that has not moved keeps enforcing the previous rule, silently. The refusal fires only when the diff touches the files the verdict is computed from, since a checkout behind on documentation still holds the current rule.
 *
 *   `files` is for tests: a real list, never a stub of git. `compare` is the installed layout's GitHub question, injectable for the same reason. `log` is where a
 *   claim let through on unreleased rule files says so (stderr by default).
 * @param given the caller's options, all optional
 * @param given.repoRoot the checkout to ask about, by default the one this module lives in
 * @param given.entry the `row-claim.ts` to read the rules from
 * @param given.run reads git's output, for tests
 * @param given.files the rule files, for tests
 * @param given.compare the installed layout's question for GitHub, supplied by the caller since this guard is a leaf and spawns no `gh`
 * @param given.log where a claim let through on unreleased rule files says so
 */
export function staleRuleReason({ repoRoot, entry, run, files, compare, log = logToStderr }: {
    repoRoot?: string; entry?: string; run?: (args: string[]) => string;
    files?: string[]; compare?: (sha: string) => { status: string; files: string[]; } | null; log?: (line: string) => void;
} = {}): string | null {
  const here = dirname(fileURLToPath(import.meta.url));
  const ruleEntry = ruleEntryOf(entry, here);
  const installed = installedLayoutOf(ruleEntry);
  if (installed.installed && repoRoot === undefined && files === undefined) {
    return installedStaleReason({ entry: ruleEntry, sha: installed.sha, packageRoot: (installed.packageRoot as string), compare });
  }
  return checkoutRefusal({ here, repoRoot, ruleEntry, run, files, log });
}

/**
 * The entry `row-claim.ts` the guard reads rules from: the one the caller named, or this module's own neighbour.
 * @param entry the entry the caller named, or `undefined`
 * @param here this module's directory
 */
function ruleEntryOf(entry: string | undefined, here: string): string {
  return entry ?? resolve(here, "..", "row-claim.ts");
}

/** What `staleRuleReason` read of the caller, and where this module lives, for the checkout's own comparison. */
type CheckoutPr = Readonly<{ here: string; repoRoot: string | undefined; ruleEntry: string; run: ((args: string[]) => string) | undefined; files: string[] | undefined; log: (line: string) => void; }>;

/**
 * THE CHECKOUT'S OWN REASON, compared with the release the host can run. A pathspec that matches no tracked file cannot say up to date, since the count it gives is zero and that zero reads nothing.
 * @param pr what the guard read of the caller, and this module's directory
 */
function checkoutRefusal(pr: CheckoutPr): string | null {
  const root = pr.repoRoot ?? workTreeOf(pr.here);
  if (root === null) return cannotAskNoTree(pr.here);
  const spec = pr.files ?? rulePathspec(pr.ruleEntry, root);
  if (spec.length === 0 || trackedFileCount({ repoRoot: root, files: spec, run: pr.run }) === 0) return cannotAskNothingTracked(root, spec);
  const release = releaseRefOf({ repoRoot: root, run: pr.run });
  if (release === null) return withoutRelease({ root, spec, run: pr.run, log: pr.log });
  return behindOnRelease({ root, spec, run: pr.run, log: pr.log, release });
}

/** What the comparison with a held release runs over: the root, the pathspec, the caller's reader and logger, and the release. */
type ReleasePr = Readonly<{ root: string; spec: string[]; run: ((args: string[]) => string) | undefined; log: (line: string) => void; release: string; }>;

/**
 * The reason a checkout that holds a release tag gets: how many commits behind the release it is, by name; the release's own words when it cannot be resolved here;
 * or `null`, after logging what main holds that the release does not, when the checkout is up to date.
 * @param pr the root, the pathspec, the caller's reader and logger, and the release
 */
function behindOnRelease(pr: ReleasePr): string | null {
  const behind = commitsBehindOn({ repoRoot: pr.root, files: pr.spec, run: pr.run, against: pr.release });
  if (behind === null) return unresolvableRelease(pr.release);
  if (behind === 0) {
    noteUnreleased({ root: pr.root, spec: pr.spec, run: pr.run, log: pr.log }, pr.release);
    return null;
  }
  const moved = movedFiles({ repoRoot: pr.root, files: pr.spec, run: pr.run, against: pr.release });
  return behindRefusalText({ behind, moved, spec: pr.spec, release: pr.release });
}

/**
 * Not refused, and not silent: main holds rule files the newest release does not, so no checkout the host can start holds them either.
 * @param given the checkout, the pathspec and the caller's reader and logger
 * @param given.root the checkout
 * @param given.spec the rule pathspec
 * @param given.run reads git's output, for tests
 * @param given.log where the unreleased files are logged
 * @param release the newest release, spelled `refs/tags/<tag>`
 */
function noteUnreleased({ root, spec, run, log }: { root: string; spec: string[]; run?: (args: string[]) => string; log: (line: string) => void; }, release: string): void {
  const unreleased = unreleasedFiles({ repoRoot: root, files: spec, release, run });
  if (unreleased.length > 0) log(`stale-rule-guard: origin/main holds ${unreleased.length} rule file(s) that ${release.replace("refs/tags/", "")} does not (${unreleased.join(", ")}); not refusing, the host cannot run them yet.`);
}

/**
 * The CANNOT ASK a release this checkout cannot resolve gets, by the release's own name.
 * @param release the newest release tag, spelled `refs/tags/<tag>`
 */
function unresolvableRelease(release: string): string {
  return `CANNOT ASK whether this checkout's copy of the rule is current: the newest release (${release.replace("refs/tags/", "")}) is not\n`
    + "  resolvable here. A verdict computed from a rule that may have been replaced is worse than no\n"
    + "  verdict, so this refuses rather than assuming it is up to date. `git fetch --tags origin` and\n"
    + "  try again.";
}

/** What a behind-the-release refusal names: the count, the files that moved or the whole pathspec, and the release. */
type BehindTextPr = Readonly<{ behind: number; moved: string[]; spec: string[]; release: string; }>;

/**
 * It names what moved, not what was searched, since a refusal listing the whole pathspec makes the reader compare two lists to find the one file that matters.
 * @param pr the count, the moved files or the whole pathspec, and the release
 */
function behindRefusalText(pr: BehindTextPr): string {
  return `THIS CHECKOUT'S COPY OF THE RULE IS ${pr.behind} COMMIT(S) BEHIND THE RELEASE THE HOST RUNS (${pr.release.replace("refs/tags/", "")}).\n`
    + `  Moved: ${pr.moved.length > 0 ? pr.moved.join(", ") : pr.spec.join(", ")}\n`
    + "  A refusal printed from a retired rule names a policy the org no longer has -- measured on\n"
    + "  2026-09-12, when a claim was refused by BOTH halves of a sentence describing rules that had been\n"
    + "  replaced four minutes apart. Update this checkout and ask again.";
}

/**
 * The derivation reads this checkout's closure walker, and a stale checkout's walker is stale too, so the rule directory is unioned in: it is derived from the entry's path and cannot go stale with the tree. Neither alone holds: a rule module outside the directory is invisible to the prefix and obvious to the closure.
 * @param entry absolute path to `row-claim.ts`
 * @param repoRoot the repository root the pathspec is made relative to
 * @param deps the closure's reader, injectable for a test
 * @param deps.imports a file's local imports, as the closure walks them
 */
export function rulePathspec(entry: string, repoRoot: string, deps?: { imports?: (file: string) => string[]; }): string[] {
  return [...new Set([...ruleFiles(entry, repoRoot, deps), ruleDirOf(entry, repoRoot)])].sort();
}

/**
 * Where the rule modules live, repo-relative with a trailing slash: the `row-claim/` directory BESIDE `entry`. It is derived from the entry's own path, never typed, because a typed layout names a directory that does not exist in the standalone checkout, and a pathspec that matches nothing reads as zero commits behind.
 * @param entry absolute path to `row-claim.ts`
 * @param repoRoot the repository root the path is made relative to
 */
export function ruleDirOf(entry: string, repoRoot: string): string {
  return `${relative(repoRoot, join(dirname(entry), "row-claim")).split(sep).join("/")}/`;
}

/**
 * The files this tool's VERDICT is computed from, repo-relative and sorted. It is derived, never typed, so a rule module added tomorrow is covered without anyone remembering to list it.
 *
 * Derived from `entry`'s own local-import closure and narrowed to the `row-claim/` directory beside it plus the entry
 * itself. Narrowed, because the closure also reaches the tool's own dependencies, whose movement says nothing about whether the rule changed.
 * @param entry absolute path to `row-claim.ts`
 * @param repoRoot the repository root the verdict's files are made relative to
 * @param deps the closure's reader, injectable for a test that drives the stale walker case
 * @param deps.imports a file's local imports, as the closure walks them
 */
export function ruleFiles(entry: string, repoRoot: string, deps?: { imports?: (file: string) => string[]; }): string[] {
  const imports = deps?.imports ?? localImports;
  return [...walkLocalImports(entry, imports)]
    .map((file) => relative(repoRoot, file))
    .filter((rel) => rel.startsWith(ruleDirOf(entry, repoRoot)) || rel === relative(repoRoot, entry))
    .sort();
}

function walkLocalImports(entry: string, imports: (file: string) => string[]): Set<string> {
  const seen = new Set<string>();
  const visit = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const next of imports(file)) visit(next);
  };
  visit(entry);
  return seen;
}

/**
 * The installed layout: the tool lives under `node_modules/`, so the consumer's repository holds no copy of the rule, and the question goes to the repository the installed copy came from, narrowed to the rule files. It is still compared with `main` and not the newest release, since naming the release would take a second GitHub call in a pre-install leaf.
 * @param given the installed copy's entry, commit and package root, and the question for GitHub
 * @param given.entry the installed `row-claim.ts`
 * @param given.sha the commit the installed copy was built from, or `null` when the install directory names none
 * @param given.packageRoot the installed package's root
 * @param given.compare asks GitHub how `sha` compares with `main`, or `null` when it cannot; the guard spawns no `gh`, so the caller supplies it
 */
export function installedStaleReason({ entry, sha, packageRoot, compare }: { entry: string; sha: string | null; packageRoot: string; compare?: (sha: string) => { status: string; files: string[]; } | null; }): string | null {
  if (sha === null) return cannotAskInstalled(entry, "the install directory names no commit, so there is nothing to compare with `main`.");
  if (compare === undefined) return cannotAskInstalled(entry, "nothing was given to ask GitHub with, so there is nothing to compare with `main`.");
  const result = compare(sha);
  if (result === null) return cannotAskInstalled(entry, `GitHub could not compare ${sha.slice(0, 12)} with ${REPOSITORY}'s main (offline, no \`gh\` token, or an unknown commit).`);
  if (result.status === "identical" || result.status === "behind") return null;
  return movedRuleReason({ entry, sha, packageRoot, result });
}

function movedRuleReason({ entry, sha, packageRoot, result }: { entry: string; sha: string; packageRoot: string; result: { status: string; files: string[]; }; }): string | null {
  const spec = rulePathspec(entry, packageRoot);
  const moved = result.files.filter((file) => underPathspec(file, spec));
  if (moved.length === 0 && result.files.length < COMPARE_FILE_CAP) return null;
  return `THE INSTALLED COPY OF THE RULE (${REPOSITORY}@${sha.slice(0, 12)}) IS BEHIND \`main\`.\n`
    + `  Moved: ${moved.length > 0 ? moved.join(", ") : `${COMPARE_FILE_CAP}+ files, too many to tell which are rule files`}\n`
    + "  The pin in `package.json` resolved to this commit and `main` has changed the rule since. Bump the pin\n"
    + "  (`pnpm update agent-org`) and ask again.";
}

/**
 * The sha is read off the directory name because no file inside the package carries it.
 * @param entry absolute real path to `row-claim.ts`
 * @returns the commit an installed copy of this tool was built from, or `null` when `entry` is not in an installed layout or names no commit
 */
export function installedLayoutOf(entry: string): { installed: boolean; sha: string | null; packageRoot: string | null; } {
  const parts = entry.split(sep);
  const at = parts.lastIndexOf("node_modules");
  if (at === -1) return { installed: false, sha: null, packageRoot: null };
  const packageRoot = parts.slice(0, at + 2).join(sep);
  const sha = /\+tar\.gz\+([0-9a-f]{40})(?:_|\/|$)/.exec(entry)?.[1] ?? null;
  return { installed: true, sha, packageRoot };
}

/**
 * How many tracked files at HEAD the pathspec matches, or `null` when git cannot say (the next step then reports that, by its own name).
 * @param given the checkout, the pathspec and the caller's reader
 * @param given.repoRoot the checkout
 * @param given.files the pathspec
 * @param given.run reads git's output, for tests
 */
export function trackedFileCount({ repoRoot, files, run }: { repoRoot: string; files: string[]; run?: (args: string[]) => string; }): number | null {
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
export function unreleasedFiles({ repoRoot, files, release, run }: { repoRoot: string; files: string[]; release: string; run?: (args: string[]) => string; }): string[] {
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
export function releaseRefOf({ repoRoot, run }: { repoRoot: string; run?: (args: string[]) => string; }): string | null {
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
export function commitsBehindOn({ repoRoot, files, run, against = MAIN_REF }: { repoRoot: string; files: string[]; run?: (args: string[]) => string; against?: string; }): number | null {
  const git = run ?? gitIn(repoRoot);
  try {
    const count = Number(git(["rev-list", "--count", `HEAD..${against}`, "--", ...files]).trim());
    return Number.isInteger(count) ? count : null;
  } catch (error) {
    void error;
    return null;
  }
}

/**
 * The work tree this module lives in, by asking git from the module's own directory, not by counting directories up, since that is a statement about one layout. `null` when the module is not inside a git work tree.
 * @param dir the directory to ask git from
 */
export function workTreeOf(dir: string): string | null {
  try {
    return gitIn(dir)(["rev-parse", "--show-toplevel"]).trim() || null;
  } catch (error) {
    void error;
    return null;
  }
}

const logToStderr = (line: string) => { process.stderr.write(`${line}\n`); };

/**
 * Refusing here would be the claim-refusal storm for every checkout without tags, so main ahead on the rule files is let through and logged, naming the files. Main unresolvable is still CANNOT ASK, because with no release and no main there is nothing to compare with at all.
 * @param given the checkout, the pathspec and the caller's reader and logger
 * @param given.root the checkout
 * @param given.spec the rule pathspec
 * @param given.run reads git's output, for tests
 * @param given.log where the let-through is logged
 */
function withoutRelease({ root, spec, run, log }: { root: string; spec: string[]; run?: (args: string[]) => string; log: (line: string) => void; }): string | null {
  const behind = commitsBehindOn({ repoRoot: root, files: spec, run });
  if (behind === null) return cannotAskWithoutRelease();
  if (behind === 0) return null;
  const moved = movedFiles({ repoRoot: root, files: spec, run });
  log(`stale-rule-guard: this checkout holds no release tag, so origin/main's ${behind} commit(s) on the rule files (${moved.length > 0 ? moved.join(", ") : spec.join(", ")}) `
    + "cannot be told from the release; not refusing.");
  return null;
}

function cannotAskWithoutRelease(): string {
  return "CANNOT ASK whether this checkout's copy of the rule is current: `origin/main` is not\n"
    + "  resolvable here and the checkout holds no release tag. A verdict computed from a rule that may\n"
    + "  have been replaced is worse than no verdict, so this refuses rather than assuming it is up to\n"
    + "  date. `git fetch --tags origin` and try again.";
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
export function movedFiles({ repoRoot, files, run, against = MAIN_REF }: { repoRoot: string; files: string[]; run?: (args: string[]) => string; against?: string; }): string[] {
  const git = run ?? gitIn(repoRoot);
  try {
    return git(["diff", "--no-renames", "--name-only", `HEAD...${against}`, "--", ...files])
      .split("\n").filter(Boolean);
  } catch (error) {
    void error;
    return [];
  }
}
