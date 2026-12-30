import type { adopterRowKind } from "../work-gate/org-health/milestone-clock-rows.ts";
import type { Tracker } from "./issue-body-and-region-checks.types.ts";
import type { RoadmapField } from "./roadmap-value-reading.types.ts";

/** The declaration `primaryMilestoneRefusal` reads: the trackers (which one has milestones) and the `code` and `dora` lists `adopterRowKind` judges a Region by. */
export type AdopterDeclaration = Parameters<typeof adopterRowKind>[1] & { tracker: Tracker[]; };

/** What a filing owes the board's Roadmap value: a refusal, or the value to set (`null` when none is owed) and a warning. */
export type RoadmapPlan = { refusal: string } | { set: { field: RoadmapField; option: { id: string; name: string } } | null; warning: string | null };
