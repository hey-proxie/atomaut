import type { Tracker } from "../issue-body-and-region-checks.types.ts";

/** The project's declaration as the roadmap and milestone checks read it: the trackers it declares, the home one first. */
export type TrackerDeclaration = { tracker: Tracker[]; };
