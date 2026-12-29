import { type CiJob, type CiRun } from "../../plugins/contracts/code-host.ts";
import type { BoxRow, BoxWait, KeptBox } from "./box-wait.types.ts";

/** A fleet job, by the ID the job service gave it. */
export type FleetJobWait = Readonly<{ kind: "fleetJob"; id: string }>;

/** A workflow run, by its repository (`owner/name`) and run ID; with `job` or `artifact` (never both), one job or one artifact of it, by its exact name. */
export type CiRunWait = Readonly<{ kind: "ciRun"; repository: string; runId: number; job?: string; artifact?: string }>;

/** A pull request, by its address, until it has merged or until a review has landed on its current head. */
export type PullRequestWait = Readonly<{ kind: "pullRequest"; url: string; until: "merged" | "reviewed" }>;

/** What of another ticket a wait can end on: the ticket done, or one of its pull requests opened or merged (HEY-557). */
export type TicketUntil = "done" | "opened" | "merged";

/** A ticket, by its key, until the tracker has it done, or until one of its pull requests is opened or merged. */
export type TicketWait = Readonly<{ kind: "ticket"; key: string; until: TicketUntil }>;

/** The pull request of a ticket that ended a wait on it, by its address, and where it stood then. */
export type TicketPull = Readonly<{ url: string; state: "open" | "merged" }>;

/** A fleet lease, by its exact holder (`fleet-jobs:<job id>`) or its exact label (a job's label is its ticket key), until no lease in the list has it. */
export type FleetLeaseWait = Readonly<{ kind: "fleetLease"; name: string }>;

/** The fleet as a whole, until no `capture` or `maintain` lease is held (`read` leases are shared with captures and do not count), or, with `boxes`, that many free boxes or those named ones (HEY-532). */
export type FleetFreeWait = Readonly<{ kind: "fleetFree"; boxes?: number | readonly string[] }>;

/** Something only the person's own session can do (run a command on their machine, read the board): the exact ask, and the session answers it through the board's API. `holdsMerge: false` says the ask does not concern the run's pull request, which is then not held (HEY-404). */
export type SessionWait = Readonly<{ kind: "session"; ask: string; escalation?: string; holdsMerge?: false }>;

/** A file the run gave up and another run holds, as `<repo>:<path>`, until the board has given it back (HEY-595). */
export type FileWait = Readonly<{ kind: "file"; path: string }>;

/** One event a worker declared it waits on. */
export type Wait = FleetJobWait | CiRunWait | PullRequestWait | TicketWait | SessionWait | FleetLeaseWait | FleetFreeWait | FileWait;

/** Why the board woke a worker: what it waited on finished, one of it failed, or the wait passed its deadline (`on` says what was still pending then, when the wait was declared). */
export type Woke = Readonly<{ at: number; why: "finished" | "failed" | "late"; on?: string; stuck?: readonly string[] }>;

/** What a CI run reading found beyond the run: nothing for a whole run, the jobs of a stuck one (`key` names the run and attempt), the jobs of the name waited on (`all` is every job's name), or the artifact's creation time, or why one of its name will not do. */
export type CiFacts =
  | Readonly<{ what: "run" }>
  | Readonly<{ what: "stuck"; key: string; attempt: number; done: readonly CiJob[]; idle: readonly Readonly<{ name: string; forMs: number }>[] }>
  | Readonly<{ what: "job"; jobs: readonly CiJob[]; all: readonly string[] }>
  | Readonly<{ what: "artifact"; createdAt: string | null; unusable: "older" | "expired" | null }>;

/** How much of a job's or a run's work is done: pages of a fleet job, jobs of a CI run. */
export type Progress = Readonly<{ done: number; total: number }>;

/** What the job service says of a fleet job. `estimatedFinish` is epoch milliseconds; `reason` is why it failed or was cancelled, and `results` where its results are. */
export type JobFacts = Readonly<{ state: string; reason: string | null; results: string | null; progress: Progress | null; estimatedFinish: number | null }>;

/** One lease the fleet holds, as far as the board reads it: who holds it, of which kind, under which label, and on how many boxes (null when the listing does not say). */
export type HeldLease = Readonly<{ holder: string; kind: string; label: string; boxes: number | null }>;

/** What the code host says of a pull request: its state, and the review on its current head (only read for a `reviewed` wait on an open one). */
export type PullFacts = Readonly<{ state: "OPEN" | "MERGED" | "CLOSED"; review: "APPROVED" | "CHANGES_REQUESTED" | null }>;

/** Where an item that could be read stands: not yet over, over well, or over badly. */
export type Settled = "pending" | "finished" | "failed";

/**
 * One item as the board last read it. An item that could not be read (the read said nothing, threw or timed out) is `unreadable`: it is neither finished nor failed, so a flaky read never wakes a worker with a
 * false alarm, and the card says why it could not be read.
 */
export type Reading =
  | Readonly<{ wait: Wait; status: "unreadable"; why: string; mergedBefore?: readonly string[] }>
  | Readonly<{ wait: FleetJobWait; status: Settled; job: JobFacts }>
  | Readonly<{ wait: CiRunWait; status: Settled; run: CiRun; facts?: CiFacts }>
  | Readonly<{ wait: PullRequestWait; status: Settled; pull: PullFacts }>
  | Readonly<{ wait: TicketWait; status: Settled; stateType: string; mergedBefore?: readonly string[]; endedBy?: TicketPull }>
  | Readonly<{ wait: SessionWait; status: "pending" | "finished"; result: string | null }>
  | Readonly<{ wait: FleetLeaseWait | FleetFreeWait; status: "pending" | "finished"; held: readonly HeldLease[] }>
  | Readonly<{ wait: FileWait; status: "pending" | "finished"; holder: string | null }>
  | Readonly<{ wait: BoxWait; status: Settled; rows: readonly BoxRow[]; kept: readonly KeptBox[]; given: readonly string[]; why?: string }>;

/**
 * What the board told an idle worker of one pull request it waits on or opened, by URL: `sig` is the head and the kinds of trouble it was told of (a changes-requested review, red required checks, a conflict), `since` when the board first
 * saw that trouble at that head, and `told` when it delivered the prompt (absent while herdr refuses it). Kept through the worker's newer `working` notes, so a worker that declares its wait again is not told of the same trouble again, and cleared
 * when the pull request is clear of it. A changes-requested review that stands for an hour with the worker idle reads Needs you (`pool-wait-pulls.ts`).
 */
export type FedTrouble = Readonly<{ sig: string; since: number; told?: number; refusal?: string }>;
