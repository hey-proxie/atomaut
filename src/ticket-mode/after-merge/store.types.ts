// @ts-check
import type { CheckRecord, ChecksFile } from "./check-record.types.ts";

/** A change to the checks file: it is given the file as it is and returns the file as it should be. */
export type ChecksChange = (file: ChecksFile) => ChecksFile;

/** The `checks` field of a parsed file, before it is checked. */
export type UnknownChecksShape = { checks?: unknown };

/** One check of a parsed file, before it is checked: only its state is read. */
export type UnknownCheckShape = { state?: unknown };

/** A change made to one check as it is read or written. */
export type RecordChange<Changed> = (check: CheckRecord) => Changed;

/** The checks file with each of its checks changed. */
export type ChangedFile<Changed> = Omit<ChecksFile, "checks"> & { checks: Record<string, Changed> };
