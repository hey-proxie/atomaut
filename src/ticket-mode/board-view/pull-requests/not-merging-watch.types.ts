import type { FakeClock } from "../../../packaging/fixtures/fake-clock.ts";

/** The clock and the pool a watch test reads the feedback through. */
export type WatchRig = Readonly<{ clock: FakeClock; pool: { watchFeedback(): Promise<void> } }>;
