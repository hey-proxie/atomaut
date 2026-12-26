import type { PullFeedback } from "../../../plugins/contracts/code-host.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import type { FedTrouble } from "../../wait-on/index.types.ts";
import type { PullTrouble } from "../../wait-on/wait-pulls.types.ts";
import type { PoolContext } from "../pool-context.ts";

/** What the troubles of the pull requests a run waits on were found to be: the troubles, the pull requests that could not be read and the feedback read. */
export type Troubles = Readonly<{ found: ReadonlyMap<string, PullTrouble>; unread: ReadonlySet<string>; reads: ReadonlyMap<string, PullFeedback> }>;

/** A pull request a run watches, and whether its review is the wait's own. */
export type WatchedPull = { reviewIsTheWait: boolean };

/** What a standing block of a run is ended from: the pool, the run, the troubles and what was fed. */
export type StandingBlockGiven = { context: PoolContext; entry: Entry; troubles: Troubles; fed: Record<string, FedTrouble> };

/** What the delivery of a prompt to a worker was: whether it was told, and the refusal, if it was not. */
export type Delivery = Readonly<{ told: boolean; refusal: string | null }>;

/** What a fed record is judged against: the troubles fed before, the time, and the delivery of the prompt. */
export type FedJudgement = { before: Readonly<Record<string, FedTrouble>>; now: number; delivery: Delivery };

/** What a pull request's feedback is read for: the pool, the run, the pull request and the account the worker writes as. */
export type FeedbackReadGiven = { context: PoolContext; entry: Entry; url: string; self: string };

/** A pull request and the account the worker writes as. */
export type PullAccount = Readonly<{ url: string; self: string }>;

/** The troubles found so far in one pass: the pull requests found, the unread ones and their feedback. */
export type PullReads = { found: Map<string, PullTrouble>; unread: Set<string>; reads: Map<string, PullFeedback> };

/** One pull request read in a pass: its address, the feedback read and the trouble it has, if any. */
export type PullRead = { url: string; read: PullFeedback | null; trouble: PullTrouble | null };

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

/** What telling the worker of the troubles gave: the troubles fed, and whether a prompt went out. */
export type WorkerTellOutcome = { fed: Record<string, FedTrouble>; prompted: boolean };
