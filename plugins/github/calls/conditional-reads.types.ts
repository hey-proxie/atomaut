import type { AsyncGh } from "../index.types.ts";
import type { CallCounter } from "./call-counter.types.ts";

/** The ETag and body kept from the last answer to a read, so the next read can ask with the ETag. */
export type Kept = Readonly<{ etag: string; body: string }>;

/** The inputs a conditional read is made with: the `gh` runner, the kept answers and the counter. */
export type ReadThrough = Readonly<{ gh: AsyncGh; kept: Map<string, Kept>; counter?: Pick<CallCounter, "notModified">; most: number }>;

/** What a conditional read came to: the text `gh api -i` printed, or the body kept for a 304. */
export type Fetched = { text: string } | { notModified: string };

/** The status, ETag and body of a reply that `gh api -i` printed. */
export type ParsedReply = { status: number; etag: string | null; body: string };

/** A plain GET of `path`, with the header pairs it carries. */
export type PlainRead = { headers: string[]; path: string };
