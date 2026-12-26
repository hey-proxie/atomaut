// @ts-check
import type { ChecksFile } from "./check-record.types.ts";

/** A change to the checks file: it is given the file as it is and returns the file as it should be. */
export type ChecksChange = (file: ChecksFile) => ChecksFile;

/** The `checks` field of a parsed file, before it is checked. */
export type UnknownChecksShape = { checks?: unknown };

/** One check of a parsed file, before it is checked: only its state is read. */
export type UnknownCheckShape = { state?: unknown };
