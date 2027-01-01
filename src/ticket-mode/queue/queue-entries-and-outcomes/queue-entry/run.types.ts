/** Part of a queue entry (`../queue-entry.types.ts`): the run itself: its phase and times, its terminal, what its agent waits on, how it ended and what the tracker says of its ticket. Types only. */
import type { StateMove } from "../../../../plugins/contracts/tracker-records.types.ts";
import type { OutcomeRun } from "../../../outcomes/index.types.ts";
import type { Outcome } from "../run-outcome.types.ts";

export type Phase = "queued" | "starting" | "running" | "finished";

/** A Claude Code safety prompt the pool declined on a run: see {@link Entry.declined}. */
export type Declined = Readonly<{ command: string; warning: string; agent?: string; at: number; count: number; told: boolean; lost?: true }>;

/** The fields of a queue entry for the run itself: its phase and times, its terminal, what its agent waits on, how it ended and what the tracker says of its ticket. */
export type EntryRun = Readonly<{
  phase: Phase;
  queuedAt: number;
  /** When the board stopped this run at work and queued it again (HEY-276): it starts before the runs of its priority that were only waiting. It counts while it is the entry's `queuedAt`, so a later queueing for another reason ends it. */
  interruptedAt?: number;
  startedAt?: number;
  /** Set on a round the board started with every place taken (HEY-679): while it is live and more places are held than the limit, no other starts above it. Dropped at the run's next start. */
  aboveLimit?: true;
  finishedAt?: number;
  /** The herdr workspace the run's agent is in, while it has one. A finished run that still has one is parked: see {@link park}. */
  workspace?: string;
  /** The herdr pane the run's agent is in, beside its workspace. */
  pane?: string;
  /** The terminal the run's agent was in when the run ended, kept after its workspace and pane are cleared, so a link to it says the run ended (A11-129). */
  lastTerminal?: Readonly<{ workspace: string; pane: string }>;
  /** Seen `working` at least once, so a later `idle` means a finished turn and not a prompt not yet taken. */
  seenWorking?: boolean;
  /** The agent is in a state that needs a person (a dialog, a prompt), as herdr reported it. */
  waiting?: boolean;
  /** The first line of the dialog a waiting agent sits on, when the pool could read one from its pane. Cleared when the run stops waiting (A11-174). */
  prompt?: string;
  /**
   * Set while the run's worker is out of Claude allowance (A11-434): the message it was refused with, when the allowance returns, and when the board first held it. The run reads
   * Waiting: allowance, and is never ended for it, as crashed, failed or for having no outcome. Dropped when its agent works again. `untold`: herdr refused the word that it is back while it waited for the agent (HEY-426).
   */
  allowance?: Readonly<{ text: string; until: number; since: number; untold?: true }>;
  /**
   * Set while the model provider has not answered the run's last turn (HEY-640): when the board last held or told it, and how many times it has told it to carry on. The run is not ended for having no outcome while it
   * waits. Dropped when the model answers again.
   */
  providerWait?: Readonly<{ at: number; tries: number }>;
  /**
   * Set while the run's pane is at Claude Code's login screen (HEY-120): when the board first held it. The run reads Waiting: Claude login, and is never given a fresh agent or ended for it: the login is the host's, not the run's.
   * Dropped when its agent works again, or when the host's login works again and the run is queued again (`login-restored`).
   */
  loginHeld?: Readonly<{ since: number }>;
  /**
   * The Claude Code safety prompt the pool last answered No to on this run (A11-174): the command it asked about, its warning, the subagent that raised it (absent for the main agent, A11-209), when, how many the run has had
   * answered (bounded), whether the agent has been told yet (herdr refuses a message to an agent that still reads blocked), and whether it was logged as never told (`lost`, HEY-426). Dropped when the run ends.
   */
  declined?: Declined;
  outcome?: Outcome;
  tokens?: Readonly<{ input: number; output: number }>;
  /**
   * The run's outcome record so far (A11-430, `outcomes/outcome-record.ts`): when it first started and how each of its rounds ended, with the tokens each spent. Each round's end adds one and appends
   * the run's record to the outcome log. A review round, a talk session and a retried review round carry it, as the same run in the same session; any other retry starts a fresh worker, and so a fresh run without it.
   */
  outcomeRun?: OutcomeRun;
  /**
   * The state the board moved the ticket out of when a run started it, and the one it moved it to: the record the board puts the ticket back by
   * when the run ends without a pull request. Kept until it is put back, so it survives a restart and a retry. See {@link recordMove}.
   */
  movedFrom?: StateMove;
  /**
   * The ticket that this run's ticket was filed as on the board that owns its repository (HEY-138, HEY-318), written as soon as that board answers: a move whose later steps failed is finished from it, and files nothing a second time.
   * `progress` names the steps that then closed the ticket here, and the state the state step left it in, so that none of them is done twice.
   */
  refiled?: Readonly<{ key: string; url: string; board: string; repo: string; movedTo: string; byBoard?: true; progress?: Readonly<{ done: readonly string[]; state?: string }> }>;
  /** The ticket's state type in the tracker once the run has finished, as last read. */
  trackerState?: string;
}>;
