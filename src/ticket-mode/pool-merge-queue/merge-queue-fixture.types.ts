// @ts-check
import type { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import type { QueueFailure } from "../../plugins/contracts/code-host.ts";
import type { Entry, Outcome } from "../queue/queue-entries-and-outcomes.ts";

/** The fake code host a fixture seeds. */
export type FakeHost = ReturnType<typeof createFakeCodeHost>;

/** A pool whose pull requests can be watched, as the fixture's `watching` watches them. */
export type WatchablePool = { watchFeedback: () => void };

/** An action a test awaits, which the fixture runs and then restores what it changed after. */
export type Act = () => Promise<void>;

/** What a finished run is made from: how it ended, the fields its entry holds beyond it, and the test's switches. */
export type FinishedRunOptions = { outcome: Outcome; over?: Partial<Entry>; seed?: (host: FakeHost) => void; readsRuns?: boolean; tickets?: Record<string, unknown> };

/** What the fake code host answers: the failing run of each merge group, the logs of the jobs, and whether it can read a run's conclusion. */
export type WorldOptions = { runs?: (QueueFailure | null)[]; logs?: Record<string, string>; readsRuns?: boolean };

/** A seed of the fake code host, which a test runs before its pool starts. */
export type SeedHost = (host: FakeHost) => void;
