/**
 * What is read of single rows: when each package's move closed, and each merged row's tracker by its Region.
 */

import { toolRepositoryIn } from "../../../project/project-config.ts";
import type { ProjectDeclaration } from "../../../project/project-config.types.ts";
import { rowTracker } from "../../../row-file/row-tracker.ts";
import { declaredRegionFiles } from "../../../specs/region-paths.ts";
import { productRegionsOf, rowKind } from "../../../work-gate/causes/rows-offer.ts";
import type { Move, TrackerClass } from "../../aggregate/index.types.ts";
import { MOVES } from "../../aggregate/moves.ts";
import { isSpent } from "../github-budget.ts";
import { issueOf } from "./issue-reply.ts";
import type { MovesInput, TrackersInput } from "./row-reads.types.ts";

/**
 * The time each package's move row closed (#3967), from the row itself: one counted call each, made with `gh`. A stop of the budget leaves `at` null, printed `not held`, never a guess; any other failure is thrown.
 * The rows are those of the one project the packages left, which declares both of them in `code`. Any other project has no row of those numbers in `rowRepo`: nothing is asked and no move is reported (HEY-8).
 */
export function readMoves({ rowRepo, code, gh }: MovesInput): Move[] {
  const declaresBoth = MOVES.every((move) => code.some(({ repo }) => repo === move.repo));
  return (declaresBoth ? MOVES : []).map((move) => {
    try {
      const closedAt = issueOf(gh([`repos/${rowRepo}/issues/${move.row}`]), `repos/${rowRepo}/issues/${move.row}`).closed_at;
      return { ...move, at: closedAt ? Date.parse(closedAt) : null };
    } catch (error) {
      if (isSpent(error)) return { ...move, at: null };
      throw new Error(`gh api repos/${rowRepo}/issues/${move.row}: could not read when the move closed`, { cause: error });
    }
  });
}

/**
 * Each merged row's class by its Region. Where the tool has a tracker of its own, it is the tracker `row-file` files the row in (`rowTracker`); else the Region itself says (`rowKind`). One counted read of each row's body, until the budget is spent. A row the budget cut
 * is not in the map, and its week is PARTIAL. A Region that is missing or unreadable is `unclassified`, never read as org by default.
 * @param asked the rows to classify and what reads them
 * @param asked.rows the merged rows
 * @param asked.rowRepo the repository of the rows, as owner/name
 * @param asked.declaration the project's declaration
 * @param asked.gh the reader of gh api answers
 */
export function readTrackers(asked: TrackersInput): Map<number, TrackerClass> {
  const trackerOf = new Map<number, TrackerClass>();
  fillTrackers(trackerOf, asked);
  return trackerOf;
}

function fillTrackers(trackerOf: Map<number, TrackerClass>, { rows, rowRepo, declaration, gh }: Parameters<typeof readTrackers>[0]) {
  try {
    for (const row of rows) {
      const reply = gh([`repos/${rowRepo}/issues/${row}`]);
      trackerOf.set(row, trackerClassOf(issueOf(reply, `repos/${rowRepo}/issues/${row}`).body ?? null, declaration));
    }
  } catch (error) {
    if (!isSpent(error)) throw error;
  }
}

function trackerClassOf(body: string | null, declaration: ProjectDeclaration): TrackerClass {
  if (typeof body !== "string") return "unclassified";
  const entries = declaredRegionFiles(body);
  const toolRepository = toolRepositoryIn(declaration.tracker);
  if (toolRepository === null) return classByRegion(entries, declaration);
  const { tracker, unreadable } = rowTracker(entries, declaration, declaration.tracker);
  if (unreadable) return "unclassified";
  return tracker.repo === toolRepository ? "org" : "product";
}

/**
 * The class of a row where the tool has no tracker of its own: every row is filed in the home tracker then, so only the Region tells the two classes apart.
 * A declaration with no releasable path says nothing about which rows are org, and no row is read as org by default.
 * @param entries the row's Region entries
 * @param declaration the project's declaration
 */
function classByRegion(entries: string[] | null, declaration: ProjectDeclaration): TrackerClass {
  const regions = productRegionsOf(declaration);
  const { kind, unreadable } = rowKind(entries, regions);
  if (unreadable) return "unclassified";
  return regions.length === 0 ? "product" : kind;
}
