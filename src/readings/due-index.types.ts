import type { DUE_KINDS } from "./due-index.ts";

/** The kinds of dated wait the index records. */
export type DueKind = (typeof DUE_KINDS)[number];
/** One instant a dated wait comes due, with the kind of wait it is. */
export type DueEntry = { number: number, dueAtMs: number, kind: DueKind };
/** Entries by repository (`owner/name`). */
export type DueIndex = Record<string, DueEntry[]>;

/**
 * `missing` is an empty index (nothing was ever written, so nothing is due). `corrupt` carries `index: null` and the reason: the caller MUST treat
 * it as "everything may be due", never as nothing, because a half-written file says nothing about what passed.
 */
export type DueIndexRead =
  | { status: "ok", index: DueIndex }
  | { status: "missing", index: DueIndex }
  | { status: "corrupt", index: null, reason: string };

/** The result of parsing the index text: the parsed value, or the reason it is not JSON. */
export type ParsedIndexJson = { value: unknown } | { reason: string };

/** The fields of a parsed index that are read before its repositories are. */
export type ParsedIndexShape = { version?: unknown, repos?: unknown };

/** A read of a corrupt index: no index, and the reason it is not one. */
export type CorruptDueIndexRead = Extract<DueIndexRead, { status: "corrupt" }>;

/** The inputs of replacing one repository's entries in the index file. */
export type WriteDueIndexInput = { path: string, repo: string, entries: DueEntry[] };

/** The inputs of finding the repositories with an instant due. */
export type DueReposInput = { index: DueIndex, afterMs?: number | null, nowMs: number };
