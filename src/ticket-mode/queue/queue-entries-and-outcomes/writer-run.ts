/** A new-ticket request on the board (`WriterRun`): the record of its run, and its status, read from its phase, its wait and its failure. */
import type { Priority } from "../../run-filing/writer.ts";
import type { Placement } from "../../run-filing/writer-placement.ts";
import type { AfterWriting, QueueAfter } from "../queue-after-writing.ts";

/**
 * A ticket a new-ticket run created, as the board shows it (A11-135): its key, its address when the tracker has the ticket, and whether Pick's list
 * shows it. The run filed it itself; the board reads it back from the tracker to show it.
 */
export type WriterTicket = Readonly<{ key: string; url: string | null; inPick: boolean | null;
  /** What the tracker held for the ticket when the board read it back, shown on the request's Done row (A11-199). None for a ticket that could not be read. */
  title?: string; priority?: number; project?: string | null }>;

/** The ticket-writing run's mode: `quick` runs unattended, `grill` asks the person in its terminal first. `verify` and `migrate` (A11-302) are runs the board starts for After-merge checks, which file no ticket (`after-merge/verify.ts`). */
export type WriterMode = "quick" | "grill" | "verify" | "migrate";

/** The choices the form made, each a requirement in the writer's brief. */
export type WriterForm = Readonly<{ project?: string; repo?: string; goal?: string; priority?: Priority; parent?: string }>;

/** The phases of a writer run. Only `starting` and `running` hold a worker slot. */
export type WriterPhase = "queued" | "starting" | "running" | "finished";

/** A new-ticket request and the run that files its ticket: a record of its own, not a ticket entry, since its ticket does not exist yet. */
export type WriterRun = Readonly<{
  id: string;
  request: string;
  mode: WriterMode;
  /** Who places the ticket. A run queued before placement existed has the placement its form implies (`placementOf`). */
  placement: Placement;
  form: WriterForm;
  /** The key of the team the ticket is filed in (such as `A11`), set by a request the board makes itself (A11-267). A person's request has none: its team is the form's parent's, else the host's. */
  team?: string;
  /** The model and effort the run is stamped with when it is queued (the Settings choice, else the host file's). Absent on a run queued before that. */
  model?: string;
  effort?: string;
  phase: WriterPhase;
  queuedAt: number;
  startedAt?: number;
  finishedAt?: number;
  workspace?: string;
  pane?: string;
  /** Whether the agent has been seen working, which lets a grill run's next outcome be told from its last. */
  seenWorking?: boolean;
  /**
   * A grill run whose agent has ended its turn with no outcome, and is waiting for the person to answer in its terminal: the question the agent asked,
   * and when the wait began. Cleared when the agent works again (A11-129).
   */
  waiting?: Readonly<{ question: string; since: number }>;
  /** The terminal the run's agent was in when the run ended, kept after the run's record ends so a link to it says so (A11-129). */
  lastTerminal?: Readonly<{ workspace: string; pane: string }>;
  /** Why the run failed, once it has. A stopped run says so. */
  failure?: string;
  /** The tickets the run created, in the order it created them, shown as links once the run ends. */
  tickets: readonly WriterTicket[];
  /** The key of the ticket a Grill run grills, which it writes its answers into rather than filing a ticket (A11-134). */
  ticket?: string;
  /** The description of that ticket when the Grill started: the answers are written only while it still holds this text. */
  startedFrom?: string;
  /** The Decisions entries the board wrote into that ticket for the record alone since the Grill started (HEY-406): they are no change of its text. */
  boardRecords?: readonly string[];
  /** The version folder its hooks name, recorded when it starts (A11-169). */
  toolRoot?: string;
  toolVersion?: string;
  /** The After-merge checks a `verify` run (one) or a `migrate` pass (up to ten) is for, by id (A11-302). */
  checks?: readonly string[];
  /** The request asked for its tickets to be queued once the run ends cleanly (A11-420), on the queue defaults stamped when it was made. Absent: they stay in the backlog. */
  queueAfter?: QueueAfter;
  /** How the queueing went once a run with `queueAfter` ended (A11-420). Absent on a run without it, and on one still under way. */
  afterWriting?: AfterWriting;
  /** The failed run this one is the board's one automatic retry of (A11-494): its id, and why it failed. A run with it is not retried again. */
  retryOf?: Readonly<{ id: string; failure: string }>;
  /** The board queued this failed run again (HEY-285): its retry speaks for the request, even once the retry is dismissed. */
  retried?: true;
  /** A person's session asked this failed request again without it counting against the daily cap (HEY-285): a request asked for this way gets no second one. */
  capFree?: true;
  /**
   * Who asked, when no person did (HEY-161): `mcp` for the `write_tickets` tool, a ticket's key for a run's `writer-request.json`, `board` for a request the board makes itself (HEY-284). An agent's request counts against
   * `tickets.filing.dailyCap` and is held while the tracker is full, which its own route decides before it is queued. Absent on a person's request, which is never capped and takes the next free slot at once.
   */
  agent?: string;
}>;

/** The most new-ticket requests that are not finished at once: a fourth is refused until one ends. */
export const MAX_WRITER_RUNS = 3;

/**
 * Where a new-ticket request is on the board: queued, writing (its agent, or the board making its tickets), waiting for the person to answer its
 * agent in the terminal, done, or failed.
 */
export type WriterStatus = "queued" | "writing" | "waiting" | "done" | "failed";

/**
 * The status of a writer run, from its phase, its wait and its failure. PURE.
 * @param run the writer run to read
 */
export function writerStatus(run: WriterRun): WriterStatus {
  if (run.failure !== undefined) return "failed";
  if (run.phase === "queued") return "queued";
  if (run.phase === "finished") return "done";
  if (run.waiting !== undefined) return "waiting";
  return "writing";
}

/**
 * Whether a writer run holds a worker slot: it is starting or running.
 * @param run the writer run to check
 */
export const writerLive = (run: WriterRun): boolean => run.phase === "starting" || run.phase === "running";
