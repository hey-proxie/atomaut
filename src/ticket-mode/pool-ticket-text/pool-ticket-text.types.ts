import type { MergedFindings } from "../../plugins/contracts/code-host.types.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { TicketRead } from "../ticket-source/ticket-read.types.ts";

/** Reads a merged pull request, at most once in a pass: the answer is kept, a `null` among them, and so is a refusal, which is thrown again to whoever asks next in the pass. */
export type PassReader = (url: string) => Promise<MergedFindings | null>;

/** A question asked once, whose answer, or refusal, is given again on each call. */
export type Answer<T> = () => Promise<T>;

/** A merged pull request of a blocker of a queued run that the run has not learned from: its address and its blocker's key. */
export type MergedBlockerPull = { url: string; blocker: string };

/** A merged pull request of a blocker whose declaration a run has not recorded: its address, its blocker's key and how many pull requests that blocker links. */
export type UndeclaredPull = { url: string; blocker: string; pullCount: number };

/** The request to record what one merged pull request of a blocker declared: the pool's context, the queued run, the pull request and the reader. */
export type DeclarationRequest = { context: PoolContext; entry: Entry; pull: UndeclaredPull; read: PassReader };

/** The request to tell a live run that its ticket changed: the pool's context, the run, the text it was briefed with and the text now. */
export type PromptChange = { context: PoolContext; entry: Entry; before: TicketRead; read: TicketRead };
