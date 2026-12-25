import { type RecordedWait, type WaitDays } from "../../ticket-mode/wait-days/record.ts";

/** What the doctor found of the record: none yet (or no host file), the record, or why the file cannot be read. */
export type WaitDaysRead = Readonly<{ kind: "none" } | { kind: "read"; record: WaitDays } | { kind: "unreadable"; why: string }>;

/** One covered day: its date and its waits, longest first. */
export type CoveredDay = Readonly<{ date: string; waits: readonly RecordedWait[] }>;

/** A read that answers a value of `T`, asked of a test. */
export type ReadOf<T> = () => T;
