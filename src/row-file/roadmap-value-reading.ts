/**
 * Reads the `Roadmap` value of a filed row's epic: the epic's own project items, the board's Roadmap field and the value an epic holds.
 */
import { rows } from "../plugins/rows.ts";
import type { Tracker } from "./issue-body-and-region-checks.types.ts";
import type { defaultRun } from "./issue-body-and-region-checks/command-run.ts";
import { ROADMAP_FIELD } from "./issue-body-and-region-checks/filing-flags.ts";
import type { IssueRef, RoadmapField, RoadmapItem } from "./roadmap-value-reading.types.ts";

/**
 * The roadmap value: every row filed under a roadmap epic is linked to it and given the epic's `Roadmap` value on the project it is boarded to, in any repository.
 * A read that fails is a refusal, never "the epic has no value": absence is not proof, and a filing that guessed would file the row without the value it exists to give.
 * Every read goes through `run` (or the injected readers), so a test needs no token.
 */

/**
 * Every project item of one issue with its `Roadmap` value, paged. THROWS on a failed call or an unexpected shape.
 * @param issue the issue whose items are read
 * @param issue.repo the repository the issue is in
 * @param issue.number the issue's number
 * @param run the runner that reads the items
 * @returns the issue's project items, each with its Roadmap value
 */
export function roadmapItemsOf(issue: IssueRef, run: typeof defaultRun): RoadmapItem[] {
  const { argumentsRunOf, roadmapItemsOf: itemsOf } = rows();
  return itemsOf({ repo: issue.repo, number: issue.number, field: ROADMAP_FIELD, run: argumentsRunOf(run) });
}

/**
 * The `Roadmap` field of a tracker's board, with the ids a write needs and the OPTIONS the project holds now, read live since others add options. `null` when the board has no such single-select field; THROWS when the board cannot be read.
 * @param tracker the tracker whose board is read
 * @param run the runner that reads the field
 * @returns the field, or null when the board has none
 */
export function roadmapFieldOf(tracker: Tracker, run: typeof defaultRun): RoadmapField | null {
  const { argumentsRunOf, roadmapFieldOf: fieldOf } = rows();
  return fieldOf({ owner: tracker.board.owner, boardNumber: tracker.board.number, field: ROADMAP_FIELD, run: argumentsRunOf(run) });
}

/**
 * The epic's value: the one on the row's own board when it has one, else the first value on any project it is boarded to.
 * @param items the epic's project items, each with its Roadmap value
 * @param tracker the tracker the row is filed in
 * @returns the value, or null when no project holds one
 */
export function epicRoadmapValue(items: RoadmapItem[], tracker: Tracker): string | null {
  const own = items.find((item) => item.number === tracker.board.number && item.owner.toLowerCase() === tracker.board.owner.toLowerCase());
  return own?.value ?? items.find((item) => item.value !== null)?.value ?? null;
}
