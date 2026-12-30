import type { Tracker } from "../../issue-body-and-region-checks.types.ts";

/** The tracker a row is filed in, with the note to print when its Region could not be read, or the refusal. */
export type TrackerChoice = { tracker: Tracker; note: string | null; } | { refusal: string; };
