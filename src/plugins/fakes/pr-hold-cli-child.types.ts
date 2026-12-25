import type { HoldSpec } from "./pr-hold-cli.types.ts";

/** The spec the child reads: the fake world of each repository, and the entry point and output file the parent names. */
export type HoldChildSpec = HoldSpec & { cli: string; out: string };

/** A row a pull request closes, as the fake code host takes it: its number, its labels and the repository it is in when that is not the pull request's own. */
export type ClosedRow = { number: number; labels: string[]; repo?: string };

/** The request an operation of the fake rows is called with, when it names a repository. */
export type RowRequest = { repo?: unknown } | null;

