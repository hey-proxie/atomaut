// @ts-check
/** The fake code host's board: what it holds, and the operations over the world a test seeds. The readings and the publishing are modules in `code-host-board/`. */

import type { FakeRowsWorld } from "../code-host-rows.ts";
import type { FakeBoard, Operations } from "./code-host-board.types.ts";
import { commentReadings } from "./code-host-board/comments.ts";
import { listingReadings } from "./code-host-board/listings.ts";
import { publishingOperations } from "./code-host-board/publishing.ts";
import { roadmapFactsReading } from "./code-host-board/roadmap.ts";
import { rowTextReadings } from "./code-host-board/row-texts.ts";

export type { FakeDiscussion } from "./code-host-board.types.ts";

export const emptyBoard = (): FakeBoard => ({ milestones: new Map(), discussions: new Map(), releases: new Map(), workflowRuns: new Map(), workflowCreated: new Map(),
  roadmaps: new Map(), pullsByRepo: new Map(), refusals: new Map() });

/**
 * The operations act on the world a test seeds, and the `run` a caller hands them is never used.
 * @param world the world a test seeds
 */
export const boardOperations = (world: FakeRowsWorld): Operations => ({ ...publishingOperations(world), ...readingOperations(world) });

/**
 * The rows and pull requests listed, the issues paged, the window of rows touched, the editions posted, and the truth audit's reads.
 * @param world the world a test seeds
 */
function readingOperations(world: FakeRowsWorld): Pick<Operations, "issuePageOf" | "rowsListedIn" | "pullsListedIn" | "windowRowsTextOf" | "editionCommentCountOf" | "commentBodiesOfIssue" | "roadmapFactsOf" | "commentAuthorOf"
  | "headedCommentIdsText" | "orgCommentsSinceOf" | "issuesSinceOf" | "labeledEventsOfRow"> {
  return {
    ...listingReadings(world),
    ...rowTextReadings(world),
    ...commentReadings(world),
    roadmapFactsOf: roadmapFactsReading(world),
  };
}
