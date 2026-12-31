import type { Ticket } from "../../../plugins/contracts/tracker-records.types.ts";
import type { PlanStep } from "../../board-view/steps/plan-steps.types.ts";
import type { Queue, RunChoice } from "../queue-entries-and-outcomes.ts";
import type { PlanFirst } from "../queue-entries-and-outcomes.types.ts";

/**
 * What queuing a ticket already on the board did to its model and effort (A11-543):
 * `changed` for a queued run, which now starts on the new choice; `next-round` for a run that has started or finished, whose live round keeps the
 * choice it started on and whose next round takes the new one; `unchanged` when the choice was already the record's.
 */
export type RechooseOutcome = "changed" | "next-round" | "unchanged";

/** What `rechoose` did to one key: its outcome, and the choice the record held before. */
export type RechooseResult = Readonly<{ outcome: RechooseOutcome; from: RunChoice }>;

/**
 * What queuing a finished run did (HEY-106), which no choice of model and effort answers: `next-step` when it queued the plan step that remains, `finished` when it queued nothing, since a finished run is no queued one. `from` is the choice the record held before,
 * when the request changed it.
 */
export type FinishedOutcome = "next-step" | "finished";

/** What queuing one key already on the board did: a {@link RechooseResult}, or what it did to a finished run, with the `why` of a run it did not queue. */
export type AgainResult = Readonly<{ outcome: RechooseOutcome | FinishedOutcome; from?: RunChoice; why?: string }>;

/** Ticket `key` is queued again on `choice` at `now`. */
export type Rechoice = Readonly<{ key: string; choice: RunChoice; now: number }>;

/**
 * What the board holds for one key after a queue request, read back from the stored record: `queued` for a ticket the request added, otherwise what `rechoose` did, or what queuing a finished run did (HEY-106). `from` is the choice the record held before, for `changed`,
 * `next-round` and a finished run whose choice the request changed. `step` is the plan step a `next-step` run is queued for, `remains` and `merged` are what a `next-step` run with no step is queued for (HEY-225: the declared words, and the pull requests that merged), and `why` is why a `finished` run was not queued. `takenOver` says the board had filled the ticket, and the request made it a person's (HEY-632).
 */
export type QueuedChoice = Readonly<{ key: string; outcome: "queued" | RechooseOutcome | FinishedOutcome; model: string; effort: string; from?: RunChoice; step?: PlanStep; remains?: string; merged?: readonly string[]; why?: string; takenOver?: true }>;

/**
 * The tickets a person's Queue sends, on `choice`, at `now`, and the plan-first choice the new ones are planned on, when they are. With `keepExisting`, a ticket already on
 * the queue keeps the choice it has: the request named none of its own, so `choice` is only the person's saved one, which is for new tickets.
 * `byPerson` says a person asked, which makes a ticket the board had filled theirs (HEY-632).
 */
export type QueueRequest = Readonly<{ tickets: readonly Ticket[]; choice: RunChoice; now: number; planFirst: PlanFirst | null; keepExisting?: boolean; byPerson?: boolean }>;

/** What `rechoose` answers: the queue after it, and what it did to the key, or no result when the key is not on the queue. */
export type RechooseAnswer = Readonly<{ queue: Queue; result: RechooseResult | undefined }>;

/** What queuing one key already on the board does to the queue: the queue after it, and its result, none when the key is not on it. */
export type AgainAnswer = Readonly<{ queue: Queue; result: AgainResult | undefined }>;

/** What queuing a finished run does to the queue: the queue after it, and its result, which is always one (`next-step` or `finished`). */
export type FinishedAnswer = Readonly<{ queue: Queue; result: AgainResult }>;

/** What `queueOnChoice` answers: the queue after the request, and the choice each of its tickets holds. */
export type QueueOnChoiceResult = Readonly<{ queue: Queue; choices: readonly QueuedChoice[] }>;

/** The queue while the tickets of a request are queued again one by one, with the result each one has so far. */
export type RechosenSoFar = Readonly<{ queue: Queue; results: ReadonlyMap<string, AgainResult> }>;

/** What queuing a ticket already on the queue does to its choice: {@link rechoose} takes the choice named, {@link keep} leaves the one it has. */
export type Choosing = (queue: Queue, again: Rechoice) => RechooseAnswer;
