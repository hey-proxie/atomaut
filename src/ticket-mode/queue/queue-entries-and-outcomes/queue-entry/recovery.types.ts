/** Part of a queue entry (`../queue-entry.types.ts`): the copy of atomaut a run uses, and how a run that stopped is held, restarted and moved on. Types only. */
import type { CiHold } from "../../../ci-spend/store.types.ts";
import type { CrashRetry } from "../../../outside-calls/crash-retry.types.ts";
import type { FallbackSite, FreshAgent } from "../../../outside-calls/fallback-once.types.ts";
import type { PluginCopy, StoppedForUpdate } from "../../queue-pins.types.ts";
import type { Standoff } from "../../review/queue-standoff.types.ts";
import type { CapRound, TicketWait } from "../../rounds/queue-cap.types.ts";
import type { AutoAnswer } from "../../ticket-reads/auto-answer-record.types.ts";
import type { StoppedForBlocker } from "../../waits/queue-blocker-wait.types.ts";
import type { BrokenBlocker, CycleRound } from "../../waits/queue-cycle.types.ts";

/**
 * The board sent a running run the resume prompt (A11-279): when, and why, after a restart or after its agent sat idle since `idleSince`; `refused` is herdr's reason when it would not take the prompt, which the card
 * says in its place. `restart` is set when the run waited on a background command that a boot or a herdr restart ended: which one, and when the board read it (HEY-398). `environment` is set when the pane had lost the run's environment (A11-279): `restored` when the board started the run again with it, `missing` when it could not.
 */
export type ResumeNote = Readonly<{ at: number; after: "restart" | "idle"; idleSince?: number; refused?: string; environment?: "restored" | "missing"; restart?: Readonly<{ by: "boot" | "herdr"; at: number }> }>;

/** How the board took a live pane back (A11-240): a run caught `starting` by a restart, or one it had marked crashed whose worker was found working, and why it had been crashed. */
export type Readopted = Readonly<{ at: number; from: "starting" }> | Readonly<{ at: number; from: "crashed"; reason: string }>;

/** The fields of a queue entry for the copy of atomaut a run uses, and how a run that stopped is held, restarted and moved on. */
export type EntryRecovery = Readonly<{
  /** The version of atomaut the run's hooks were written for, when it is known (A11-169). See {@link ToolPin}. */
  toolVersion?: string;
  /** The version folder those hooks name; the folder is kept while this run holds a workspace. */
  toolRoot?: string;
  /** The conventions plugins' installs the run's session was started with. Best effort: absent when the install record could not be read. */
  pluginCopy?: readonly PluginCopy[];
  /** Set when a breaking update stopped this run and queued it again; its round resumes the same session on the new version. */
  stoppedForUpdate?: StoppedForUpdate;
  /** Set when its worker declared a wait on other tickets and the board stopped the run and queued it again behind them (A11-272); its round resumes the same session once they are done. */
  stoppedForBlocker?: StoppedForBlocker;
  /** Set when the board held this run at the host's expired Claude login and queued it again once the login worked (HEY-120); its round resumes the same session. */
  stoppedForLogin?: Readonly<{ at: number }>;
  /** When the run first started (A11-261): its CI figures count the workflow runs created from then on, and a review round carries it, so every push of the run is counted. A retry builds the entry afresh and starts the count again. */
  ciSince?: number;
  /** Set on a run the board stopped and queued again because its ticket's CI passed twice its budget (A11-261): why, and how many board passes have gone by. The queued run is held back until two have, and its brief carries the reason. Dropped when the round starts. */
  ciHold?: CiHold;
  /** Set on a finished run whose ticket's CI passed twice its budget (A11-261): the reason, for the brief of its next round, which is neither stopped nor held for it. Carried by a round, and dropped when the round starts. */
  ciTold?: string;
  /** Set when the board took this run's live pane back after a restart, or after it had marked the run crashed (A11-240): the card says so. A retry or a review round, which build the entry afresh, drop it. */
  readopted?: Readopted;
  /** Set on a run a restart lost, when it was queued again (A11-240): the run is queued again once, so a second loss in the same chain ends it. A retry or a review round, which build the entry afresh, drop it. */
  lostInRestart?: Readonly<{ at: number }>;
  /**
   * The automatic fallbacks the board has taken for this ticket instead of parking it for a person, by site (A11-490): each is taken once. Carried by every requeue the board makes, so its rounds and fresh agents share it; a
   * person's Retry drops it, so their Retry gets each fallback again.
   */
  fallbacks?: readonly FallbackSite[];
  /** Set on a run the board stopped and queued again with a fresh agent, as a fallback instead of parking it (A11-490): why, and when. Its brief says so when that start is the one queued then (`replacedThisStart`). */
  freshAgent?: FreshAgent;
  /** Set on a run that crashed on a transient network error and the board will start again by itself, and on the run queued again for it (A11-345): how many automatic retries it has had, and when the next may start. A person's retry, which builds the entry afresh, drops it. */
  crashRetry?: CrashRetry;
  /**
   * When the board first saw a running run's agent idle at a prompt with no outcome but a `working` note (A11-279): its idle clock, which the board resumes it on after ten minutes. Dropped when it is seen working, or
   * waiting, and when the run ends.
   */
  idleSince?: number;
  /** Set while the idle watch's last read of an idle run, its transcript or its pane, showed background work running (HEY-5, HEY-126): the run waits on it, so `needs_attention` does not list it as idle. Dropped with `idleSince`. */
  idleBackground?: true;
  /** The board's last resume prompt to this running run (A11-279), which its card says: see {@link ResumeNote}. Dropped once the run writes an outcome after it, and when the run ends. */
  resume?: ResumeNote;
  /** Set while a re-review at an unchanged head stays not convinced (A11-290): see {@link Standoff}. Carried through every round, and dropped when the pull request's head moves on. */
  standoff?: Standoff;
  /** Set on the review round that starts as the planner for a run at the board's round cap (A11-343): see {@link CapRound}. Dropped when the planner's round is decided. */
  capRound?: CapRound;
  /** How many times the board has asked the planner about this run at its round cap (A11-343), and how many rounds it started that counted toward no cap. Both are bounded ({@link MAX_CAP_PLANS}, `MAX_FEEDBACK_ROUNDS`), so a dispute cannot go on for ever. Carried through every round. */
  capPlans?: number;
  freeRounds?: number;
  /** Set on a finished run the planner marked as waiting on another ticket (A11-343): see {@link TicketWait}. The run reads Waiting, and is dropped from the wait when that ticket's pull request merges. */
  waitingOnTicket?: TicketWait;
  /** Set on the run that is the planner's round for a wait cycle of blockers alone (A11-497): see {@link CycleRound}. The round replaced a queued run, which goes back on the queue when the round is decided. */
  cycleRound?: CycleRound;
  /** The blockers this run no longer waits on, because the planner broke a wait cycle at them (A11-497): see {@link BrokenBlocker}. The tracker still lists them. Carried through every rebuild of the entry, so the cycle does not form again. */
  brokenBlockers?: readonly BrokenBlocker[];
  /** Set when the answerer answered this run's question from what is written down, instead of parking it for a person (A11-438): see {@link AutoAnswer}. The same question is never answered automatically twice while it is set; a round that builds the entry afresh drops it. */
  autoAnswer?: AutoAnswer;
  /** The ticket's description as of the last decision of a person the answerer heard, so each counts once (HEY-52). */
  decisionsHeard?: string;
}>;
