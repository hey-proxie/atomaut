import type { PullHead, ViewEntry } from "../board-view/view-types-and-filters.ts";

/** The fields a test run is made of: its ticket with the key, and any other field of a board entry. */
export type RunFields = Partial<ViewEntry> & { ticket: { key: string } };

/** The fields of the base run of a stack: its pull request as the code host read it, and the fields that replace the run's defaults. */
export type BaseOptions = { pullHead?: PullHead } & Partial<ViewEntry>;
