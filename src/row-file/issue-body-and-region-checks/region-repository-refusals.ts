/**
 * The refusals of a `## Region` against the repository it names: no file at all, a keyed repository spelled bare, a top-level directory that repository does not have.
 */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";

import { cloneOfKey } from "../../claim-stall/stall-causes-and-claim-readings.ts";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { HOME_CHECKOUT, homeProjectDeclaration } from "../../project/project-config.ts";
import { regionPathTokens, splitRegionEntry } from "../../region-paths/region-entries.ts";
import { declaresNoCommit } from "../../region-paths/region-section.ts";
import { declaredRegionFiles } from "../../specs/region-paths.ts";
import type { AbsentRegionTopDirectoryDependencies, BareKeyedRegionDependencies, TopDirectoryEntry } from "./region-repository-refusals.types.ts";

/** The sentence a row uses to say which repository its paths are relative to (``The repository is **`a11ign/agent-org`**``). */
const STATED_REPOSITORY = /\brepository is\s+\*{0,2}`([\w.-]+\/[\w.-]+)`/i;

/**
 * THE REPOSITORY A ROW SAYS ITS PATHS ARE RELATIVE TO, or `undefined` when it says none. Exported so `pr-open` reads the
 * sentence the filing check reads, and not a second copy of its shape that could disagree.
 * @param body the row's body
 */
export const statedRepository = (body: string): string | undefined => STATED_REPOSITORY.exec(body)?.[1];

/**
 * A `--ready` row whose Region names a top-level directory its repository does not have is refused here, before `gh` runs: such a row is claimed and worked before anyone reads the path back.
 * A keyed entry with no clone declared on this host is not read, because refusing it would stop every keyed row filing. An unreadable clone is a refusal, not a pass: a failed `git ls-tree` is "could not tell", and this file refuses on silence.
 * @param body the row's body
 * @param [deps] every read is injectable; absent, it is the real one
 * @param deps.code the project's code repositories, each with its key and repo
 * @param deps.trackerRepo the tracker's repository, named in the refusal
 * @param deps.checkoutOf where a repository's clone is, or null when none is declared
 * @param deps.topLevelState whether origin/main has the directory at its root, or null when git cannot say
 * @param deps.present whether a clone is on this disk
 * @param deps.act the command the refusal names: `promote` when a backlog row is promoted to Ready
 */
export function absentRegionTopDirectoryReason(body: string, { code = homeProjectDeclaration().code, trackerRepo: trackerRepository = homeProjectDeclaration().repo,
  checkoutOf = checkoutOfKey, topLevelState = repositoryHasTopLevelDirectory, present = existsSync, act = "file --ready" }: AbsentRegionTopDirectoryDependencies = {}): string | null {
  const reads = { code, trackerRepo: trackerRepository, checkoutOf, topLevelState, present, act };
  for (const token of regionPathTokens(body)) {
    const reason = absentTopDirectoryOfToken(token, reads);
    if (reason !== null) return reason;
  }
  return null;
}

type TopDirectoryReads = Required<NonNullable<Parameters<typeof absentRegionTopDirectoryReason>[1]>>;

/**
 * Reads one Region entry against its repository's clone. A clone that is not on this disk is skipped, as an undeclared one is, because the CI runner has no clone to read. A file at the root, which a backticked entry can be, names no directory.
 * @param token the Region entry, keyed or bare
 * @param reads the readers the check is given
 */
function absentTopDirectoryOfToken(token: string, reads: TopDirectoryReads): string | null {
  const { key, path } = splitRegionEntry(token);
  const repository = reads.code.find((entry) => entry.key === key);
  if (repository === undefined) return null;
  const checkout = reads.checkoutOf(key);
  if (checkout === null || !reads.present(checkout) || !path.includes("/")) return null;
  const top = path.split("/", 1)[0];
  const has = reads.topLevelState(checkout, top);
  if (has === null) return unreadableTopDirectoryReason({ token, top, repo: repository }, reads.act);
  return has ? null : missingTopDirectoryReason({ token, top, repo: repository }, reads);
}

function unreadableTopDirectoryReason({ token, top, repo }: TopDirectoryEntry, act: string): string {
  return `REFUSING to ${act} -- could not read origin/main of ${repo.repo} to see whether it has \`${top}/\`, so \`${token}\` `
    + "cannot be checked (#855). Fetch origin, then file again.";
}

function missingTopDirectoryReason({ token, top, repo }: TopDirectoryEntry, reads: TopDirectoryReads): string {
  const where = whereTopDirectoryIs({ top, repo }, reads);
  return `REFUSING to ${reads.act} -- the \`## Region\` names \`${token}\`, but ${repo.repo} (the repository this entry builds in) has no `
    + `top-level \`${top}/\`. The tracker is ${reads.trackerRepo}. ${where} (#855).`;
}

function whereTopDirectoryIs({ top, repo }: Omit<TopDirectoryEntry, "token">, { code, checkoutOf, topLevelState }: TopDirectoryReads): string {
  const holders = code.filter((other) => other.key !== repo.key).filter((other) => {
    const found = checkoutOf(other.key);
    return found !== null && topLevelState(found, top) === true;
  }).map((other) => other.repo);
  return holders.length === 0
    ? `No declared repository has \`${top}/\`, so the path is wrong, not in another repository.`
    : `${holders.join(", ")} ${holders.length === 1 ? "has" : "have"} \`${top}/\`: file the row there, or key the path to that repository.`;
}

/**
 * Where a repository's clone is: the project's first repository is `HOME_CHECKOUT`; a keyed one is `host.json`'s `clones.<key>`, or `null`.
 * @param key the repository's key, empty for the project's first repository
 */
export function checkoutOfKey(key: string): string | null {
  if (key === "") return HOME_CHECKOUT;
  const clone = cloneOfKey(key);
  return "clone" in clone ? clone.clone : null;
}

/**
 * Does `origin/main` of the checkout have `top` at its root? `null` when git cannot say (never a silent `false`).
 * @param checkout the clone's path
 * @param top the top-level directory's name
 */
export function repositoryHasTopLevelDirectory(checkout: string, top: string): boolean | null {
  try {
    return execFileSync("git", ["-C", checkout, "ls-tree", "--name-only", "origin/main", "--", top],
      { encoding: "utf8", env: sandboxGitEnvironment() }).trim() !== "";
  } catch {
    return null;
  }
}

/**
 * A Region in a keyed repository must spell its key, or `pr-open` refuses every path of the PR that finishes the row. A bare path is read as the project's first repository's tree, so a row that names a keyed repository would have its paths read as outside the Region. Said here, while the filer still holds the row.
 * Only a stated repository is read, so a body that names none, or a prose mention of another repository, is never refused.
 * @param body the row's body
 * @param [deps] the seams the check is read with; absent, the real ones
 * @param deps.code the project's code repositories, each with its key and repo
 */
export function bareKeyedRegionReason(body: string, { code = homeProjectDeclaration().code }: BareKeyedRegionDependencies = {}): string | null {
  const stated = statedRepository(body);
  const keyed = code.find((entry) => entry.key !== "" && entry.repo === stated);
  if (keyed === undefined) return null;
  const bare = (declaredRegionFiles(body) ?? []).filter((entry) => splitRegionEntry(entry).key === "");
  if (bare.length === 0) return null;
  const example = `${keyed.key}:${bare[0]}`;
  return `REFUSING to file -- the body says its repository is ${keyed.repo}, but ${bare.length} \`## Region\` entr(ies) are spelled bare: `
    + `${bare.join(", ")}. A bare path is the project's FIRST repository's tree, so \`pr-open --repo ${keyed.repo}\` would read every `
    + `changed path of the PR as outside the Region. Prefix each with the repository's key: \`${example}\` (#3056).`;
}

/**
 * A Region that names no file is refused unless it says its deliverable is not a commit. A Region naming no path reserves nothing under B4, so a row that simply forgot its paths is indistinguishable from one that has none, and nobody can route around it.
 * The Region section alone is read, since a declaration that can be made accidentally somewhere else is the easy path past this check. The declaration is read through the shared `declaresNoCommit`, not a regex, so the two readers cannot disagree.
 * @param body the row's body
 */
export function regionRefusalReason(body: string): string | null {
  if (((declaredRegionFiles(body) ?? []).length > 0) || declaresNoCommit(body)) return null;
  return "REFUSING to file -- the `## Region` section names no file, and nothing says that is deliberate. "
    + "A Region naming no path reserves nothing under B4, so a row that simply FORGOT its paths is "
    + "indistinguishable from one that has none, and nobody can route around it. Either name the files "
    + "this row will change, or write `its deliverable is not a commit` in the Region section -- which is "
    + "the sentence #989's in-build rule already uses for a settings change, a ruling, or a measurement "
    + "posted on the row.";
}
