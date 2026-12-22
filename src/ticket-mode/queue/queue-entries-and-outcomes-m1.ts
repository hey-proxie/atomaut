/**
 * Split out of `src/ticket-mode/queue/queue-entries-and-outcomes.ts` so every part stays within 500 lines (max-lines burndown, module 34 declarations).,Moved: BACKGROUND_GONE, BACKGROUND_GONE_MS, Background, ChildOrder, Continues, Declined, LIVE, MAX_WRITER_RUNS, Outcome, PLAN_BATCH_MAX, Phase, PlanFirst, ProposedEdit, PublishRun, PullRequest, Readopted, RepoHold, ResumeNote, RunChoice, SETTLED, WorkingNote, WorkingOutcome, WriterForm, WriterMode, WriterPhase, WriterRun, WriterStatus, WriterTicket, WrittenOutcome, byIdentifier, childOrder, refuseParents, writerLive, writerStatus. The reasoning each declaration carries moved with it.
 */
// @ts-check

import type { FedTrouble, Wait, Woke } from "../wait-on/wait-types.ts";
import type { Blocker, Ticket } from "../source.ts";
import type { Priority } from "../writer.ts";
import type { Placement } from "../writer-placement.ts";
import type { AfterWriting, QueueAfter } from "./queue-after-writing.ts";

/** A pull request a run opened: the repository it is in and its web address. */
export type PullRequest = Readonly<{ repo: string; url: string }>;

/**
 * A change a worker proposes to its ticket's text (A11-91): the title and description it would have, and why. A field it leaves out stays as it is.
 * `base` is the text the tracker held when the board recorded the proposal, which Apply checks the ticket still holds before it writes anything: the
 * board records it, the worker never does. The board applies a proposal only on a person's request.
 */
export type ProposedEdit = Readonly<{ title?: string; description?: string; why: string; base?: Readonly<{ title: string; description: string }> }>;

/** How a finished run ended. A worker writes the first eight; the pool decides the rest. */
export type Outcome =
  /**
   * `partial` is what remains of the ticket after this pull request, when the worker declared it partial: the pull request then links the ticket
   * and leaves it open, so the board does not complete it on a merge (A11-92).
   */
  | Readonly<{ kind: "draft-pr"; prs: readonly PullRequest[]; partial?: string }>
  /** A worker opened its pull requests ready for review, on a machine with `tickets.drafts: false`: there is nothing to approve. */
  | Readonly<{ kind: "ready-pr"; prs: readonly PullRequest[]; partial?: string }>
  /** A review run marked its pull requests ready, answered their review and left their checks passing. */
  | Readonly<{ kind: "reviewed"; prs: readonly PullRequest[] }>
  | Readonly<{ kind: "planned" }>
  /**
   * The worker checked what the ticket asks and found nothing to change: the reason says what it checked and what it found. Nothing is asked of a
   * person, so the run is not Needs you, and it is not retried: a second worker would check the same thing again. `finished` says whether anything
   * is left to do on the ticket (HEY-273): the board closes a finished one, and lists `left`, which `who` acts on, for one that is not. All three are
   * absent from a run that did not say.
   */
  | Readonly<{ kind: "checked"; reason: string; edit?: ProposedEdit; finished?: boolean; left?: string; who?: string }>
  /**
   * The worker verified every Done-when item of a ticket that needs no code or pull request, and `evidence` says, per item, what it ran or read and
   * what it showed (A11-91). The board completes the ticket on the tracker, posts the reason and the evidence on it, and the run is Completed.
   */
  | Readonly<{ kind: "done"; reason: string; evidence: readonly string[]; edit?: ProposedEdit }>
  | Readonly<{ kind: "wrong-repo"; where: string }>
  /**
   * `unreadable` is set when the worker's outcome file failed its contract, so the reason names the field and the run is read again once the file
   * changes (A11-118). Optional, so a queue stored before it still reads. `escalation` is the id of the escalation-list item the stop names (A11-257). `refused` is set only as the file is read, on a kind the
   * board cannot end the run on, with the refusal's words: the pool sends it back to the worker once and records the outcome without it (A11-489).
   */
  | Readonly<{ kind: "needs-human"; reason: string; edit?: ProposedEdit; unreadable?: true; escalation?: string; refused?: string }>
  | Readonly<{ kind: "no-outcome" }>
  | Readonly<{ kind: "crashed"; reason: string }>
  | Readonly<{ kind: "stopped" }>;

/**
 * What a worker may write that is NOT how its run ended: `working` says its own background work (a shell, a Monitor or a task) is still running
 * and will wake it, so the turn it ends is not the run's end. The pool keeps such a run In progress and records the reason as its
 * {@link WorkingNote}; the next outcome the worker writes replaces it as usual. It is never a {@link Outcome}, so no finished run holds one.
 *
 * A11-236: `waitingOn` names the background job it waits for, and `until` (ms, from an ISO time in the file) is when it expects the wait to be over: the
 * board reads it as the bound of the wait. Both are optional; a `working` with a reason alone waits for `BACKGROUND_WAIT_MS` (three hours).
 *
 * A11-245: `waitingOn` may instead be a list of events the board reads for the worker (a fleet job, a CI run, a pull request, a ticket): `waits` holds them, and `waitingOn` is then absent. That is a DECLARED
 * wait, which the board wakes the worker from; a `waitingOn` string is an undeclared one, held by the worker's own shell.
 */
export type WorkingOutcome = Readonly<{ kind: "working"; reason: string; waitingOn?: string; waits?: readonly Wait[]; until?: number }>;

/** Anything a worker can leave in its outcome file: how its run ended, or that it is still working in the background. */
export type WrittenOutcome = Outcome | WorkingOutcome;

/**
 * A running run's latest note, from a `working` outcome: the reason it gave, and `at`, when it wrote the file, so only a newer one replaces it.
 * `idleSince` is when its agent was last seen settling into idle with this note and no newer outcome, and is dropped while the agent works.
 * `stalled` is set once the agent has stayed idle like that for `tickets.stallMinutes`: the board says so, so a run whose background work never
 * woke it, or that forgot its final outcome, is still noticed. Being stalled ends nothing.
 *
 * A11-85: its pane shows no background work (a shell or a Monitor) while it is idle: `noBackgroundSince` is when the board first saw that, and once
 * it has been so for {@link BACKGROUND_GONE_MS}, `stalled` is set with `stallReason` {@link BACKGROUND_GONE}, and `resumed` says the board has
 * prompted the worker once to check its background work and carry on. `resumed` outlasts a newer note, so a worker that writes `working` again with
 * nothing running is refused by the stop hook, not prompted in a loop; live background work seen again clears it.
 *
 * A11-236: a note that names a job (`waitingOn`, with `until` the end of its wait), or whose pane shows live background work, is `waiting` while the agent
 * is idle and the time is before `waitDeadline`: the board says it waits on background work, and the idle clock does not stall it. Past the
 * deadline with no newer outcome it is `stalled` as before, and `stallReason` names the job.
 *
 * A11-245: a note whose outcome declared `waits` is a wait the board watches. `waitText` is what the card says of it, built at each poll. `woke` says the board prompted the worker once (written BEFORE the
 * prompt is sent, so a restart or a repeated tick never sends it twice), `wakeTries` counts the prompts herdr refused and `wakeRefusal` says why. `ended` is the items a finished or failed wake told the worker
 * had ended, and `repeat` marks a new note that declared only those again: the board wakes nothing for it and marks the run stalled.
 */
export type WorkingNote = Readonly<{
  reason: string; at: number; idleSince?: number; stalled?: boolean; stallReason?: string; noBackgroundSince?: number; resumed?: boolean;
  waitingOn?: string; until?: number; waiting?: true;
  waits?: readonly Wait[]; waitText?: string; woke?: Woke; wakeTries?: number; wakeRefusal?: string; ended?: readonly Wait[]; repeat?: true;
  fed?: Readonly<Record<string, FedTrouble>>;
  /** The stuck CI runs the worker was told of, by run and attempt (HEY-264): kept through its newer notes, so each attempt is told once. */
  stuckTold?: readonly string[];
}>;

/** The stall reason of a run idle with no background work for {@link BACKGROUND_GONE_MS}: nothing will wake it, so the board prompts it once. */
export const BACKGROUND_GONE = "background work gone";

/** How long a run whose pane shows no background work may sit idle on a `working` note before the board marks it stalled: six 30-second ticks. */
export const BACKGROUND_GONE_MS = 3 * 60_000;

/**
 * What the board reads of a run's background work: `live` when a shell, a Monitor or an agent runs, `over` when the run's transcript shows none running, `none` when its
 * pane counts none (a pane cannot show a background agent alone, so this may be wrong), or null when neither can be read.
 */
export type Background = "live" | "none" | "over" | null;

export type Phase = "queued" | "starting" | "running" | "finished";

/** A Claude Code safety prompt the pool declined on a run: see {@link Entry.declined}. */
export type Declined = Readonly<{ command: string; warning: string; agent?: string; at: number; count: number; told: boolean }>;

/**
 * The board sent a running run the resume prompt (A11-279): when, and why, after a restart or after its agent sat idle since `idleSince`; `refused` is herdr's reason when it would not take the prompt, which the card
 * says in its place. `environment` is set when the pane had lost the run's environment (A11-279): `restored` when the board started the run again with it, `missing` when it could not.
 */
export type ResumeNote = Readonly<{ at: number; after: "restart" | "idle"; idleSince?: number; refused?: string; environment?: "restored" | "missing" }>;

/** How the board took a live pane back (A11-240): a run caught `starting` by a restart, or one it had marked crashed whose worker was found working, and why it had been crashed. */
export type Readopted = Readonly<{ at: number; from: "starting" }> | Readonly<{ at: number; from: "crashed"; reason: string }>;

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
 * Why the board holds a repository (HEY-109): `push`, a run's push was refused for the access reason; `transfer`, the clone's origin names a repository GitHub has moved. `by` is the ticket whose push check set a `push` hold. A `transfer` hold
 * names the origin as configured and the `owner/name` it moved to.
 */
export type RepoHold = Readonly<{ kind: "push" | "transfer"; reason: string; since: number; by?: string; configured?: string; movedTo?: string }>;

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
  /** Who asked, when an agent did (HEY-161): `mcp` for the `write_tickets` tool, a ticket's key for a run's `writer-request.json`. Such a request counts against `tickets.filing.dailyCap` and is held while the tracker is full. Absent on a person's request, which is never capped. */
  agent?: string;
}>;

/** The most new-ticket requests that are not finished at once: a fourth is refused until one ends. */
export const MAX_WRITER_RUNS = 3;

/**
 * Where a new-ticket request is on the board: queued, writing (its agent, or the board making its tickets), waiting for the person to answer its
 * agent in the terminal, done, or failed.
 */
export type WriterStatus = "queued" | "writing" | "waiting" | "done" | "failed";

/** The status of a writer run, from its phase, its wait and its failure. PURE. */
export function writerStatus(run: WriterRun): WriterStatus {
  if (run.failure !== undefined) return "failed";
  if (run.phase === "queued") return "queued";
  if (run.phase === "finished") return "done";
  if (run.waiting !== undefined) return "waiting";
  return "writing";
}

export type RunChoice = Readonly<{ model: string; effort: string }>;

export const LIVE: ReadonlySet<Phase> = new Set(["starting", "running"]);

/** The most tickets one planning run plans. A larger batch is split into runs of this many, in queue order. */
export const PLAN_BATCH_MAX = 8;

/** Which tickets one press of Queue plans first, and on what. `batch` plans them together, {@link PLAN_BATCH_MAX} to a run. */
export type PlanFirst = Readonly<{ keys: ReadonlySet<string>; choice: RunChoice; batch?: boolean }>;

/** The order a parent's children are queued in, and what the board says about how it was found. */
export type ChildOrder = Readonly<{ keys: readonly string[]; note: string | null }>;

/**
 * The order to queue a parent's open sub-issues in. PURE.
 *
 * BLOCKING ORDER WHERE THE TRACKER GIVES ONE. `blockers` is the tracker's "blocked by" for each child, as `TicketSource.blockers` reads it, or
 * null for a source that cannot say. A child blocked by a sibling goes after that sibling; a blocker that is not one of the siblings orders
 * nothing here, because the queue holds a run back on it anyway (`board-view.ts`'s `waitsOn`). Among children free to go, identifier order
 * decides, so the same relations always give the same order. Where the tracker gives no order at all, or its relations go round in a cycle,
 * the rest go in identifier order and the note says so, so the person is never told an order is the tracker's when it is not.
 */
export function childOrder(children: readonly string[], blockers: ReadonlyMap<string, readonly Pick<Blocker, "key">[]> | null): ChildOrder {
  const keys = [...new Set(children)].sort(byIdentifier);
  if (blockers === null) return { keys, note: "the tracker gives no blocking order, so they are queued in identifier order" };
  const siblings = new Set(keys);
  const waitsFor = new Map(keys.map((key) => [key, new Set((blockers.get(key) ?? []).map(({ key: blocker }) => blocker).filter((b) => siblings.has(b) && b !== key))]));
  const ordered: string[] = [];
  const left = new Set(keys);
  while (left.size > 0) {
    const free = [...left].find((key) => [...waitsFor.get(key)!].every((blocker) => !left.has(blocker)));
    if (free === undefined) {
      const rest = [...left];
      return { keys: [...ordered, ...rest], note: `the blocking relations among ${rest.join(", ")} go round in a cycle, so those are queued in identifier order` };
    }
    ordered.push(free);
    left.delete(free);
  }
  return { keys: ordered, note: null };
}

/** Two tracker keys in identifier order: by team, then by number as a number, so `A11-9` comes before `A11-10`. PURE. */
export function byIdentifier(left: string, right: string): number {
  const [, teamLeft = left, numberLeft = "0"] = /^(.*)-(\d+)$/.exec(left) ?? [];
  const [, teamRight = right, numberRight = "0"] = /^(.*)-(\d+)$/.exec(right) ?? [];
  return teamLeft.localeCompare(teamRight) || Number(numberLeft) - Number(numberRight) || left.localeCompare(right);
}

/**
 * Refuse a PARENT: a ticket the tracker says has open sub-issues. An epic has nothing of its own to build, so a worker given one plans it, runs,
 * and ends in Needs you with nothing done; one was queued, planned and run twice before this rule (A11-76). The board hides a parent's checkbox,
 * but the page is not the only caller of the API, so the queue holds the rule itself. The reason names each parent, how many sub-issues it has
 * open, and what to do instead. A ticket whose sub-issues are all done or canceled has none open and is queued as any other. PURE.
 */
export function refuseParents(tickets: readonly Ticket[]): void {
  const parents = tickets.filter((ticket) => (ticket.children?.length ?? 0) > 0);
  if (parents.length === 0) return;
  const named = parents.map(({ key, children = [] }) => `${key} has ${children.length} open sub-issue${children.length === 1 ? "" : "s"} (${children.join(", ")})`);
  throw new Error(`${named.join("; ")}: a parent is not queued, because it has nothing of its own to build. Queue its children instead`);
}

/** The work a continuation run follows (HEY-225): the pull requests that merged, and the words of the `Partial` declaration that said what remains. */
export type Continues = Readonly<{ prs: readonly string[]; remains: string }>;

/** The tracker states a finished run can end in, after which its ticket is not read again. */
export const SETTLED = new Set(["completed", "canceled", "duplicate"]);

/** Whether a writer run holds a worker slot: it is starting or running. */
export const writerLive = (run: WriterRun): boolean => run.phase === "starting" || run.phase === "running";
