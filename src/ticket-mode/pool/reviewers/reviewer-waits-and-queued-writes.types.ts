import type { writing } from "../fixtures/tracker-and-writer-fixture.test.support.ts";
/** Tells whether a queued write is still wanted: false once its run has been stopped. */
export type StillWanted = () => boolean;

/** The note a run gives when its filed tickets were written but not queued, with the reason. */
export type NotQueuedNote = { notQueued: string };

/** Stops the run a fake belongs to, from inside the fake while the board works. */
export type StopRun = () => void;

/** The request a new-ticket run of a test is queued with, over the fixture's. */
export type WritingRequest = NonNullable<NonNullable<Parameters<typeof writing>[0]>["request"]>;
