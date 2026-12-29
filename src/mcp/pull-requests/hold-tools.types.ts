import type { BoardClient } from "../board/board-client.types.ts";
import type { ToolAnswer } from "../protocol.types.ts";

/** What `hold_pr` and `release_pr` need: the board. */
export type HoldToolDependencies = Readonly<{ board: BoardClient }>;

/** What one of the two tools asks the board: the route, what the call would be doing, and why. */
export type HoldAskOfBoard = Readonly<{ path: string; doing: string; why: string | undefined }>;

/** The refusal of a call without `confirm: true`, or what the board answered. */
export type BoardAnswered = Readonly<{ refused: ToolAnswer }> | Readonly<{ answer: unknown }>;
