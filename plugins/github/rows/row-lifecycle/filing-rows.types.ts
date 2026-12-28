import type { RowsRun } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";

export type ItemArguments = { owner: string; value: string | null };

/** The arguments of `blockerRowOf`. */
export type BlockerRowOfArguments = { number: number; repo: string; run: RowsRun };

/** What `blockerRowOf` answers. */
export type BlockerRowOfResult = { state: string; body: string };

/** The arguments of `setBoardItemOption`. */
export type SetBoardItemOptionArguments = { itemId: string; projectId: string; fieldId: string; optionId: string; run: RowsRun };

/** The arguments of `fileRowFromArguments`. */
export type FileRowFromArgumentsArguments = { argv: string[]; run: RowsRun };

/** The arguments of `addLabelsToRowIn`. */
export type AddLabelsToRowInArguments = { repo: string; number: number; labels: string[]; run: RowsRun };

/** The arguments of `roadmapItemsOf`. */
export type RoadmapItemsOfArguments = { repo: string; number: number; field: string; run: RowsRun };

/** The arguments of `collectRoadmapPage`. */
export type CollectRoadmapPageArguments = { repo: string; number: number; field: string; after: string | null; run: RowsRun };

/** The arguments of `roadmapFieldOf`. */
export type RoadmapFieldOfArguments = { owner: string; boardNumber: number; field: string; run: RowsRun };
