/**
 * The checkout layout: the working copy compared with the newest release, or with `origin/main` when none is held.
 * A leaf, like the guard that calls it: `node:` builtins and local leaves only.
 */

import type { BehindTextPr, CheckoutPr, ReleasePr, UnreleasedNoteInputs, WithoutReleaseInputs } from "./checkout-copy.types.ts";
import { commitsBehindOn, movedFiles, releaseRefOf, trackedFileCount, unreleasedFiles, workTreeOf } from "./git-comparison.ts";
import { rulePathspec } from "./rule-files.ts";

const cannotAskNoTree = (directory: string) => `CANNOT ASK whether this checkout's copy of the rule is current: ${directory} is not inside a git work tree, so there is\n`
  + "  no repository to compare against `origin/main`. This refuses rather than assuming it is up to date.";

const cannotAskNothingTracked = (root: string, spec: string[]) => `CANNOT ASK whether this checkout's copy of the rule is current: the rule pathspec `
  + `(${spec.length === 0 ? "empty" : spec.join(", ")}) matches no tracked file in ${root}, so a count of "0 commits behind" would be read off\n`
  + "  nothing. The tool's own layout is not the one this guard was asked about; this refuses rather than assuming it is up to date.";

/** What `staleRuleReason` read of the caller, and where this module lives, for the checkout's own comparison. */
/**
 * THE CHECKOUT'S OWN REASON, compared with the release the host can run. A pathspec that matches no tracked file cannot say up to date, since the count it gives is zero and that zero reads nothing.
 * @param pr what the guard read of the caller, and this module's directory
 */
export function checkoutRefusal(pr: CheckoutPr): string | null {
  const root = pr.repoRoot ?? workTreeOf(pr.here);
  if (root === null) return cannotAskNoTree(pr.here);
  const spec = pr.files ?? rulePathspec(pr.ruleEntry, root);
  if (spec.length === 0 || trackedFileCount({ repoRoot: root, files: spec, run: pr.run }) === 0) return cannotAskNothingTracked(root, spec);
  const release = releaseRefOf({ repoRoot: root, run: pr.run });
  if (release === null) return withoutRelease({ root, spec, run: pr.run, log: pr.log });
  return behindOnRelease({ root, spec, run: pr.run, log: pr.log, release });
}

/** What the comparison with a held release runs over: the root, the pathspec, the caller's reader and logger, and the release. */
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
function noteUnreleased({ root, spec, run, log }: UnreleasedNoteInputs, release: string): void {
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
 * Refusing here would be the claim-refusal storm for every checkout without tags, so main ahead on the rule files is let through and logged, naming the files. Main unresolvable is still CANNOT ASK, because with no release and no main there is nothing to compare with at all.
 * @param given the checkout, the pathspec and the caller's reader and logger
 * @param given.root the checkout
 * @param given.spec the rule pathspec
 * @param given.run reads git's output, for tests
 * @param given.log where the let-through is logged
 */
function withoutRelease({ root, spec, run, log }: WithoutReleaseInputs): string | null {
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
