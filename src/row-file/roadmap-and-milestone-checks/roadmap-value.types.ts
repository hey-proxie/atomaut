import type { defaultRun } from "../issue-body-and-region-checks.ts";
import type { Tracker } from "../issue-body-and-region-checks.types.ts";
import type { RoadmapField } from "../roadmap-value-reading.types.ts";
import type { roadmapFieldOf, roadmapItemsOf } from "../title-kind-and-label-refusals.ts";

/** The board field a row's Roadmap value is set on, and the option to set it to. */
export type RoadmapSet = { field: RoadmapField; option: { id: string; name: string } };

/** The reads `roadmapPlan` makes: the `gh` call, the reader of a row's board items, and the reader of the Roadmap field. */
export type RoadmapReads = { run: typeof defaultRun; roadmapItems: typeof roadmapItemsOf; roadmapField: typeof roadmapFieldOf };

/** What a filing asks of its Roadmap value: the epic it is filed under, its tracker, and the value named and read. */
export type RoadmapAsk = { ref: { repo: string; number: number }; tracker: Tracker; given: string | null; epicValue: string | null };

/** The writes `setRoadmapValue` makes: the row, the field and option to set, and the reads it makes. */
export type RoadmapWrite = { issueNumber: number; tracker: Tracker; set: RoadmapSet; run: typeof defaultRun; roadmapItems: typeof roadmapItemsOf };

/** The row a Roadmap value is set on, and the option to set it to. */
export type RoadmapTarget = { issueNumber: number; tracker: Tracker; set: RoadmapSet };

/** The `gh` call and the reader of a row's board items, which the read-back of a Roadmap value makes. */
export type RoadmapRuns = { run: typeof defaultRun; roadmapItems: typeof roadmapItemsOf };
