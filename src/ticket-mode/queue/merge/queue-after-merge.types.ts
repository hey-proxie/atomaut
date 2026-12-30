import type { AfterMergeLine } from "../../board-view/view-types-and-filters.ts";
import type { Entry } from "../queue-entries-and-outcomes.ts";

/** A run whose after-merge lines are due, with the lines to post. */
export type AfterMergeDue = { entry: Entry; lines: AfterMergeLine[] };
