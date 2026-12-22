/**
 * Split out of `src/row-file/title-kind-and-label-refusals.ts` so both files stay within 500 lines (max-lines burndown).
 * Moved: directoryTouchesLane, duplicateTitleRefusal, issueNumberFromUrl, kindRefusal, kindValuesFromArgv, laneLabelsFor, milestoneRefusal. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { REPO } from "../project-identity.ts";
import { inLane } from "../lane-ownership.ts";
import {
  OUT_OF_RELEASE_LABEL as OUT_OF_RELEASE, LANE_PREFIX, LANE_ANY_LABEL,
} from "../project-vocabulary.ts";
import {
  ALLOW_SAME_TITLE_FLAG, KIND_FLAG, KIND_LABELS, openRowTitled, titleFromArgv, type Tracker,
} from "./issue-body-and-region-checks.ts";

/**
 * #4294: THE REFUSAL AT THE DOOR for a title an open row in the SAME tracker already carries -- the second copy of a filing run launched twice.
 * `null` lets the filing go on: no title, the override given, or no open row has it. A read that failed refuses: it cannot say there is no twin.
 * @param argv @param {Tracker} tracker @param {(cmd: string, args: string[]) => string} run
 * @returns
 */
export function duplicateTitleRefusal(argv: string[], tracker: Tracker, run: (cmd: string, args: string[]) => string): string | null {
  const title = titleFromArgv(argv);
  if (title === null || argv.includes(ALLOW_SAME_TITLE_FLAG)) return null;
  const found = openRowTitled(title, tracker.repo, run);
  if (found === null) return null;
  if (found === "unreadable") {
    return `row-file: REFUSING to file -- the open rows of ${tracker.repo} could not be read, so whether one already has the title "${title.trim()}" is unknown. `
      + `Nothing was filed. Run it again; to file without the check, pass \`${ALLOW_SAME_TITLE_FLAG}\` (#4294).`;
  }
  return `row-file: REFUSING to file -- an open row #${found.number} already has this title ("${title.trim()}") in ${tracker.repo}. If this is a retry, `
    + `#${found.number} is the row you filed. To file a second row on purpose, change the title or pass \`${ALLOW_SAME_TITLE_FLAG}\`. Nothing was filed (#4294).`;
}

/**
 * The refusal for a `--kind` this tool does not know, or null. Before anything is filed.
 * @returns
 */
export function kindRefusal(argv: string[]): string | null {
  const unknown = kindValuesFromArgv(argv).filter((value) => !Object.hasOwn(KIND_LABELS, value));
  if (unknown.length === 0) return null;
  return `row-file: REFUSING to file -- \`--kind ${unknown.join(", ")}\` is not a kind this tool knows (${Object.keys(KIND_LABELS).join(", ")}). `
    + "Nothing was filed (#4123).";
}

/**
 * Every `--kind` value given, in either spelling (`--kind X`, `--kind=X`); a `--kind` with nothing after it is the empty string.
 * @returns
 */
export function kindValuesFromArgv(argv: string[]): string[] {
  return argv.flatMap((arg, i) => arg === KIND_FLAG ? [argv[i + 1] ?? ""] : arg.startsWith(`${KIND_FLAG}=`) ? [arg.slice(KIND_FLAG.length + 1)] : []);
}

/**
 * The refusal, FOLLOWABLE: it names both doors and, where it can, the exact milestones to choose from.
 * Following it must pass -- `row-file.test.ts` files again using this message's own suggestion.
 *
 * IT NEVER GUESSES ONE. A milestone chosen by a tool looks decided, and a wrong one is worse than an
 * absent one because the health check goes quiet. Nothing in a row -- its labels, its parent, its Region --
 * determines a release; a person picks.
 * @param milestones @param {string} [repo] the tracker whose milestones these are (#4078); the home repository by default
 * @returns
 */
export function milestoneRefusal(milestones: string[] | null, repo: string = REPO): string {
  // THE UNREADABLE CASE GETS ITS OWN LINE, not the list's slot -- worker-capture's review of #1016. Reading
  // `--milestone <one of the milestone list could not be read, so pick from ...>` is garbage inside angle
  // brackets, and it is the one case where the reader cannot see the list either, so the message is doing
  // the most work exactly where it read worst.
  const either = milestones === null
    ? `  Either: --milestone <a milestone> -- the list could not be read from here; \`gh api repos/${repo}`
      + "/milestones --jq '.[].title'` prints it"
    : `  Either: --milestone <one of ${milestones.map((m) => `"${m}"`).join(", ")}>`;
  return "row-file: REFUSING to file a row that declares no release -- nothing was sent to GitHub.\n"
    + "  The org's health check reads a row with neither a milestone nor `" + OUT_OF_RELEASE + "` as a "
    + "finding within thirty minutes, so a row filed without one is incomplete the moment it lands.\n"
    + `${either}\n`
    + `  Or:     --label ${OUT_OF_RELEASE}, if this row is genuinely outside the release.`;
}

/**
 * #883: which `lane:<owner>` label(s) this row's Region section touches -- derived from the SAME
 * `docs/lane-ownership.json` `workflow-lane-check.mjs`'s merge guard reads, via that file's own exported
 * `inLane` predicate, never a second, hand-typed opinion. That is the whole point rather than an
 * implementation choice: a hand-typed lane label can disagree with the guard that refuses the branch,
 * and then the row is worse than unlabelled -- it tells a lane it may take work the guard will reject
 * after the work is done. One source, and the label cannot disagree with the refusal.
 *
 * A REGION TOUCHING MULTIPLE LANES NAMES ALL OF THEM -- #883's own acceptance: "a Region touching two
 * lanes is a fact, not a coin toss... silently picking one is how a row ends up in a lane that cannot
 * merge it." A Region touching no lane's paths at all gets `lane:any`, a real answer (most tooling rows
 * are genuinely anybody's own), never a fallback standing in for "could not tell."
 *
 * `except` is subtracted the way the retired `laneVerdict` subtracted it: a path excepted from a lane (a
 * generated file whose source lives elsewhere) must not pull that lane's label onto a row just because
 * the file happens to sit under the lane's directory.
 * @returns
 */
export function laneLabelsFor(regionFiles: string[], lanes: { lanes: import("../lane-ownership.ts").Lane[]; }): string[] {
  const owners = lanes.lanes
    // #3254: a review-only lane protects its owner's REVIEW (CODEOWNERS carries that), not the right to author, so it
    // derives no label. A Region that also touches another lane keeps that lane's label; one touching only this
    // lane is `lane:any`. A row that needs a decision only the owner can make is labelled `lane:<owner>` by hand.
    .filter((lane) => lane.reviewOnly !== true)
    .filter((lane) => regionFiles.some((f) => (f.endsWith("/") ? directoryTouchesLane(f, lane.paths)
      : inLane(f, lane.paths) && !inLane(f, lane.except ?? []))))
    .map((lane) => lane.owner);
  return owners.length > 0 ? owners.map((owner) => `${LANE_PREFIX}${owner}`) : [LANE_ANY_LABEL];
}

/**
 * #941: a Region DIRECTORY (`.github/`) touches a lane whose paths lie inside it, or that it lies inside
 * (`.github/workflows/nested/`). Read as a file, `.github/` is in no lane's prefix, and a row declaring the
 * whole directory would have been labelled `lane:any` by omission. An `except` names a file, so it cannot
 * cover a directory.
 * @param directory ends in `/` @param {string[]} paths the lane's own prefixes and files
 */
function directoryTouchesLane(directory: string, paths: string[]) {
  return paths.some((path) => path.startsWith(directory) || (path.endsWith("/") && directory.startsWith(path)));
}

/**
 * The issue number from `gh issue create`'s own stdout -- a bare URL, nothing else, on success. `null`
 * for anything that does not end in `/issues/<digits>`, so a caller can tell "filed, but I could not
 * read back what number it got" from a genuine number, rather than guessing.
 * @returns
 */
export function issueNumberFromUrl(output: string): number | null {
  const match = /\/issues\/(\d+)\s*$/.exec(output.trim());
  return match ? Number(match[1]) : null;
}
