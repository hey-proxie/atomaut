// @ts-check
import type { PublishWhen } from "../../board-view/publish-when.ts";
import type { PublishRun } from "../queue-entries-and-outcomes.ts";

/** How a publish is asked for: the time it is asked at, and the state a run must be in to be published, when the person gave one. */
export type PublishGiven = Readonly<{ now: number; when?: PublishWhen }>;

/** A change made to the publish run, from what it is to what it becomes. */
export type PublishChange = (publish: PublishRun) => PublishRun;
