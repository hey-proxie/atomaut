import type { PullFeedback } from "../../../plugins/contracts/code-host.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import type { ReviewWait } from "../../review-waits/review-waits.types.ts";
import type { PullTrouble } from "../../wait-on/wait-pulls.types.ts";

/** What the troubles of the pull requests a run waits on were found to be: the troubles, the pull requests that could not be read and the feedback read. */
export type Troubles = Readonly<{ found: ReadonlyMap<string, PullTrouble>; unread: ReadonlySet<string>; reads: ReadonlyMap<string, PullFeedback> }>;

/** The options a waiting run of the tests is built with. */
export type WaitingRunOptions = { waits?: readonly object[]; feedback?: Partial<PullFeedback>; state?: "open" | "merged"; refusePrompts?: boolean; promptAsync?: PromptAsync };

/** Sends a prompt to a worker's pane, answering what the pane said. */
export type PromptAsync = (arguments_: string[]) => Promise<string>;

/** Runs a number of board passes, one after another. */
export type RunPasses = (count: number) => Promise<void>;

/** The fake herdr of a test: whether it refuses prompts, and how to release a held one. */
export type HerdrRefusal = { mode: "refuse" | "hold"; release: Release };

/** Releases a held prompt. */
export type Release = () => void;

/** Changes a run's entry for a test, and answers the changed entry. */
export type EntryChange = (entry: Entry) => Entry;

/** Restores the standard error writer a test replaced. */
export type RestoreStderr = () => void;

/** The count of a run's moves of its wait for one pull request (HEY-495). */
export type KeptReviewWait = Readonly<{ url: string; wait: ReviewWait }>;

/** What a run whose review stands has already used: whether it may still get its one fresh agent. */
export type ToldRunOptions = { hasFreshAgentLeft?: boolean };

/** A clock a test moves. */
export type TestClock = { ms: number; advance: (ms: number) => void };

/** Whether the fake herdr of a waiting run refuses prompts, and how many it has refused. */
export type PromptRefusal = { on: boolean; attempts: number; count: () => void };

/** The pool of a waiting run, as far as a test runs its passes. */
export type TickingPool = Readonly<{ tick: () => unknown }>;

/** Where a waiting run's outcome is written, and the pool that reads it. */
export type WrittenTo = Readonly<{ directory: string; pool: TickingPool }>;

/** What the code host of a test says of a second pull request. */
export type SeededPull = Readonly<{ state?: "open" | "merged"; feedback?: Partial<PullFeedback> }>;
