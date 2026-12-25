import type { SpanCheck } from "../../ticket-mode/span-record/checks.types.ts";
import type { Holding, SpanRecord } from "../../ticket-mode/span-record/record.ts";
import type { Verdict } from "../../ticket-mode/span-record/record.types.ts";

/** What the doctor found of one check's record: none yet (or no host file), the record, or why the file cannot be read. */
export type SpanFileRead = Readonly<{ kind: "none" } | { kind: "read"; record: SpanRecord } | { kind: "unreadable"; path: string; why: string }>;

/** What the doctor found of each registered check's record, in the order of `SPAN_CHECKS`. */
export type SpansRead = readonly Readonly<{ check: SpanCheck; read: SpanFileRead }>[];

/** How the doctor reads a file's text, given its path: the default reads it from disk. */
export type FileTextReader = (file: string) => string;

/** A verdict that is not decided yet. */
export type UndecidedVerdict = Extract<Verdict, { kind: "undecided" }>;

/** A verdict that passed. */
export type PassVerdict = Extract<Verdict, { kind: "pass" }>;

/** A verdict that failed. */
export type FailVerdict = Extract<Verdict, { kind: "fail" }>;

/** What holds back a check at a reading time, as a test gives it. */
export type HoldingsAt = (time: number) => Holding[];
