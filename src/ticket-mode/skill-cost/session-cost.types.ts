import type { Turn } from "../outcomes/index.types.ts";
import type { SpendBook } from "./spend-book.ts";
import type { TranscriptEvent } from "./transcript-events.types.ts";

/** One span's figures while they are added up. */
export type SpanBook = { spend: SpendBook; fixingUnits: number };

/** What a span carried in, as of the latest compaction before it. */
export type Carried = { compactions: number; tokens: number };

/** What was read of one session's files. */
export type Measured = {
  ticket: string;
  session: string;
  turns: ReadonlyMap<string, Turn>;
  events: readonly TranscriptEvent[];
  helpers: readonly (readonly Turn[])[];
  unread: string[];
};
