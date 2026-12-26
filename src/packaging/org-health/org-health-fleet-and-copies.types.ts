import type { readDeclaredCopies } from "../../org-health/sweep-readings.ts";

/** One declared copy and the original it must match, as the copy-drift reading compares them. */
export type DeclaredCopyPair = NonNullable<ReturnType<typeof readDeclaredCopies>>[number];

/** Reads one file of the project by its absolute path, and throws when it is absent. */
export type ProjectFileReader = (path: string) => string;
