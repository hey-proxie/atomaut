import type { LastQueueRemoval } from "../../../../src/plugins/contracts/code-host-unqueued.types.ts";
import type { TimelineNode } from "../pull-node.types.ts";

/** The newest queue removal of a timeline, with the event it is read from. */
export type LastRemovalReading = Readonly<{ removal: LastQueueRemoval; event: TimelineNode }>;

/** What happened after a queue removal: whether the head moved since. */
export type RemovalFacts = Readonly<{ headMoved: boolean }>;
