import type { IdleFillFigure } from "../board-view/idle-fill-text.types.ts";

/** The idle fill's field of the queue view: its count of the day beside the cap, when the ledger can be read. */
export type IdleFillView = Readonly<{ idleFill?: IdleFillFigure }>;
