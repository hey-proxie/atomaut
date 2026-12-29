import type { PullFeedback } from "../../plugins/contracts/code-host.ts";
import type { ReviewState } from "../../plugins/contracts/code-host/review.types.ts";
import type { BoardSignal } from "../board-signals/store.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { HandOffs } from "./hand-off-sweep.ts";
import type { PullTries, RerunTries } from "./index.types.ts";
export /** What the fake host says of the runs: `reruns` are the addresses it was asked to rerun, `busy` is what `runsInProgress` answers, `refusal` is what `rerunRuns` answers (null: it took the run), and `rerunnable` whether the host can rerun a run at all. */
type Runs = { reruns: string[][]; busy: boolean | null; refusal: string | null; rerunnable: boolean; now: number };

export type World = { urls: string[] | null; states: Record<string, ReviewState | null>; feedback: Record<string, PullFeedback | null>; entries: Entry[]; reviewerOn: boolean } & Runs;

/** The repositories whose open pull requests are read: the reviewer's, which is what blocks a pull request no ticket holds. */
export type WatchedRepositories = (context: PoolContext) => Promise<readonly string[]>;

export /** One sweep's reads: the board, the signals the last sweep wrote, the board's own account (null when it could not be read), the reruns the last sweep kept (null when their file could not be read: the board then reruns nothing), and the ones this sweep carries forward (`next`, filled as it goes). */
type Sweep = Readonly<{ ctx: PoolContext; last: readonly BoardSignal[]; self: string | null; kept: RerunTries | null; next: Map<string, PullTries>; handOffs: HandOffs | null }>;

export /** What one pull request came to: its signal (null when it is not blocked), or unknown when a read of it failed. */
type PullReading = Readonly<{ signal: BoardSignal | null }> | "unknown";

/** A board stub for the sweep tests: its context and its state directory. */
export type TestBoard = { context: PoolContext; stateDir: string };

/** A run that finishes later, with nothing to answer. */
export type AsyncRun = () => Promise<void>;

/** Takes one line of what was written. */
export type LineTake = (line: string) => void;

/** A code host stub that can rerun runs. */
export type RerunRunsStub = { rerunRuns: unknown };

/** A repository reader stub that lists open pull request addresses. */
export type OpenPullUrlsStub = { openPullUrlsOf: unknown };

/** A pull request's address with its review state and feedback as the sweep read them. */
export type PullSnapshot = { url: string; state: ReviewState; feedback: PullFeedback };

/** Whether a pull request address is one the sweep keeps. */
export type UrlPredicate = (url: string) => boolean;

/** Puts stderr back the way it was. */
export type Restore = () => void;

/** The options of a blocked pull request: whose author it is, and what GitHub says of it besides. */
export type BlockedOptions = { trust?: ReviewState["trust"]; view?: ReviewState["view"] };

/** An outside author's pull request as the sweep read it, its feedback perhaps unread. */
export type OutsidersPull = Readonly<{ url: string; state: ReviewState; feedback: PullFeedback | "unknown" }>;
