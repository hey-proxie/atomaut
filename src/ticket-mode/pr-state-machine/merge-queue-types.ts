// @ts-check
/**
 * The shapes of a pull request's removals from the merge queue, as the queue rules read and answer them, with the limits they count against. PURE: it reads no file, network or clock.
 */
import type { CiRun, PullFeedback, QueueFailure, QueueFailureJob, QueueRemoval } from "../../plugins/contracts/code-host.ts";
import type { FlakeCandidate } from "../board-view/check-rerun-record.types.ts";
import type { QueueHead, QueueRetry } from "../board-view/queue-head.types.ts";
import type { ReadCheck } from "./red-check-transitions.ts";

/** How many removals for failed checks, with no push between, the board puts up with before it holds the pull request from the arm bot: the ticket says "more than twice". */
export const HOLD_AFTER = 3;

/** How many times the board asks the arm bot to arm a pull request again at one head, for a removal the change did not cause or a round that pushed nothing: the ticket says "at most two re-arms per head". */
export const MAX_REARMS = 2;

/** How long the arm bot is given to arm a pull request it was asked about, before the board takes it that the ask armed nothing (HEY-361): room for it to wait for a runner. */
export const ARM_CONFIRM_MS = 10 * 60_000;

/** How many times the failed jobs of a merge group are rerun at one head before a worker is asked (A11-371): once, and a second removal goes to the run. */
export const QUEUE_RERUNS_PER_HEAD = 1;

/** The longest the board waits for the rerun of a merge group's jobs before it asks a worker anyway: the pull request must not sit out of the queue for more than half an hour (A11-371). */
export const RETRY_WAIT_MS = 30 * 60_000;

/**
 * One open pull request as the queue rules read it: its address, the code host's read of it, whether the code host can ask the arm bot (`canRearm`) and read a run's conclusion (`canReadRuns`), since when the watch has found it approved, green and unarmed for too long in a repository with a merge flow (`unarmedSince`, HEY-56), and whether the round the board started for it is over
 * and left it where it was (`roundOver`: the run is finished with a worker neither waiting on a person's answer nor handed back at the round cap, both of which are a person's to decide). `now` is the caller's clock at the watch.
 */
export type QueuePull = Readonly<{
  url: string;
  read: Pick<PullFeedback, "head" | "queue" | "approvedAtHead" | "verdictAtHead" | "reviewDecision" | "conflicting" | "armed">;
  now: number;
  canRearm: boolean;
  canReadRuns: boolean;
  roundOver: boolean;
  unarmedSince?: number;
}>;

/** One failing job of the merge group, with its log read. */
export type ReadJob = Readonly<{ job: QueueFailureJob; check: ReadCheck }>;

/** A removal for failed checks once the run behind it (`failure`, null when it could not be read) and the logs of the jobs a round is about are read; `count` is the removals for failed checks at the head, and `prior` the record a re-arm or a rerun left. */
export type FailedRead = Readonly<{ removal: QueueRemoval; count: number; prior: QueueHead | undefined; failure: QueueFailure | null; jobs: readonly ReadJob[] }>;

/** The round a removal starts, which the caller briefs: a fix round for a failed `merge_group` run, with the re-arms already made and whether the board re-arms when it pushes nothing, or a conflict round. */
export type QueueRound =
  | Readonly<{ kind: "fix"; seen: FailedRead; rearms: number; willRearm: boolean }>
  | Readonly<{ kind: "conflict"; removal: QueueRemoval }>;

/** What follows a hold: the answer, with the round it starts if one, or the rest of the answer to a removal at a head already answered (`known`). */
export type AfterHold = Readonly<{ round?: QueueRound }> | Readonly<{ repeated: QueueHead }>;

/**
 * What the board does next about a pull request's removals, from {@link queueStep}; `say` is what the log says first, each line after the ticket's key:
 * - `answer`: the record the entry should hold for the pull request (none: drop what it held), and the round to brief when one is due;
 * - `release`: lift the hold from the arm bot at the head the pull request moved off, and feed `released` back;
 * - `read-runs`: read the conclusion of the merge group's runs a rerun is waiting on, and feed `runs` back;
 * - `read-failure`: read the `merge_group` run behind `removal` and the logs of its jobs, and feed `failure` back;
 * - `read-jobs`: read the run behind the newest removal for the names of its failed jobs, which the hold names, and feed `jobs` back;
 * - `rerun-jobs`: rerun the merge group's failed jobs at `addresses` (A11-371), and feed `rerun-jobs` back;
 * - `record-flakes`: write each of `candidates` at `head` to the flake log (a log that cannot be written is said), then do `then`;
 * - `ask-arm-bot`: ask the arm bot to arm the pull request, again after a removal (A11-295) or first where nothing removed it (HEY-56), and feed `armed` back with the time of the ask;
 * - `hold`: put the hold from the arm bot on the pull request (A11-264), and feed `held` back.
 */
export type QueueStep = Readonly<{ say?: readonly string[] }> & (
  | Readonly<{ do: "answer"; record: QueueHead | undefined; round?: QueueRound }>
  | Readonly<{ do: "release"; record: QueueHead }>
  | Readonly<{ do: "read-runs"; known: QueueHead & { retry: QueueRetry } }>
  | Readonly<{ do: "read-failure"; removal: QueueRemoval; count: number; prior: QueueHead | undefined }>
  | Readonly<{ do: "read-jobs"; known: QueueHead; removal: QueueRemoval; count: number }>
  | Readonly<{ do: "rerun-jobs"; addresses: readonly string[]; runs: readonly number[]; seen: FailedRead }>
  | Readonly<{ do: "record-flakes"; head: string; candidates: readonly FlakeCandidate[]; then: QueueStep }>
  | Readonly<{ do: "ask-arm-bot"; record: QueueHead; because: string }>
  | Readonly<{ do: "hold"; record: QueueHead; count: number; then: AfterHold }>
);

/**
 * What the board has found, fed to {@link queueStep}: a watch, with the record the entry holds; then the answer to the step before it. `why` and `refused` are null when the code host did what was asked, else why it did not; `runs` is null when the
 * runs could not be asked for, and a run the host would not say anything of is null among them; `names` is null when the run behind the removal could not be read. `now` is the caller's clock, read after the step, so the machine reads none.
 */
export type QueueEvent =
  | Readonly<{ on: "watch"; known: QueueHead | undefined }>
  | Readonly<{ on: "released"; record: QueueHead; why: string | null }>
  | Readonly<{ on: "runs"; known: QueueHead & { retry: QueueRetry }; runs: readonly (CiRun | null)[] | null; now: number }>
  | Readonly<{ on: "failure"; seen: FailedRead }>
  | Readonly<{ on: "jobs"; known: QueueHead; count: number; names: readonly string[] | null }>
  | Readonly<{ on: "rerun-jobs"; seen: FailedRead; runs: readonly number[]; refused: string | null; now: number }>
  | Readonly<{ on: "flakes-written"; then: QueueStep }>
  | Readonly<{ on: "armed"; record: QueueHead; because: string; refused: string | null; now: number }>
  | Readonly<{ on: "held"; record: QueueHead; count: number; then: AfterHold; why: string | null }>;

export type Step<Kind extends QueueStep["do"]> = Extract<QueueStep, { do: Kind }>;
export type On<Kind extends QueueEvent["on"]> = Extract<QueueEvent, { on: Kind }>;
