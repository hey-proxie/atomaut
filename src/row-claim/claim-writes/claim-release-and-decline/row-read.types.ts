import type { TrackerDeclaration } from "../../index.types.ts";

/** Where a row's labels are read from: the repository, and the declaration to name a missing row from. */
export type LabelsWhere = { repo?: string; declaration?: TrackerDeclaration; };

/** The repository a row is read from, and the declaration to name a missing row from. */
export type RowWhere = { repo: string; declaration?: TrackerDeclaration; };

/** A row that could not be read: the repository it was read from, and the error it failed with. */
export type MissingRowCause = { repo: string; cause: unknown; };
