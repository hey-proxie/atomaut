/** The lines the board shows for a run stacked on its blockers, and for the rebase that keeps its stacked branch current. */
import type { OverlapStackRecord } from "../file-holds/overlap-stack.types.ts";
import { parsePull } from "../pull-url.ts";
import type { StackBaseRecord } from "../view-entry-types.types.ts";
import type { ViewEntry } from "../view-types-and-filters.ts";
import type { StackBase } from "./blocker-stacking.types.ts";

/**
 * What the board says about a run stacked on its blockers: each with its open pull request, such as "Stacked on NBF-1 #12", and each without one, which
 * is stacked on its branch alone, such as "Stacked on NBF-1 (branch `x`, no pull request yet)".
 * @param bases the blockers the run stacks on
 * @param overlap the run's overlap record, when it overlaps one of them
 */
export const stackNote = (bases: readonly StackBase[], overlap?: OverlapStackRecord): string =>
  `Stacked on ${bases.map((base) => `${stackedOnWords(base)}${overlap?.key === base.key ? ` ${overlapWhy(overlap)}` : ""}`).join(", ")}`;

/**
 * One base as the note names it: with its open pull request, or, without one, its branch alone. PURE.
 * @param base the base the run stacks on
 * @param base.key the blocker's key
 * @param base.url the blocker's open pull request, or null when it has none there
 * @param base.branch the branch the run builds on
 */
const stackedOnWords = ({ key, url, branch }: StackBase): string => (url === null ? `${key} (branch \`${branch}\`, no pull request yet)` : `${key} #${parsePull(url)?.number ?? url}`);

/**
 * Why a run overlaps the run it is stacked on, as the card says it: the first file they share, else that it claimed its whole repository. PURE.
 * @param overlap the overlap record
 * @param overlap.shared the first file the two runs share, or null when the whole repository is claimed
 */
const overlapWhy = ({ shared }: OverlapStackRecord): string => (shared === null ? "(same repository, files not known)" : `(overlaps \`${shared}\`)`);

/**
 * The commit a stack note names: its first seven characters, as git's own short form does. PURE.
 * @param sha the full commit hash
 */
const short = (sha: string): string => sha.slice(0, 7);

/** How many file names a conflict note names before it counts the rest. */
const CONFLICT_NOTE_FILES = 3;

/**
 * The file names a conflict is in, as the board shows them: the first few, then how many more there are. PURE.
 * @param files the paths of the files in conflict
 */
const conflictFiles = (files: readonly string[]): string => {
  const names = files.map((file) => file.slice(file.lastIndexOf("/") + 1));
  const shown = names.slice(0, CONFLICT_NOTE_FILES);
  return names.length <= CONFLICT_NOTE_FILES ? shown.join(", ") : `${shown.join(", ")} and ${names.length - CONFLICT_NOTE_FILES} more`;
};

/**
 * The line the board shows for a run stacked on a blocker's branch that atomaut keeps current, or null when there is nothing to say:
 * that a merge of the blocker's branch conflicted and the worker is resolving it, such as "Resolving a conflict with NBF-1 in pool.ts"; that the board's rounds
 * ran out before it was resolved; that the blocker's branch moved and it is merged in when the worker stops; or that it was merged in by atomaut, such as
 * "Merged NBF-1 into the branch by atomaut (abc1234 → def5678)". The run's status does not change for it. PURE.
 * The conflict note is said only while the run is handed back, since that is when Respond to review starts another round; a parked run at the cap has none to start.
 * @param entry the run
 */
export function rebaseNote(entry: ViewEntry): string | null {
  const base = entry.stackBase;
  if (base === undefined) return null;
  if (base.conflict !== undefined) return conflictRebaseNote(entry, base, base.conflict);
  if (base.seen !== undefined && entry.phase !== "finished") return `Will have ${base.key} merged in when the worker stops`;
  const merged = base.merged ?? base.rebased;
  if (merged !== undefined && merged.to === base.sha) return `Merged ${base.key} into the branch by atomaut (${short(merged.from)} → ${short(merged.to)})`;
  return null;
}

function conflictRebaseNote(entry: ViewEntry, base: StackBaseRecord, conflict: NonNullable<StackBaseRecord["conflict"]>): string | null {
  if (conflict.capped === undefined) return `Resolving a conflict with ${base.key} in ${conflictFiles(conflict.files)}`;
  return entry.handedBack === undefined ? null
    : `The board's ${conflict.capped} rounds are used up before the merge with ${base.key} was resolved: Respond to review starts another`;
}
