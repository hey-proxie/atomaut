import type { BoardRow } from "./board-truth-shapes.types.ts";

/** A row as the wait questions read it, with its `blockedBy` edges when the read gave them. */
export type BoardRowWithBlockers = BoardRow & { blockedBy?: unknown; };
