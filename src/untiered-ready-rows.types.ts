import type { Tracker } from "./project/project-config.types.ts";

/** An open `ready` issue as `gh issue list --json number,title,body,labels,comments` returns it. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- GitHub's answer to `gh issue list --json body` is null for an issue with no body; the tests' row fixtures leave `body` out (untiered-ready-rows.test.ts)
export type ReadyRow = { number: number, title?: string, body?: string | null, labels?: ({ name?: string } | string)[], comments?: ({ body?: string } | string)[] };

/** THE SEAM: one declared tracker. `key` is `""` for the project's own; `listRows` THROWS for a refused read. */
export type TrackerReader = { key: string, repo: string, listRows: () => ReadyRow[] };

/** `name` is how the row is written where two trackers meet: `#7` or `agent-org#7`. */
export type UntieredRow = { number: number, name: string, title: string };

/** One tick's reading of the untiered rows: `read` with the rows counted and listed apart, or `unknown` naming each read that failed. */
export type UntieredReady =
  | { status: "read", count: number, rows: UntieredRow[], apart: UntieredRow[] }
  | { status: "unknown", reads: string[] };

/** The previous gate tick's reading: its count, or `null` when that tick's read was `unknown` (or this is the first tick). */
export type UntieredMemory = { count: number | null };

/** The body of one entry of a row's comments, or a bare string. */
export type EntryBody = { body?: string };

/** The trackers a sweep reads, each with its row reader. */
export type ReadyRowsSource = { trackers: TrackerReader[]; };

/** One tracker's ready rows as they are noted: the rows counted, the rows listed apart, and the reads that were refused. */
export type TrackerNote = { tracker: TrackerReader; refused: string[]; rows: UntieredRow[]; apart: UntieredRow[]; };

/** The ready rows of one tracker, read or refused. */
export type ListedReadyRowsInput = { tracker: TrackerReader; where: string; refused: string[]; };

/** One row as it is noted into the count or the list apart. */
export type ReadyRowNote = { row: ReadyRow; tracker: TrackerReader; refused: string[]; rows: UntieredRow[]; apart: UntieredRow[]; };

/** What a stored memory file holds, before it is checked to be a count. */
export type StoredUntieredMemory = { count?: unknown };

/** Whether a sweep is owed this tick: the rows to name, or `null` when none is offered, and the memory to keep. */
export type UntieredOffer = { rows: UntieredRow[] | null; memory: UntieredMemory; };

/** A declared tracker's key and repository, as the reader of its ready rows takes them. */
export type TrackerKey = Pick<Tracker, "key" | "repo">;
