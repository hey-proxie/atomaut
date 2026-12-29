/**
 * The Roadmap value a filed row owes its epic's board field: planned before anything is filed, then set on the row's board item and read back after it.
 */
import { attempt } from "../../lib/attempt.ts";
import { rows } from "../../plugins/rows.ts";
import type { Tracker } from "../issue-body-and-region-checks.types.ts";
import type { defaultRun } from "../issue-body-and-region-checks/command-run.ts";
import { ROADMAP_FIELD, ROADMAP_FLAG } from "../issue-body-and-region-checks/filing-flags.ts";
import { epicRoadmapValue } from "../roadmap-value-reading.ts";
import type { RoadmapField, RoadmapItem } from "../roadmap-value-reading.types.ts";
import type { RoadmapPlan } from "../title-kind-and-label-refusals.types.ts";
import { parentFromArgv, parentRef, roadmapFromArgv } from "../title-kind-and-label-refusals/parent-and-roadmap-arguments.ts";
import type { RoadmapAsk, RoadmapReads, RoadmapRuns, RoadmapSet, RoadmapTarget, RoadmapWrite } from "./roadmap-value.types.ts";

/**
 * `--roadmap=` with no `--parent=` is refused: the value comes from the epic. Pure, so it is asked before anything is read.
 * @param argv the command's arguments
 * @returns the refusal, or `null` when the flags agree
 */
export function roadmapWithoutParentRefusal(argv: string[]): string | null {
  if (roadmapFromArgv(argv) === null || parentFromArgv(argv) !== null) return null;
  return `row-file: REFUSING to file -- \`${ROADMAP_FLAG}\` is given with no \`--parent=\`. The Roadmap value comes from the epic a row is filed under, so a row with no `
    + "epic has nothing to take it from. Pass `--parent=<epic>`, or drop the flag. Nothing was filed.";
}

/**
 * #516: WHAT THE FILING OWES THE BOARD'S `Roadmap` FIELD, decided BEFORE anything is filed so a refusal leaves nothing behind.
 * No `--parent=` and no flag: nothing. A parent whose epic has a value: `--roadmap=` must name one of the board's options, and is refused with
 * the list when absent or unknown. A parent whose epic has NO value: nothing changes (a `--roadmap=` given anyway is still checked and set,
 * since an ignored flag that reports success is the defect `refuseUnknownFlags` exists to prevent).
 * @param argv the filing's arguments, from which `--parent=` and `--roadmap=` are read
 * @param tracker the tracker the row is filed into
 * @param dependencies the injected reads
 * @param dependencies.run the `gh` call, the real one unless a test hands it another
 * @param dependencies.roadmapItems the reader of a row's board items
 * @param dependencies.roadmapField the reader of the board's Roadmap field
 * @returns
 */
export function roadmapPlan(argv: string[], tracker: Tracker, dependencies: RoadmapReads): RoadmapPlan {
  const parent = parentFromArgv(argv);
  if (parent === null) return { set: null, warning: null };
  const given = roadmapFromArgv(argv);
  const ref = parentRef(parent, tracker.repo);
  if (ref === null) return { refusal: `row-file: REFUSING to file -- \`--parent=${parent}\` is not a row number, an issue URL or \`owner/repo#n\`, so its Roadmap value cannot be read. Nothing was filed.` };
  const epic = attempt(() => epicRoadmapValue(dependencies.roadmapItems(ref, dependencies.run), tracker));
  if (!epic.ok) return unreadEpicRefusal(ref, epic.error);
  if (given === null && epic.value === null) return { set: null, warning: null };
  return plannedValue({ ref, tracker, given, epicValue: epic.value }, dependencies);
}

function unreadEpicRefusal(ref: RoadmapAsk["ref"], error: unknown): RoadmapPlan {
  return { refusal: `row-file: REFUSING to file -- could not read the Roadmap value of ${ref.repo}#${ref.number}, so whether this row owes one is unknown: ${(error as Error).message}. Nothing was filed.` };
}

function plannedValue(asked: RoadmapAsk, dependencies: Parameters<typeof roadmapPlan>[2]): RoadmapPlan {
  const read = attempt(() => dependencies.roadmapField(asked.tracker, dependencies.run));
  if (!read.ok) return unreadFieldRefusal(asked.tracker, read.error);
  const field = read.value;
  if (field === null) return missingFieldRefusal(asked);
  const option = asked.given === null ? undefined : optionNamed(field, asked.given);
  if (option === undefined) return unnamedOptionRefusal(asked, field);
  return { set: { field, option }, warning: differingValueWarning(asked, option.name) };
}

function unreadFieldRefusal(tracker: Tracker, error: unknown): RoadmapPlan {
  return { refusal: `row-file: REFUSING to file -- could not read the \`${ROADMAP_FIELD}\` field of ${tracker.board.owner}/projects/${tracker.board.number}: ${(error as Error).message}. Nothing was filed.` };
}

function missingFieldRefusal({ ref, tracker, epicValue }: RoadmapAsk): RoadmapPlan {
  return { refusal: `row-file: REFUSING to file -- ${tracker.board.owner}/projects/${tracker.board.number} has no \`${ROADMAP_FIELD}\` field, so a row filed under ${ref.repo}#${ref.number} (${epicValue === null ? "no value" : `\`${epicValue}\``}) cannot be given one. Nothing was filed.` };
}

function optionNamed(field: RoadmapField, given: string) {
  return field.options.find((o) => o.name === given.trim())
    ?? field.options.find((o) => o.name.toLowerCase() === given.trim().toLowerCase());
}

function unnamedOptionRefusal({ ref, given, epicValue }: RoadmapAsk, field: RoadmapField): RoadmapPlan {
  const names = field.options.map((option) => `\`${option.name}\``).join(", ");
  const said = given === null ? `its epic ${ref.repo}#${ref.number} carries \`${ROADMAP_FIELD}\` = \`${epicValue}\`, and \`${ROADMAP_FLAG}<option>\` is absent`
    : `\`${ROADMAP_FLAG}${given}\` names no option of the project`;
  return { refusal: `row-file: REFUSING to file -- ${said}. Every row filed under a roadmap epic is given its value (a11ign#928); name one of: ${names}. Nothing was filed.` };
}

function differingValueWarning({ ref, epicValue }: RoadmapAsk, optionName: string): string | null {
  return epicValue === null || epicValue === optionName
    ? null : `row-file: WARNING -- \`${ROADMAP_FLAG}${optionName}\` differs from ${ref.repo}#${ref.number}'s \`${ROADMAP_FIELD}\` (\`${epicValue}\`); the row is given the one you named.`;
}

/**
 * #516: SET THE VALUE ON THE ROW'S ITEM ON THE BOARD IT WAS BOARDED TO, and read it back. A failed set, or a read-back that disagrees, is a
 * failure the caller reports and exits non-zero on; it is never a warning. `null` is success.
 * @param write the row, the board field and option to set, and the seams this call injects
 * @param write.issueNumber the row's issue number
 * @param write.tracker the tracker the row belongs to
 * @param write.set the board field, by its project and field ids, and the option to set, by id and name
 * @param write.run the `gh` call, the real one unless a test hands it another
 * @param write.roadmapItems the reader of the row's board items
 * @returns
 */
export function setRoadmapValue(write: RoadmapWrite): string | null {
  const { issueNumber, tracker, set, run, roadmapItems } = write;
  try {
    return setThenReadBack({ issueNumber, tracker, set }, { run, roadmapItems });
  } catch (error) {
    return (error as Error).message;
  }
}

function setThenReadBack({ issueNumber, tracker, set }: RoadmapTarget, dependencies: RoadmapRuns): string | null {
  const itemOnBoard = () => dependencies.roadmapItems({ repo: tracker.repo, number: issueNumber }, dependencies.run).find((item) => isOnBoardOf(item, tracker));
  const item = itemOnBoard();
  if (item === undefined) return `#${issueNumber} is not an item of ${tracker.board.owner}/projects/${tracker.board.number}`;
  setItemValue(item.id, set, dependencies.run);
  const after = itemOnBoard()?.value ?? null;
  return after === set.option.name ? null : `the read-back shows \`${ROADMAP_FIELD}\` = ${after === null ? "no value" : `\`${after}\``}, not \`${set.option.name}\``;
}

function isOnBoardOf(item: RoadmapItem, { board }: Tracker): boolean {
  return item.number === board.number && item.owner.toLowerCase() === board.owner.toLowerCase();
}

function setItemValue(itemId: string, set: RoadmapSet, run: typeof defaultRun): void {
  const code = rows();
  code.setBoardItemOption({ itemId, projectId: set.field.projectId, fieldId: set.field.fieldId, optionId: set.option.id, run: code.argumentsRunOf(run) });
}
