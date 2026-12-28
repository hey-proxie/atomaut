import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { DecisionDependencies } from "./decision-route.types.ts";

/** What the route needs beside the tracker: the queue as it is now, and the board's own override of a queued run's overlap. */
export type StartAnywayDependencies = DecisionDependencies & Readonly<{ queue: () => Queue; start: (key: string) => Promise<void> }>;

/** What a recorded Start anyway answers: the heading the reason stands under, and the run it was started past, or null when nothing held it any more once the reason was written, so it starts on its own. */
export type StartedAnyway = Readonly<{ heading: string; past: string | null }>;

/** The overlap a queued run was started past, as the queue records it. */
export type OverlapOverride = NonNullable<Entry["overlapOverride"]>;

/** A fake tracker's override, given the function that ends the run's holder. */
export type TrackerOverride = (endHolder: () => void) => Partial<TicketSource>;

/** What the route answers when a Start anyway is recorded, read for the run it passed. */
export type StartedAnywayAnswer = { startedAnyway: { past: string | null } };
