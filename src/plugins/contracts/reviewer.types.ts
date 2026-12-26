/** A pull request at one head: its url, and the commit the reviewer reads and the verdict is on. */
export type ReviewerRef = Readonly<{ pr: string; head: string }>;

/** A reply to a review that asked for changes: who wrote it, where it can be read, and what it says. */
export type ReviewerReply = Readonly<{ author: string; url: string; text: string }>;

/** One line of the pull request description that changed since the reviewer's last look: an old line that is gone (`removed`), or a new one (`added`). */
export type ReviewBodyLine = Readonly<{ kind: "removed" | "added"; text: string }>;

/**
 * What the pool tells a reviewer beyond the pull request. `doneWhen` is the ticket's Done-when section, both parts, and its Acceptance section, or null when the pool holds no ticket for the pull request (one a person
 * opened, or a run since removed): then the pull request body is the only copy of the contract the reviewer has. `rereview` is present when the head already has this reviewer's review that asked for
 * changes and something has answered it with no new commit: a trusted account has replied to it, or the pull request description changed since the reviewer's last look (`body`, the changed lines;
 * absent when it did not change). `replies` may then be empty. It is present too when a person asked by hand for a `needs a decision` head to be read again, and then nothing may have answered. The reviewer reads the answer and still reviews the whole diff, and its approval names the standing review.
 * `step` is present when the pull request's body has a `Partial:` line and a step can be worked out: the pull request is that step of the ticket's plan, or a `part` of it, and `section` is that step's text of the plan, or null when
 * the pool could not find it. The reviewer holds the pull request to that step, and the ticket's Done-when is for the last step, or for a `part` for the pull request that closes the ticket.
 * `decisions` is present when the ticket states explicit decisions, as the ticket words them, and absent when the pool holds no ticket or it states none: they override a general direction the reviewer holds.
 * `planDecisions` is the decisions the ticket's plan records, as the plan words them, absent when it records none: they bind the reviewer like `decisions`, and the ticket's win where the two differ. The reviewer does not request changes on a point a decision settled; where it disagrees it writes a note and not a finding.
 * `escalation` is the escalation list, present whenever `planDecisions` is: a decision that falls on one of its items does not bind.
 * `closedWork` is the work the ticket's earlier pull requests held when they were closed without merging, one line per commit and file, absent when there is none. The pull request body must account for each line in a `## Work from closed pull requests` section, carried over (where) or dropped (why): the reviewer checks each claim against the diff, and an item left out, or a `carried over` the diff does not show, is a finding.
 * `closing` is the word the pull request names its ticket with, and the run's other pull requests that decide it; absent when no run holds the pull request, the run holds no other and the body names no step and no `Partial:` line that leaves the ticket to do, or a sibling's state could not be read.
 * `rereview.planDecisions` is the lines of the plan's decisions that changed since the reviewer's last look at the head, absent when they did not change.
 * `rereview.decisions` is the lines of those decisions that changed since the reviewer's last look at the head, absent when they did not change; `rereview.unsupported` is each reply or new
 * description line that claims a person decided something and does not link the ticket's decisions, absent when none does.
 * `rereview.askedDecision` is true when the review being answered is the reviewer's own `needs a decision` comment and not a block: the verdict door refuses no second verdict over it.
 * `authorModels` is the models that wrote the change, the run's own first and then those of its recorded rounds (HEY-397), absent when no run holds the pull request: a reviewer picks a different one where it has one.
 * `approvalOnlyRed` is true when the head's checks have not settled green and the only ones not green wait for this review, directly (the refusal that its approval does not cover it) or through the board's review hold: the reviewer is started for it, and told that its verdict is what clears them. Absent otherwise.
 */
export type ReviewBrief = Readonly<{ doneWhen: string | null; decisions?: string; planDecisions?: string; escalation?: string; closedWork?: string; step?: ReviewStep; closing?: ReviewClosing; approvalOnlyRed?: true; authorModels?: readonly string[]; rereview?: Readonly<{ replies: readonly ReviewerReply[]; body?: readonly ReviewBodyLine[]; decisions?: readonly ReviewBodyLine[]; planDecisions?: readonly ReviewBodyLine[]; unsupported?: readonly string[]; askedDecision?: true }> }>;

/**
 * The plan step a pull request is judged against: step `step` of `of`, and the plan's text for it, or null when the pool found none. `part` is set when the pull request is one part of that step and its `Partial:` line names another,
 * and `merged` is the steps already delivered with their pull requests, absent when there are none. A reviewer that ignores `part` and `merged` still reads the right step.
 */
export type ReviewStep = Readonly<{ step: number; of: number; section: string | null; part?: true; merged?: readonly Readonly<{ step: number; prs: readonly string[] }>[] }>;

/**
 * The word a pull request names its ticket `key` with: `refs` while it is not the last to merge or its `Partial:` line says the ticket is not done, else `closes`. The reviewer accepts `Refs` on every pull request but the last to merge, and asks for `Closes` only on that one.
 * `open` is the run's other pull requests still open, and `merged` the ones merged, by url.
 */
export type ReviewClosing = Readonly<{ key: string; word: "refs" | "closes"; open: readonly string[]; merged: readonly string[] }>;

/**
 * The port: start a reviewer for a ready pull request at its head, or refuse naming why; say whether one is live for that head; close it once its
 * verdict is posted; retire a pull request's reviewer once it has merged or closed; and list the pull requests whose reviewer workspaces the session holds.
 * The calls that spawn a program answer a promise, so the board's loop goes on while a reviewer starts; `verdictFileOf` reads files and spawns nothing. A start, a close or a retire in flight holds its seat: a second call for that seat is refused until the first settles (a close answers `busy`).
 */
export type ReviewerPort = Readonly<{
  /**
   * Starts a reviewer, once the head is claimed for this instance. `tookOver` says which expired claim was taken over, when one was. With `brief.rereview`, the head's standing review
   * is not the end of its claim: the reviewer is started again for the same head. `unclaimed` is why the head's claim could not be written: on a refusal, the claim is the reason
   * nothing started and the next sweep tries again; on a start, the reviewer began WITHOUT a claim because no other instance is seen, and the board says so. `how` names the model `ref` is started on, with `brief` as ever.
   * @param ref the pull request and head to start a reviewer for
   * @param brief what the pool knows of the ticket behind the pull request, when given
   * @param how the model `ref` is started on, when given
   */
  start(ref: ReviewerRef, brief?: ReviewBrief, how?: StartHow): Promise<Readonly<{ label: string; tookOver?: string; unclaimed?: string }> | Readonly<{ refusal: string; unclaimed?: string }>>;
  live(ref: ReviewerRef): Promise<boolean>;
  close(ref: ReviewerRef): Promise<CloseAnswer>;
  retire(pr: string, how?: RetireHow): Promise<RetireAnswer>;
  listedPulls(): Promise<readonly string[]>;
  /**
   * Whether the reviewer for `ref` is still working, has ended its turn, or is not there.
   * @param ref the pull request and head whose reviewer is asked about
   */
  settled(ref: ReviewerRef): Promise<ReviewerSettled>;
  /**
   * The verdict file the reviewer wrote for `ref` in its checkout, or null when it wrote none. It also finds the `refused-<file>` the verdict door keeps beside the reviewer's own, for a re-review the door refused for an equal patch.
   * @param ref the pull request and head whose verdict file is read
   */
  verdictFileOf(ref: ReviewerRef): string | null;
  /**
   * OPTIONAL. Why the reviewer for `ref` could give no verdict, as it wrote it in its checkout, or null when it wrote nothing for that head. Synchronous, as `verdictFileOf` is. The board asks once the
   * reviewer has ended with no verdict file, and then starts no other for the head by itself. A reviewer without the method is prompted and replaced as before.
   * @param ref the pull request and head whose block is read
   */
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- a published contract: a reviewer plugin may leave the method out, and one that has it answers null for nothing written (plugins/atomic-reviewer/port.ts)
  blockedOf?(ref: ReviewerRef): BlockedRead | null;
  /**
   * Posts a verdict file through the verdict door for `ref`, minting the reviewer's token first.
   * @param ref the pull request and head the verdict is posted on
   * @param file the verdict file to post
   */
  repostVerdict(ref: ReviewerRef, file: string): Promise<RepostAnswer>;
  /**
   * Sends the reviewer its verdict prompt again, for a reviewer that ended without writing a verdict file.
   * @param ref the pull request and head whose reviewer is prompted
   * @param brief what the pool knows of the ticket behind the pull request, when given
   */
  reprompt(ref: ReviewerRef, brief?: ReviewBrief): Promise<PromptAnswer>;
  /**
   * OPTIONAL. Looks at the reviewer for `ref` when herdr shows it blocked, and answers a dialog the reviewer may answer by itself (Codex's trust dialog for a repository the host file names): `answered`
   * is the line it answered. Any other dialog is `stuck`, with its first line, and nothing is pressed. Null when the look was made and nothing is showing (the reviewer is not blocked, or its pane shows no dialog). `unread` is a look that could not be made (herdr did not list the session, or the pane could not be read), with why: it says nothing of whether a dialog shows, so the caller keeps what the last look found. A reviewer without the method never reports a dialog.
   * @param ref the pull request and head of the reviewer that is looked at
   */
  unblock?(ref: ReviewerRef): Promise<ReviewerDialog | null>;
  /**
   * OPTIONAL. What the reviewer for `ref` shows of its progress, whatever its status says, or null when there is none to judge (no reviewer for the head, or one blocked on a dialog, which is `unblock`'s).
   * @param ref the pull request and head of the reviewer that is looked at
   */
  progress?(ref: ReviewerRef): Promise<ReviewerProgress | null>;
  /**
   * OPTIONAL. Interrupts the turn of the reviewer for `ref`, when it has one, and tells it to continue the review in the same checkout.
   * @param ref the pull request and head of the reviewer that is interrupted
   */
  nudge?(ref: ReviewerRef): Promise<PromptAnswer>;
  /**
   * OPTIONAL. The label a reviewer of `pr` is started under, or null when it has no seat for the pull request (a repository it does not review). It starts no program and the reviewer need not exist, so the board can name the seat
   * of one it has retired.
   * @param pr the pull request whose seat is named
   */
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- a published contract: a reviewer plugin may leave the method out, and one that has it answers null for no seat (plugins/atomic-reviewer/port.ts)
  seatLabelOf?(pr: string): string | null;
}>;

/** Whose fault it is that a review cannot be done: the `acceptance`, which would fail in any clean checkout, or the `environment`, the checkout, sandbox or host that stops it. */
export type ReviewFault = "acceptance" | "environment";

/** Why a reviewer could give no verdict: whose `fault` it is, the `command` that could not run, the `reason`, and when it was written (`at`, epoch ms), in the reviewer's own words, which the board cleans. */
export type ReviewBlock = Readonly<{ fault: ReviewFault; command: string; reason: string; at: number }>;

/** What `blockedOf` read: the block, or why what the reviewer wrote is `unusable`, which the board logs and otherwise treats as nothing written. */
export type BlockedRead = ReviewBlock | Readonly<{ unusable: string }>;

/**
 * What a look at a reviewer's progress read: `output` is a digest that changes only when the reviewer says something new, `error` the provider error line it shows, or null, and `idle` marks one between turns.
 * `unread` is a look that could not be made, with why. `limited` marks an error that is the engine's spent usage limit, where the reviewer can start the review again on another engine (HEY-397): it is replaced
 * at once, with no continue.
 */
export type ReviewerProgress = Readonly<{ output: string; error: string | null; idle?: true; limited?: true }> | Readonly<{ unread: string }>;

/**
 * How a reviewer is started.
 * `fallback` starts it on the reviewer's configured fallback model, when it has one.
 * `claimWaits` is called once, before the port first waits to read back the claim it wrote; the start's answer still comes only when the start is over.
 */
export type StartHow = Readonly<{ fallback?: true; claimWaits?: () => void }>;

/** How a reviewer is retired: `stalled` retires one that reads as working, which is otherwise refused. */
export type RetireHow = Readonly<{ stalled?: true }>;

/**
 * What a reviewer's pane showed when it was blocked on a dialog: the line the port `answered` (a dialog it may answer, and did), the first line of the dialog it left `stuck`, which no
 * key was sent to, with its `text` when the port read it, or why the pane `unread` could not be looked at. `text` (OPTIONAL) is the dialog's own text, its question and its choices, at most 1000
 * characters, which the board logs before it starts one fresh reviewer for the head in place of the stuck one. `trust` (OPTIONAL) marks a trust dialog the port would not answer: the board starts no fresh reviewer for it, since trusting a folder is a person's call.
 */
export type ReviewerDialog = Readonly<{ answered: string }> | Readonly<{ stuck: string; text?: string; trust?: true }> | Readonly<{ unread: string }>;

/**
 * Where a reviewer stands: `working` while its turn runs, `ended` once it has really exited, `gone` when herdr lists none for its head. ENDED IS EXITED: its agent's pane is gone, or it has been idle at its
 * prompt for longer than the port's confirm time, so a pane that shows idle between the steps of a turn is still `working`. A pane where herdr detects no agent (`unknown`) is `working` however long it lasts, until its pane is gone.
 */
export type ReviewerSettled = "working" | "ended" | "gone";

/**
 * What `repostVerdict` answers: `posted`, or a refusal naming why the verdict is not on the pull request. `final` is set where a later attempt would
 * only be refused the same way (the door's exits for a malformed call, a second review at an equal patch, and a moved head); the pool stops there.
 */
export type RepostAnswer = Readonly<{ posted: true }> | Readonly<{ refusal: string; final: boolean }>;

/** What `reprompt` answers: `prompted`, or a refusal naming why the prompt was not sent. */
export type PromptAnswer = Readonly<{ prompted: true }> | Readonly<{ refusal: string }>;

/**
 * What `close` answers: `closed` (the workspace under the seat's label is closed), `gone` (herdr lists none: nothing to close), or `busy` (one is still
 * working: asked again), or a refusal naming why.
 */
export type CloseAnswer = Readonly<{ state: "closed" | "gone" | "busy" }> | Readonly<{ refusal: string }>;

/**
 * What `retire` answers: `retired`, with the report of the uncommitted changes its checkout is removed with (null when it had none, or none could be
 * seen), or a refusal naming the step that did not happen. A refusal leaves whatever is not yet removed in place for the next sweep.
 */
export type RetireAnswer = Readonly<{ retired: true; report: string | null }> | Readonly<{ refusal: string }>;

/**
 * A reviewer plugin: the port the pool holds, and the two calls before it. `load` prepares whatever the reviewer needs on this host and keeps a refusal rather
 * than throwing it (the atomic reviewer's reads the gate's modules); `refusal` says why the reviewer cannot start here, or is null when it can (the atomic reviewer cannot on a host with
 * no `primary`), and needs `load` first. A machine with no enabled reviewer plugin starts none: "none" is the absence of one.
 */
export type Reviewer = ReviewerPort & Readonly<{
  load(): Promise<void>;
  refusal(): string | null;
}>;
