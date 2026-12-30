import type { withBoardSnapshot } from "../../board/board-snapshot.ts";
import type { Tracker } from "../claim-runners-and-vocabulary.types.ts";

/** Where a one-line report of a claim goes. */
export type LineLogger = (line: string) => void;

/** The reads and writes a Status move makes, all optional: the report, the board snapshot wrapper, and the tracker the row lives in. */
export type ProjectStatusDependencies = { log?: LineLogger; snapshot?: typeof withBoardSnapshot; tracker?: Tracker; };

/** How a Status move ended: moved, or not, with the reason and whether the row is not on the Project board at all. */
export type StatusMove = { moved: true; } | { moved: false; reason: string; notOnBoard: boolean; };

/** What a Status edit is made with: the row, the Status name, the issue's address, the report, the snapshot wrapper, and its tracker. */
export type StatusEdit = { issueNumber: number; statusName: string; url: string; log: LineLogger; snapshot: typeof withBoardSnapshot; tracker?: Tracker; };
