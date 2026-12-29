import type { PullState } from "../../../plugins/contracts/tracker-records.types.ts";
import type { Source } from "./pool-wait-deadline.types.ts";

/** How a run that waits on a pull request is set up: its tracker, and the pull requests the other ticket links at the wait's first read, and what happens before the worker writes it. */
export type PullScenario = Readonly<{ source?: Source; linked?: Readonly<Record<string, PullState>>; before?: () => Promise<void> }>;

/** What a test does while the tracker is being read: nothing until it sets `act`. */
export type During = { act?: () => void };
