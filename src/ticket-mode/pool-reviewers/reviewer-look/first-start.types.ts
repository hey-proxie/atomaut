// @ts-check
import type { ReviewState } from "../../reviewer-port/reviewer-port.ts";

/** Whether a review is posted, and whether a start is startable. */
export type PostedAndStartable = Readonly<{ posted: boolean; startable: boolean }>;

/** Whether a start is startable, and whether the look is early. */
export type StartableAndEarly = Readonly<{ startable: boolean; early?: boolean }>;

/** A start for a head, and whether its restart is asked for. */
export type StartForRequest = Readonly<{ url: string; state: ReviewState; how?: Readonly<{ restarts?: true }> }>;
