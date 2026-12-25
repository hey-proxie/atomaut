import type { CodeHostRows } from "./contracts/code-host-rows.types.ts";
/** The members of the rows that are operations, and not values. */
export type RowOperation = { [Name in keyof CodeHostRows]: CodeHostRows[Name] extends (...commandArguments: never[]) => unknown ? Name : never }[keyof CodeHostRows];


/** One run of a child process that loads a host: its exit code, its output and the modules it loaded. */
export type ChildRun = { code: number | null; stdout: string; stderr: string; loads: string[] };

/** One row operation called with the arguments it is given. */
export type OperationCall = (...given: unknown[]) => unknown;
