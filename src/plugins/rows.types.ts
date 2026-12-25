import type { CodeHostRows } from "./contracts/code-host-rows.ts";
/** The members of the rows that are operations, and not values. */
export type RowOperation = { [Name in keyof CodeHostRows]: CodeHostRows[Name] extends (...commandArguments: never[]) => unknown ? Name : never }[keyof CodeHostRows];
