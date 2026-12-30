import type { ViewEntry } from "../view-entry-types.types.ts";

/** A case of the overlap tests: a holder run, the files it shares with the run, and the case's name. */
export type HoldCase = Readonly<{ name: string; holder: ViewEntry; paths: string[] }>;
