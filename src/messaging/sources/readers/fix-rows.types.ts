import type { FixRow } from "../stall.types.ts";
import type { Repository } from "./repository.types.ts";

/** The repository and the incident key of a fix row. */
export type FixRowQuery = Repository & { key: string; };

/** The fix row an incident has, with the label of the session holding it, when one does. */
export type FixRowReading = (FixRow & { holder?: string; }) | null;

/** The newest comment an org account left on a row. */
export type OrgComment = NonNullable<FixRow["comment"]>;

/** A row of a repository, by its number. */
export type RowRef = Repository & { number: number; };

/** A row of a repository, by its number, and how many comments it has. */
export type RowCommentsQuery = RowRef & { count: number; };
