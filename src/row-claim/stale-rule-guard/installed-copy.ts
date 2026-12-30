/**
 * The installed layout: the copy under `node_modules/` compared, through GitHub, with `main`.
 * A leaf, like the guard that calls it: `node:` builtins and local leaves only.
 */

import { sep } from "node:path";

import type { InstalledLayout, InstalledStaleInputs, MovedRuleInputs } from "./installed-copy.types.ts";
import { rulePathspec } from "./rule-files.ts";

/** The repository an installed copy of the rule was made from: the one `compare` is asked about. */
export const REPOSITORY = "a11ign/agent-org";

/** GitHub's compare lists at most 300 files: a list that long may have been cut, and a cut list cannot clear anything. */
const COMPARE_FILE_CAP = 300;

/**
 * Does a changed path fall under the rule pathspec? Entries ending `/` are directories, the rest are files.
 * @param file a changed path, repo-relative
 * @param spec the rule pathspec
 */
const isUnderPathspec = (file: string, spec: string[]) => spec.some((entry) => (entry.endsWith("/") ? file.startsWith(entry) : file === entry));

const cannotAskInstalled = (entry: string, why: string) => `CANNOT ASK whether the INSTALLED copy of the rule (${entry}) is current: ${why}\n`
  + "  This refuses rather than assuming it is up to date.";

/**
 * The installed layout: the tool lives under `node_modules/`, so the consumer's repository holds no copy of the rule, and the question goes to the repository the installed copy came from, narrowed to the rule files. It is still compared with `main` and not the newest release, since naming the release would take a second GitHub call in a pre-install leaf.
 * @param given the installed copy's entry, commit and package root, and the question for GitHub
 * @param given.entry the installed `row-claim.ts`
 * @param given.sha the commit the installed copy was built from, or `null` when the install directory names none
 * @param given.packageRoot the installed package's root
 * @param given.compare asks GitHub how `sha` compares with `main`, or `null` when it cannot; the guard spawns no `gh`, so the caller supplies it
 */
export function installedStaleReason({ entry, sha, packageRoot, compare }: InstalledStaleInputs): string | null {
  if (sha === null) return cannotAskInstalled(entry, "the install directory names no commit, so there is nothing to compare with `main`.");
  if (compare === undefined) return cannotAskInstalled(entry, "nothing was given to ask GitHub with, so there is nothing to compare with `main`.");
  const result = compare(sha);
  if (result === null) return cannotAskInstalled(entry, `GitHub could not compare ${sha.slice(0, 12)} with ${REPOSITORY}'s main (offline, no \`gh\` token, or an unknown commit).`);
  if (result.status === "identical" || result.status === "behind") return null;
  return movedRuleReason({ entry, sha, packageRoot, result });
}

function movedRuleReason({ entry, sha, packageRoot, result }: MovedRuleInputs): string | null {
  const spec = rulePathspec(entry, packageRoot);
  const moved = result.files.filter((file) => isUnderPathspec(file, spec));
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
export function installedLayoutOf(entry: string): InstalledLayout {
  const parts = entry.split(sep);
  const at = parts.lastIndexOf("node_modules");
  if (at === -1) return { installed: false, sha: null, packageRoot: null };
  const packageRoot = parts.slice(0, at + 2).join(sep);
  const sha = /\+tar\.gz\+([0-9a-f]{40})(?:_|\/|$)/.exec(entry)?.[1] ?? null;
  return { installed: true, sha, packageRoot };
}
