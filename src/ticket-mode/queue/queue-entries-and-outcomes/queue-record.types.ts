/** The queue as a whole (`Queue`): its entries and the records kept beside them, with the publish run and the repository holds it carries. Types only. */
import type { TicketCi } from "../../ci-spend/store.types.ts";
import type { Removals } from "../../removals/removals.types.ts";
import type { Interventions } from "../interventions.types.ts";
import type { RunEvent } from "../run-log.types.ts";
import type { Entry } from "./queue-entry.types.ts";
import type { Phase } from "./queue-entry/run.types.ts";
import type { PullRequest } from "./run-outcome.types.ts";
import type { WriterRun } from "./writer-run.types.ts";

/**
 * The board's PUBLISH RUN: a short run that posts the pull requests of the runs a person ticked, all in one go, with the host file's
 * `tickets.publish`. One at a time. It holds a worker slot while it is live, and keeps its last result, so the board can say why one failed.
 */
export type PublishRun = Readonly<{
  id: string;
  /** The runs it publishes, by ticket key, and their open pull requests. */
  keys: readonly string[];
  prs: readonly PullRequest[];
  phase: Phase;
  queuedAt: number;
  startedAt?: number;
  finishedAt?: number;
  workspace?: string;
  pane?: string;
  /** The terminal the publish run's agent was in when it ended, kept after its workspace and pane are cleared (A11-129). */
  lastTerminal?: Readonly<{ workspace: string; pane: string }>;
  seenWorking?: boolean;
  /** Why it failed, once it has: the runs stay Ready to merge. */
  failure?: string;
  /** The version folder its hooks name, recorded when it starts (A11-169). */
  toolRoot?: string;
  toolVersion?: string;
  /** The After-merge checks a `verify` run (one) or a `migrate` pass (up to ten) is for, by id (A11-302). */
  checks?: readonly string[];
  /** The board started this run again by itself once after it failed (A11-494): why it failed, and when it was queued again. A run with it is not retried again. */
  retried?: Readonly<{ failure: string; at: number }>;
}>;

/**
 * `paused`: no queued entry starts while it is true. A new queue starts PAUSED, so queueing is never also starting: a person can queue tickets
 * before what the workers need is ready (a dev environment, a merge) and start them on the board when it is.
 */
export type Queue = Readonly<{ entries: readonly Entry[]; max: number; paused: boolean; publish?: PublishRun; writers?: readonly WriterRun[];
  /** What happened to each run, by ticket key, oldest first (A11-219, ADR 0006). Kept beside the entries so it outlives `dismiss`, `remove` and every transition that builds an entry afresh. Unset until something is logged. */
  runLog?: Readonly<Record<string, readonly RunEvent[]>>;
  /** What each ticket's pushes have cost in CI, by ticket key, as the board last read it (A11-261, `ci-spend/store.ts`). Kept beside the entries for the reason the run log is: a run that is dropped or retried keeps its ticket's total. Unset until something is read. */
  ciSpend?: Readonly<Record<string, TicketCi>>;
  /** The CI budget the sweep last applied, in weighted minutes (HEY-122): the host file's is read on every sweep, and the page shows this one. Unset until a sweep has run. */
  ciBudget?: number;
  /** How often a person had to step in, by UTC day: the runs that went to Needs you and the fixes a chairman session recorded, for the last 30 days (A11-257, `queue/interventions.ts`). Unset until one is counted. */
  interventions?: Interventions;
  /**
   * The Claude allowance as the board last saw it spent (A11-434): the message a run was refused with, and the reset it names. Until then no run starts, since it would be refused as well; it
   * lapses at its reset by itself, and a later reset read from another run replaces it. Unset until a run is first refused.
   */
  allowance?: Readonly<{ text: string; until: number }>;
  /**
   * The host's Claude login as the board last saw it expired (HEY-120, `claude-login.ts`): since when, where it was seen (`check`: the login status said so; `pane`: a worker's pane is at the login screen), and the host. Until it
   * works again no run starts, since it would open at `/login` as well. Unlike the allowance it does not lapse by itself: a person logs in, and the board drops it when a read says the login works. Kept on the queue, as `allowance` is, so a restart does not start runs into it.
   */
  claudeLogin?: Readonly<{ since: number; via: "check" | "pane"; host: string }>;
  /**
   * The repositories the board holds, by clone key (HEY-109, `repo-holds/holds.ts`): a queued run whose repository is held stays queued, with the hold's sentence on its card. Kept on the queue, as `allowance` is, so a restart does not forget
   * that a run's push was refused: the point is that no new run spends hours of work it cannot push. Unset until a repository is held.
   */
  repoHolds?: Readonly<Record<string, RepositoryHold>>;
  /**
   * The repositories GitHub has renamed or transferred, as the board learned it (HEY-152, `repo-moves/moves.ts`): an old `owner/name`, lower-cased, to the name it has now. A pull request a run recorded under the old name is the same one the code host
   * lists under the new. Unlike a `transfer` hold it is not released when the clone's origin is repointed: the old addresses still need translating after that. Unset until a move is learned.
   */
  repoMoves?: Readonly<Record<string, string>>;
  /** The tickets a person took off the board and has not queued again (HEY-574, `removals/removals.ts`), by key: the operator run offers none of them. Unset until a person first removes or queues. */
  removals?: Removals;
  /** When the board first read After-merge lines wherever a ticket writes them (HEY-549), and passed over the old runs. Unset until that pass. */
  afterMergeReadFrom?: number }>;

/**
 * Why the board holds a repository (HEY-109): `push`, a run's push was refused for the access reason; `transfer`, the clone's origin names a repository GitHub has moved. `by` is the ticket whose push check set a `push` hold. A `transfer` hold
 * names the origin as configured and the `owner/name` it moved to. `access` (HEY-392): the code host says this board cannot push there; `configured` is the name asked about, and `movedTo` is set only when the host answered with another, and `under` is the `push` hold it replaced, which a yes does not clear. `archived` (HEY-705) is set on an `access` hold whose repository the code host says is archived, with the pull requests open in it.
 */
export type RepositoryHold = Readonly<{ kind: "push" | "transfer" | "access"; reason: string; since: number; by?: string; configured?: string; movedTo?: string; under?: RepositoryHold; archived?: Readonly<{ openPulls: number }> }>;
