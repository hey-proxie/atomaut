// @ts-check
/**
 * PURE: the declaration is an argument and is never read here, so a test states its own.
 */
import { toolRepositoryIn } from "../project/project-config.ts";
import type { CodeRepository, Tracker } from "../project/project-config.types.ts";
import { splitRegionEntry } from "../region-paths/region-entries.ts";
import { productRegionsOf, rowKind } from "../work-gate/causes/rows-offer.ts";
import type { TrackerChoice, TrackerLookup } from "./row-tracker.types.ts";

/**
 * The tracker `entries` belong in. A product row goes to the home tracker, the first declared. An org row goes to the tracker declared under the tool's own key when there is one, else to the home tracker. A row whose every entry is in another declared `code` repository stays with the home tracker, because that work is not the tool's. A bare entry is not counted as another repository: a row written from inside the tool's own tree carries bare paths, and reading them as the home repository's would send the tool's own rows away. `unreadable` is set when the Region has no entries, so the caller can say the row went to the default tracker.
 * @param entries the row's Region entries, as `declaredRegionFiles` reads them
 * @param dora what `productRegionsOf` reads: the declaration's `code` and `dora` lists
 * @param trackers the declaration's `tracker` list, home first
 */
export function rowTracker(entries: string[] | null, dora: Parameters<typeof productRegionsOf>[0], trackers: readonly Tracker[]): TrackerChoice {
  const [home] = trackers;
  if (home === undefined) throw new Error("rowTracker: the declaration names no tracker, so there is nowhere to file a row.");
  const { kind, unreadable } = rowKind(entries, productRegionsOf(dora));
  const elsewhere = kind === "org" && entries !== null && entries.length > 0 && entries.every((entry) => doesNameOtherCodeRepository(entry, dora.code));
  const toolRepository = toolRepositoryIn(trackers);
  const org = kind === "org" && !elsewhere ? trackers.find((tracker) => tracker.repo === toolRepository) : undefined;
  return { tracker: org ?? home, unreadable };
}

/**
 * Whether a Region entry is prefixed with the key of a declared `code` repository that is not the tool's.
 * @param entry one of the row's Region entries
 * @param code the declaration's `code` repositories
 */
function doesNameOtherCodeRepository(entry: string, code: CodeRepository[]): boolean {
  const { key } = splitRegionEntry(entry);
  return key !== "" && code.some((repository) => repository.key === key && repository.repo !== toolRepositoryIn(code));
}

/**
 * `--tracker=<key>`: the declared tracker with that key, or the refusal naming every key that IS declared. The home tracker's key is the empty string, so `--tracker=` alone names it.
 * @param trackers the declaration's `tracker` list, home first
 * @param key the `--tracker=` value given on the command line
 */
export function trackerNamed(trackers: readonly Tracker[], key: string): TrackerLookup {
  const tracker = trackers.find((candidate) => candidate.key === key);
  if (tracker !== undefined) return { tracker };
  const declared = trackers.map((candidate) => `${JSON.stringify(candidate.key)} (${candidate.repo})`).join(", ");
  return { refusal: `row-file: \`--tracker=${key}\` names no declared tracker. Declared keys: ${declared}. Nothing was filed.` };
}
