import type { FilingGroupView } from "../../api/types.ts";

/** What the page knows of the held filings: the groups the board lists, and the board's sentence when it could not be read. */
export type Filings = Readonly<{ groups: readonly FilingGroupView[]; unreadable: string | null }>;
