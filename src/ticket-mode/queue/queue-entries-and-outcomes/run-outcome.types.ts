/** How a worker's run ends (`Outcome`), what it writes while it still works (`WorkingOutcome`), and the note the board keeps on a running run (`WorkingNote`). Types only. */
import type { FedTrouble, Wait, Woke } from "../../wait-on/index.types.ts";

/** A pull request a run opened: the repository it is in and its web address. */
export type PullRequest = Readonly<{ repo: string; url: string }>;

/**
 * A change a worker proposes to its ticket's text (A11-91): the title and description it would have, and why. A field it leaves out stays as it is.
 * `base` is the text the tracker held when the board recorded the proposal, which Apply checks the ticket still holds before it writes anything: the
 * board records it, the worker never does. The board applies a proposal only on a person's request.
 */
export type ProposedEdit = Readonly<{ title?: string; description?: string; why: string; base?: Readonly<{ title: string; description: string }> }>;

/**
 * How a finished run ended. A worker writes the first eight; the pool decides the rest.
 * A `draft-pr` names what remains of the ticket after its pull request in `partial`, when the worker declared it partial: the pull request then links the ticket and leaves it open, so the board does not complete it on a merge.
 * A `ready-pr` is what a worker writes when it opened its pull requests ready for review on a machine with `tickets.drafts: false`, so there is nothing to approve.
 * A `checked` run found nothing to change; nothing is asked of a person, so the run is not Needs you, and it is not retried: a second worker would check the same thing again. `finished` says whether anything is left to do on the ticket: the board closes a finished one, and lists `left`, which `who` acts on, for one that is not. All three are absent from a run that did not say.
 * A `done` run verified every Done-when item of a ticket that needs no code or pull request, and `evidence` says, per item, what it ran or read and what it showed. The board completes the ticket on the tracker, posts the reason and the evidence on it, and the run is Completed.
 * On `needs-human`, `unreadable` is set when the worker's outcome file failed its contract, so the reason names the field and the run is read again once the file changes; it is optional, so a queue stored before it still reads. `escalation` is the id of the escalation-list item the stop names. `holdsMerge: false` says the stop does not concern the run's pull request (HEY-404). `refused` is set only as the file is read, on a kind the board cannot end the run on, with the refusal's words: the pool sends it back to the worker once and records the outcome without it.
 */
export type Outcome =
  | Readonly<{ kind: "draft-pr"; prs: readonly PullRequest[]; partial?: string }>
  | Readonly<{ kind: "ready-pr"; prs: readonly PullRequest[]; partial?: string }>
  | Readonly<{ kind: "reviewed"; prs: readonly PullRequest[] }>
  | Readonly<{ kind: "planned" }>
  | Readonly<{ kind: "checked"; reason: string; edit?: ProposedEdit; finished?: boolean; left?: string; who?: string; onlyAfterMerge?: boolean }>
  | Readonly<{ kind: "done"; reason: string; evidence: readonly string[]; edit?: ProposedEdit }>
  | Readonly<{ kind: "wrong-repo"; where: string }>
  | Readonly<{ kind: "needs-human"; reason: string; edit?: ProposedEdit; unreadable?: true; escalation?: string; refused?: string; holdsMerge?: false }>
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
  /** HEY-447: when the board stopped counting this run to the slots, because it only waits (`queue/waits/slot-free-wait.ts`); absent from a run that holds one. */
  slotFreedAt?: number;
  waits?: readonly Wait[]; waitText?: string; woke?: Woke; wakeTries?: number; wakeRefusal?: string; ended?: readonly Wait[]; repeat?: true;
  fed?: Readonly<Record<string, FedTrouble>>;
  /** The stuck CI runs the worker was told of, by run and attempt (HEY-264): kept through its newer notes, so each attempt is told once. */
  stuckTold?: readonly string[];
  /** The boxes the run was given when it was woken from a box wait, and when (HEY-532): kept from the other runs for a while, and through its newer notes. */
  boxesGiven?: Readonly<{ boxes: readonly string[]; at: number }>;
}>;
