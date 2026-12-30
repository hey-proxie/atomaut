import type { RowDeclarations } from "../unsplit-done-when.types.ts";

/** The body of a row and what the filing declares about it, as a check for data already on the row reads them. */
export type AlreadyDataInput = { body: string; declared: RowDeclarations; };
