import type { PullFeedback } from "../../plugins/contracts/code-host.ts";
import type { ReviewState } from "../../plugins/contracts/code-host/review.types.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { FailedHandOff, HandOffCase, HandOffRead } from "./index.types.ts";

export type Refusals = { create: string | null; queue: string | null; queueThrows: boolean; search: "none" | "fails" | "finds"; found: string | null };

export /** The board's world: what GitHub says of the pull request, what the tracker and the queue do, and what they were asked. */
type World = Refusals & {
  states: Record<string, ReviewState>; feedback: Record<string, PullFeedback>; entries: Entry[]; now: number; hasCreate: boolean; hasQueue: boolean; dailyCap: number; holds: Queue["repoHolds"];
  filed: { title: string; description: string }[]; queued: { keys: readonly string[]; after: unknown }[]; searched: string[];
};

/**
 * What a pull request comes to: `none` when no case is due (its signal is written as before), `handed` when a ticket holds it (no signal), `unknown` when something could not be read or searched (nothing is filed this sweep, and the last signal stands),
 * or the words of why the board could not hand it off, which its card carries.
 */
export type HandOffAnswer = "none" | "handed" | "unknown" | Readonly<{ failed: FailedHandOff }>;

export /** A pull request's hand-off in progress: its id in the ledger, what was read of it, its case, and since when (ms) the case holds. */
type Act = Readonly<{ id: string; read: HandOffRead; found: HandOffCase; since: number }>;

export /** What a search of the tracker for a hand-off line comes to: the key of a ticket that names it, none, or (said) that the tracker could not be asked. */
type Named = Readonly<{ key: string }> | "none" | "unknown";

/** A board stub for the hand-off sweep tests: its context and its state directory. */
export type TestBoard = { ctx: PoolContext; stateDir: string };

/** A ticket the tracker's search returns, with the words it is found by. */
export type TrackerSearchHit = { title: string; description: string };

/** The reason and act of a ticketless-pull signal card. */
export type SignalCard = { reason: string; act: string };

/** A board whose code host answers who it is logged in as. */
export type OwnLoginHost = { codeHost: { readOwnLogin: () => Promise<unknown> } };

/** A tracker or queue answer that refused, with the reason. */
export type ErrorBody = { error: string };

/** A tracker answer that filed a ticket, with its key. */
export type KeyBody = { key: string };
