import type { ReviewerBoard } from "../../../src/plugins/manifest/reviewer.types.ts";
import type { FileStamp, VerdictReader } from "./verdict-reader.types.ts";

/** The pull request and head a verdict file must be for, and the board's reader of verdict lines. */
export type WantedVerdict = { number: number; head: string; verdict: ReviewerBoard["verdict"] };

/** A verdict file and when it was last written, in milliseconds. */
export type VerdictFile = { path: string; at: number };

/** What a search reads with, and when the checkout was made ready: a file no newer than that is no verdict. Null for no bound. */
export type Search = Readonly<{ reader: VerdictReader; since: number | null }>;

/** A file that can be a verdict: its path and its stamp. */
export type Candidate = Readonly<{ path: string; stamp: FileStamp }>;
