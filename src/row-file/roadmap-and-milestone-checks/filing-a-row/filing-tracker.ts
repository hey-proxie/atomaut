/**
 * The tracker a row is filed in, chosen before anything reads a repository: `--tracker=`, or the one its Region names.
 */
import { flagValue } from "../../../lib/cli-flags.ts";
import { rowTracker, trackerNamed } from "../../../row-tracker.ts";
import { declaredRegionFiles } from "../../../specs/region-paths.ts";
import type { Tracker } from "../../issue-body-and-region-checks.types.ts";
import { TRACKER_FLAG } from "../../issue-body-and-region-checks/filing-flags.ts";
import { absentRegionTopDirectoryReason } from "../../issue-body-and-region-checks/region-repository-refusals.ts";
import { boardingFor } from "../../title-kind-and-label-refusals/board-choice.ts";
import type { TrackerDeclaration } from "../index.types.ts";
import type { TrackerChoice } from "./filing-tracker.types.ts";

export function trackerForFiling(argv: string[], body: string, declaration: Parameters<typeof chooseTracker>[2]): TrackerChoice {
  const chosen = chooseTracker(argv, body, declaration);
  if ("refusal" in chosen || boardingFor(argv).status !== "Ready") return chosen;
  const absent = absentRegionTopDirectoryReason(body, { code: declaration.code, trackerRepo: chosen.tracker.repo });
  return absent ? { refusal: absent } : chosen;
}

/**
 * The tracker this row is filed in: `--tracker=<key>` when given, else the one `rowTracker` reads off its Region. A key the project does not declare is refused before anything is filed, naming the keys it does.
 * The `note` is the one line printed when the Region could not be read and a choice was made: with one declared tracker there is no choice, and an explicit `--tracker=` never reads the Region.
 * @param argv the filing's arguments, from which `--tracker=` is read
 * @param body the row's body, read for its `## Region` section
 * @param declaration the project's declaration, whose trackers are the choices
 * @returns the tracker with the note to print, or the refusal
 */
export function chooseTracker(argv: string[], body: string, declaration: Parameters<typeof rowTracker>[1] & TrackerDeclaration): TrackerChoice {
  const key = flagValue(argv, "tracker");
  if (key !== undefined) {
    const named = trackerNamed(declaration.tracker, key);
    return "refusal" in named ? named : { tracker: named.tracker, note: null };
  }
  const { tracker, unreadable } = rowTracker(declaredRegionFiles(body), declaration, declaration.tracker);
  return { tracker, note: unreadable ? unreadRegionNote(tracker, declaration) : null };
}

function unreadRegionNote(tracker: Tracker, declaration: TrackerDeclaration): string | null {
  if (declaration.tracker.length <= 1) return null;
  return `row-file: the Region could not be read (it names no path), so the row went to the org tracker, ${tracker.repo}. `
    + `Name the tracker with \`${TRACKER_FLAG}<key>\` if that is wrong.`;
}
