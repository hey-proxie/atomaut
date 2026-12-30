// @ts-check
import { boardStopReason, itemAsked } from "../decisions/escalation.ts";
import { blockerClearedLine, liftedBlockLine } from "./blocker-cleared.ts";
import { hasOwnReason, isDeclarationUnread } from "./declaration-wait.ts";
import { notMergingLine } from "./not-merging.ts";
import { isAwaitingNextPass, repeatedAfterMerge, stalledAfterMerge } from "./plan-steps/after-merge.ts";
import { partLine, passLine, stepQueuedLine, stepRunningLine } from "./plan-steps/card-lines.ts";
import { pullAnswer } from "./pull-answer.ts";
import type { PullAnswer } from "./pull-answer.types.ts";
import { pullLabel } from "./pull-label.ts";
import { mergeWaitLine } from "./pull-readiness.ts";
import { isCompletedEarly, settledByPulls } from "./pull-settled.ts";
import { retargetNote, verdictNote, workingNote } from "./pull-status-and-notes/run-notes.ts";
import { rebaseNote } from "./pull-status-and-notes/stack-notes.ts";
import { runStatus } from "./pull-status-and-notes/status-and-holds.ts";
import { rereviewingLine } from "./rereviewing.ts";
import type { NeedsYouLine, ReasonFrame, ReasonResult } from "./run-reason.types.ts";
import { stackDepthLine, stepPausedLine } from "./step-stack.ts";
import { ticketChangeLine } from "./ticket-change.ts";
import { clockOf, shortVersion, versionLine } from "./update-banner.ts";
import type { UpdateView } from "./update-banner.types.ts";
import type { ViewEntry } from "./view-types-and-filters.ts";
import { openPulls, pullsOf } from "./view-types-and-filters.ts";

/** The words a card's reason line says for an answered run, in place of its question. */
const ANSWER_LINE: Readonly<Record<Exclude<PullAnswer, "cleared">, string>> = { approved: "Approved", answered: "Answered: awaiting review" };

/**
 * The line for an answered run: the fixed words of {@link ANSWER_LINE}, or, for a lifted review, the pull requests it was lifted on. PURE.
 * @param entry the run's card entry
 * @param answer how the run's pull requests answered it: approved, answered, or cleared
 */
const answerLine = (entry: ViewEntry, answer: PullAnswer): string | null => (answer === "cleared" ? liftedBlockLine(entry) : ANSWER_LINE[answer]);

/**
 * What a card says of a run's agent sitting on a dialog: the safety prompt the board declined for it (naming the subagent that raised it), or the dialog a person must answer, with its first line when one could be read. PURE.
 * @param entry the run's card entry
 */
export function promptNote(entry: ViewEntry): string | null {
  if (entry.waiting === true) return namingItsStop(entry, entry.prompt === undefined ? "Waiting on a person" : `Waiting on a person: ${entry.prompt}`);
  if (entry.phase !== "running" || entry.declined === undefined) return null;
  const { agent, command } = entry.declined;
  return `A safety prompt${agent === undefined ? "" : ` from the ${agent} subagent`} was declined automatically: ${command === "" ? "its command was too long to show" : command}`;
}

/**
 * `line`, a stop the board raised on the run `entry`, saying which item of the escalation list it is, or that it is on none. When the line is what the run itself asked, the item it named is the one. A talk
 * session's stays as written: it only says a person is waited for in its terminal. PURE.
 * @param entry the run's card entry
 * @param line the stop's words, as the run's card would say them
 */
export function namingItsStop(entry: ViewEntry, line: string): string {
  if (entry.talk === true) return line;
  return boardStopReason(line, itemAsked(entry.outcome, (asked) => asked === line));
}

/**
 * The day of a reset that is not today, as the card names it, `15 Oct `, or nothing for one later today: the viewer's clock, as {@link clockOf} is. PURE.
 * @param ms the reset's time, in milliseconds
 * @param now the time the card is drawn at, in milliseconds
 */
export const dayOf = (ms: number, now: number): string =>
  (new Date(ms).toDateString() === new Date(now).toDateString() ? "" : `${new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short" })} `);

/** What the card says when the pane had lost the run's environment: the board started the run again with it, or could not. */
const ENVIRONMENT_LINES = {
  restored: "its environment was restored",
  missing: "environment missing: the gh wrapper will refuse its pull request until it is restarted",
} as const;

/** How many characters of a worker's words, or of a declaration, one card line quotes. */
const QUOTED_CHARS = 80;

/**
 * `text` cut to `QUOTED_CHARS` characters with an ellipsis, so a worker's long list does not fill a card's line.
 * @param text the words to cut
 */
const cutAt = (text: string): string => (text.length > QUOTED_CHARS ? `${text.slice(0, QUOTED_CHARS).trimEnd()} …` : text);

/**
 * The merged pull requests of a run, as the board names them. PURE.
 * @param entry the run's card entry
 */
const mergedLabels = (entry: ViewEntry): string[] => pullsOf(entry).filter(({ url }) => entry.pullStates?.[url] === "merged").map(({ url }) => pullLabel(url));

/**
 * The reason line a run's card shows, and the question it keeps one click away. A needs-human run whose pull requests answered it says "Answered: awaiting
 * review" or "Approved" from them, or "the blocker cleared: the requested changes on … were lifted", and keeps what it asked as `question`; one whose pull requests merged says "the blocker cleared: … merged". A run whose block the reviewer is looking at again says that, and keeps what was asked as `question`. A text the card already shows as the rebase, retarget or verdict note is not said a
 * second time, as the line or as the question. `now`, when given, lets a run waiting on background work say for how long. PURE.
 * @param entry the run's card entry
 * @param now the time the card is drawn at, in milliseconds, when given
 */
export function reasonOf(entry: ViewEntry, now?: number): ReasonResult {
  const shown = new Set([rebaseNote(entry), retargetNote(entry), verdictNote(entry), checkNote(entry), queueNote(entry)]);
  const once = (text: string | null): string | null => (text === null || shown.has(text) ? null : text);
  const waiting = declarationLine(entry) ?? waitingLine(entry);
  if (waiting !== null) return { line: waiting, question: null };
  const asked = namedWhenStop(entry, once(askedReason(entry, now)));
  return reasonOfAsked({ entry, asked, once });
}

function reasonOfAsked({ entry, asked, once }: ReasonFrame): ReasonResult {
  const rereviewing = rereviewingLine(entry);
  if (rereviewing !== null) return { line: rereviewing, question: asked };
  const first = needsYouFirstLine(entry, asked);
  if (first !== null) return first;
  const answer = pullAnswer(entry);
  if (answer !== null) return { line: answerLine(entry, answer), question: asked };
  return reasonOfRest({ entry, asked, once });
}

function reasonOfRest({ entry, asked, once }: ReasonFrame): ReasonResult {
  const asking = entry.handedBack !== undefined && entry.outcome?.kind === "needs-human" ? namedWhenStop(entry, once(entry.outcome.reason ?? null)) : null;
  const completed = completedLine(entry);
  if (completed !== null) return { line: ticketChangeLine(entry) ?? completed, question: asking ?? asked };
  const cleared = blockerClearedLine(entry);
  if (cleared !== null) return { line: ticketChangeLine(entry) ?? namedWhenStuckOnItsPlan(entry, [cleared, stepNote(entry)].filter((part) => part !== null).join("; ")), question: asking ?? asked };
  return { line: lastReasonLine(entry, asked), question: asking };
}

/**
 * What a Needs-you card says first, and the worker's question, if it asked one, one click away, or `null` for any other run: a reviewer herdr would not start twice is what the card says first (A11-241);
 * a pull request approved and green that nothing merges, for an hour, or that installs a merge flow, is what the card says first (A11-291).
 * @param entry the run's card entry
 * @param asked the worker's question, named as a stop when the run says it
 */
function needsYouFirstLine(entry: ViewEntry, asked: string | null): NeedsYouLine | null {
  if (entry.reviewerRefused !== undefined && runStatus(entry) === "needs-you") return { line: namingItsStop(entry, entry.reviewerRefused), question: asked };
  if (entry.mergeNote !== undefined && runStatus(entry) === "needs-you") return { line: entry.mergeNote, question: asked };
  return null;
}

/**
 * The card's last words for a run no earlier note claimed. That a ticket's text changed under the run comes first: it is what the run is doing about it (A11-167). Then what the run asked,
 * the board's stop of a cancelled rerun's runs (A11-403), a pull request approved and green that nothing merges (A11-291), what a Needs-you card waits on because of its plan (A11-179)
 * and what a run awaiting review waits on (A11-179, HEY-105). PURE.
 * @param entry the run's card entry
 * @param asked the worker's question, named as a stop when the run says it
 */
function lastReasonLine(entry: ViewEntry, asked: string | null): string | null {
  return ticketChangeLine(entry) ?? asked ?? cancelledStopNote(entry) ?? notMergingLine(entry) ?? namedWhenStuckOnItsPlan(entry, stepNote(entry)) ?? mergeWait(entry);
}

/**
 * `text` named as {@link namingItsStop} names a stop when the Needs-you card of the run `entry` says it: the run's hand-back, or what it asked as `needs-human`. What else a card says, and what an answered run once asked, is left as it is. PURE.
 * @param entry the run's card entry
 * @param text the card's line, or null when it has none
 */
function namedWhenStop(entry: ViewEntry, text: string | null): string | null {
  if (text === null || runStatus(entry) !== "needs-you") return text;
  const isStop = text === entry.handedBack || (entry.outcome?.kind === "needs-human" && text === entry.outcome.reason);
  return isStop ? namingItsStop(entry, text) : text;
}

/**
 * `line` named as {@link namingItsStop} names a stop when the run `entry` is a Needs-you card because of its plan: the tracker completed it early, or its merged partial pull requests have queued no next step, a read of their declaration that failed included. PURE.
 * @param entry the run's card entry
 * @param line the card's line, or null when it has none
 */
function namedWhenStuckOnItsPlan(entry: ViewEntry, line: string | null): string | null {
  const stuck = runStatus(entry) === "needs-you" && (isCompletedEarly(entry) || (entry.partial !== undefined && settledByPulls(entry) === "completed"));
  return line !== null && stuck ? namingItsStop(entry, line) : line;
}

/**
 * What a finished run the planner marked as waiting on another ticket reads: `Waiting on A11-341: <why>`, and that a round starts when that ticket's pull request merges. Null for any other run. PURE.
 * @param entry the run's card entry
 */
export function waitingLine(entry: ViewEntry): string | null {
  const wait = entry.waitingOnTicket;
  return wait === undefined || entry.phase !== "finished" || isAwaitingNextPass(entry) ? null : `Waiting on ${wait.key}: ${wait.reason.trim()}; the board starts a round when its pull request merges`;
}

/**
 * What a run that is Awaiting review waits on: its review, its red checks, its running checks, from the heads the watch read, and `not read yet` for a pull request it has not read. Said whatever kind the outcome is
 * (`reviewed` or `ready-pr`), since the status means the same for both. A draft is left out: its Approve, not a review, is what it waits for. Null for any other run, and for one that waits on nothing. PURE.
 * @param entry the run's card entry
 */
function mergeWait(entry: ViewEntry): string | null {
  const isWaitsOnReview = entry.phase === "finished" && entry.outcome?.kind !== "draft-pr" && runStatus(entry) === "awaiting-review";
  return isWaitsOnReview ? mergeWaitLine(entry) : null;
}

/**
 * What completed a Completed run, or null: `completed: a11ign/agent-org #1815, a11ign/plugin #9 merged` (`the blocker cleared: a11ign/agent-org #1815 merged` for a run that ended `needs-human`), with `; 2 after-merge checks listed` once the board listed the
 * ticket's After-merge lines. A merged pull request that overruled the outcome's `partial` says so, naming both. A run Completed without a merged pull request of its own (a `done`, or the tracker's word) says nothing here. PURE.
 * @param entry the run's card entry
 */
export function completedLine(entry: ViewEntry): string | null {
  if (entry.phase !== "finished" || runStatus(entry) !== "completed") return null;
  const merged = pullsOf(entry).filter(({ url }) => entry.pullStates?.[url] === "merged");
  if (merged.length === 0) return null;
  const listed = entry.afterMerge?.length ?? 0;
  const disagreement = overruledNote(entry);
  const head = blockerClearedLine(entry) ?? `completed: ${merged.map(({ url }) => pullLabel(url)).join(", ")} merged`;
  return `${head}${disagreement === null ? "" : `; ${disagreement}`}${listed > 0 ? `; ${listed} after-merge check${listed === 1 ? "" : "s"} listed` : ""}`;
}

/**
 * That a merged pull request's declaration disagreed with the run's outcome, naming both, or null when it did not: `its outcome said Partial: "…", but a11ign/announcement-emulator #2 said Closes A11-155,
 * so the board followed the pull request`. The outcome's words are quoted as written, cut at a sensible length. PURE.
 * @param entry the run's card entry
 */
function overruledNote(entry: ViewEntry): string | null {
  const overruled = entry.partialOverruled;
  if (overruled === undefined) return null;
  const said = overruled.outcome === null ? "nothing remains" : `Partial: "${cutAt(overruled.outcome)}"`;
  return `its outcome said ${said}, but ${overruled.urls.map(pullLabel).join(", ")} said ${cutAt(overruled.pull)}, so the board followed the pull request`;
}

/** What the card says of a run `entry` that stays on a step, in its `state`: a pass of a repeating step, or a further part of one; null for any other run. PURE. */
const continuedLine = (entry: ViewEntry, state: "queued" | "running"): string | null => passLine(entry, state) ?? partLine(entry, state);

/**
 * What the card says of a plan's steps, or null: that a step merged and the next is queued, or running once it started; and, on a finished run whose partial pull
 * requests merged with no next step to queue, why nothing was queued, or that they were a pass of a repeating step. The tracker's own word on the ticket comes first, as it does for the run's status.
 * Its outcome's words are not acted on until the merged bodies are read against them. PURE.
 * @param entry the run's card entry
 */
function stepNote(entry: ViewEntry): string | null {
  const merged = entry.steps ?? [];
  if (entry.phase === "queued") return stepPausedLine(entry) ?? continuedLine(entry, "queued") ?? stepQueuedLine(merged);
  if (entry.phase !== "finished") return continuedLine(entry, "running") ?? stepRunningLine(merged);
  if (isCompletedEarly(entry)) return completedEarlyLine(entry);
  const isSettled = ["completed", "canceled", "duplicate"].includes(entry.trackerState ?? "");
  if (isSettled || entry.partial === undefined || settledByPulls(entry) !== "completed") return stepPausedLine(entry) ?? stackDepthLine(entry);
  if (entry.declared === undefined) return readingLine(entry);
  return mergedNote(entry);
}

/**
 * What the card says of a merged run whose bodies are not read yet, or null: that they are being read, or, once that failed or is overdue, why. A run that needs a person for its own reason says that instead. Its outcome's words are not acted on until the bodies are read against them. PURE.
 * @param entry the run's card entry
 */
function declarationLine(entry: ViewEntry): string | null {
  if (!isDeclarationUnread(entry) || hasOwnReason(entry)) return null;
  const unread = entry.declarationUnread;
  return unread === undefined ? readingLine(entry) : namingItsStop(entry, `could not read ${declaredWords(entry)}: ${unread.why}`);
}

/** What the board reads of the merged pull requests of the run `entry`, as the card names it. PURE. */
const declaredWords = (entry: ViewEntry): string => `what ${mergedLabels(entry).join(", ")} declared (Closes or Partial:)`;

/** The card's words for the merged run `entry`, whose bodies are being read. PURE. */
const readingLine = (entry: ViewEntry): string => `reading ${declaredWords(entry)} before acting on its merge`;

/**
 * What the card says of the merged partial pull requests of `entry` whose bodies were read, or null: why they queued nothing or that they were a pass of a repeating step, and that they overruled the outcome's words. PURE.
 * @param entry the run's card entry
 */
function mergedNote(entry: ViewEntry): string | null {
  const said = [stalledAfterMerge(entry) ?? repeatedAfterMerge(entry), overruledNote(entry)].filter((part) => part !== null);
  return said.length === 0 ? null : said.join(". ");
}

/**
 * What the card says of a run whose ticket the tracker completed while its work was partial and the board did not put back: what the tracker did, what the run still has to do, and why
 * the board could not undo it. Said of a partial pull request that merged, and of a later step whose own pull requests are still open. PURE.
 * @param entry the run's card entry
 */
function completedEarlyLine(entry: ViewEntry): string {
  const open = openPulls(entry).map(({ url }) => pullLabel(url));
  const last = (entry.steps ?? []).at(-1);
  const cause = entry.partial === undefined ? `${last === undefined ? "its" : `step ${last.step + 1}'s`} pull request${open.length === 1 ? " is" : "s are"} not merged (${open.join(", ")})`
    : `its last merged pull request declared Partial: ${entry.partial}`;
  return `Done in the tracker, but ${cause}; the board could not put it back (${entry.reopenFailure ?? "it has not been asked yet"})`;
}

/**
 * What the worker says of a run: its handed-back reason, the board's resume of it, the background work it is waiting on, the question it asked, why it stopped, or where its work belongs. PURE.
 * @param entry the run's card entry
 * @param now the time the card is drawn at, in milliseconds, when given
 */
function askedReason(entry: ViewEntry, now?: number): string | null {
  const note = workingNote(entry, now);
  const resumed = resumeLine(entry);
  if (entry.handedBack) return entry.handedBack;
  const login = loginLine(entry);
  if (login !== null) return login;
  const allowance = allowanceLine(entry, now);
  if (allowance !== null) return allowance;
  if (note !== null && !note.stalled) return resumed === null ? note.text : `${resumed}; ${note.text}`;
  if (resumed !== null) return resumed;
  return outcomeAsked(entry.outcome);
}

function outcomeAsked(outcome: ViewEntry["outcome"]): string | null {
  if (outcome === undefined) return null;
  if (outcome.kind === "wrong-repo") return `Belongs in: ${outcome.where}`;
  if (outcome.kind === "no-outcome") return "Stopped without writing an outcome";
  return ["needs-human", "crashed", "checked", "done"].includes(outcome.kind) ? outcome.reason ?? null : null;
}

/**
 * What the card of the run `entry` says while its pane is at Claude Code's login screen, or null: `Waiting: Claude login`. The host's sentence, with the host and the command, is the banner's and the needs-you item's. PURE.
 * @param entry the run's card entry
 */
export const loginLine = (entry: ViewEntry): string | null => (entry.phase === "running" && entry.loginHeld !== undefined ? "Waiting: Claude login" : null);

/**
 * What a running run's card says while its worker is out of Claude allowance, or null: `Waiting: allowance until 14:00`, with the day when the reset is not today, and, once the reset has
 * passed (`now`), that the allowance was due back then. PURE.
 * @param entry the run's card entry
 * @param now the time the card is drawn at, in milliseconds, when given
 */
export function allowanceLine(entry: ViewEntry, now?: number): string | null {
  const held = entry.allowance;
  if (held === undefined || entry.phase !== "running") return null;
  const at = `${dayOf(held.until, now ?? held.since)}${clockOf(held.until)}`;
  return now !== undefined && now >= held.until ? `Waiting: allowance, due back at ${at}` : `Waiting: allowance until ${at}`;
}

/**
 * What a running run's card says of the board's resume prompt, or null when it sent none: "Resumed after a restart at 15:27", "Idle since 15:22, resumed at 15:32", or, when herdr would not take the prompt,
 * "could not be prompted: <herdr's reason>". The times are the viewer's clock, as the card's other times are. PURE.
 * @param entry the run's card entry
 */
export function resumeLine(entry: ViewEntry): string | null {
  const { resume } = entry;
  if (resume === undefined || entry.phase !== "running") return null;
  if (resume.refused !== undefined) return `could not be prompted: ${resume.refused}${resume.environment === "missing" ? `; ${ENVIRONMENT_LINES.missing}` : ""}`;
  const what = resume.after === "restart" ? `Resumed after a restart at ${clockOf(resume.at)}` : `Idle since ${clockOf(resume.idleSince ?? resume.at)}, resumed at ${clockOf(resume.at)}`;
  return resume.environment === undefined ? what : `${what}; ${ENVIRONMENT_LINES[resume.environment]}`;
}

/**
 * The line the board shows for a finished run whose open pull request it has stopped rerunning the cancelled runs of, one per pull request, or null when none: "a11ign/agent-org #2017 is blocked behind a cancelled run of gate at 2f3f57e1: cancelled 3 times, the
 * board has stopped rerunning it; a new push or a rerun clears it". A pull request that is no longer open says nothing, and the run's status does not change for it. PURE.
 * @param entry the run's card entry
 */
export function cancelledStopNote(entry: ViewEntry): string | null {
  const open = new Set(openPulls(entry).map(({ url }) => url));
  const notes = entry.phase === "finished" ? Object.entries(entry.cancelledRerunStopped ?? {}).flatMap(([url, { note }]) => (open.has(url) ? [note] : [])) : [];
  return notes.length > 0 ? notes.join("; ") : null;
}

/**
 * The line the board shows for a finished run whose pull request the merge queue removed and no round answers, one per pull request, or null when none: the removal named with its reason ("removed from the merge queue: merge_conflict"
 * for a reason the board does not answer), or the pull request removed three times for failed checks with no push between ("removed from the merge queue 3 times: middleware"), which the arm bot is held off. The run's status does not change for it. PURE.
 * @param entry the run's card entry
 */
export function queueNote(entry: ViewEntry): string | null {
  const notes = entry.phase === "finished" && openPulls(entry).length > 0 ? Object.values(entry.queueHeads ?? {}).flatMap(({ note }) => (note === undefined ? [] : [note])) : [];
  return notes.length > 0 ? notes.join("; ") : null;
}

/**
 * The line the board shows for a finished run whose red checks it reran or could not hand to a worker, one per pull request, or null when none: that a
 * check that failed for an infrastructure reason was rerun, such as "Reran test on 1a2b3c4: a runner was lost", or that it failed again after its rerun and a person
 * decides. The run's status does not change for it. PURE.
 * @param entry the run's card entry
 */
export function checkNote(entry: ViewEntry): string | null {
  const notes = entry.phase === "finished" && openPulls(entry).length > 0 ? Object.values(entry.checkHeads ?? {}).flatMap(({ note }) => (note === undefined ? [] : [note])) : [];
  return notes.length > 0 ? notes.join("; ") : null;
}


/**
 * Whether a run that holds its copy of atomaut (it is live, or a parked workspace is open) was started on a version that is not the instance's. PURE.
 * @param entry the run's card entry
 * @param instanceVersion the version the instance runs on, or null
 */
const isOffInstanceVersion = (entry: ViewEntry, instanceVersion: string | null): boolean => {
  const isHoldsVersion = entry.phase === "starting" || entry.phase === "running" || entry.workspace !== undefined;
  return isHoldsVersion && instanceVersion !== null && entry.toolVersion !== instanceVersion;
};

/**
 * What a run's card says of the update, one line each, in order. While a breaking update drains, a live run says it is "finishing before the update" and a queued one "waits for the update".
 * A run the board stopped for an update says when, and which release it resumes on, until its round starts. A live or parked run whose version is not the instance's says which it is on. A run on
 * the instance's version, and every run while no update drains, say nothing. PURE.
 * @param entry the run's card entry
 * @param view the update the board is draining, when there is one
 */
export function updateLines(entry: ViewEntry, view: UpdateView | undefined): string[] {
  if (view === undefined) return [];
  const lines: string[] = [];
  const stopped = entry.stoppedForUpdate;
  if (stopped !== undefined && entry.phase === "queued") lines.push(`stopped for the update at ${clockOf(stopped.at)} and re-queued; resumes on ${shortVersion(stopped.target)}`);
  else if (view.note !== null) {
    if (entry.phase === "starting" || entry.phase === "running") lines.push("finishing before the update");
    else if (entry.phase === "queued") lines.push("waits for the update");
  }
  if (isOffInstanceVersion(entry, view.instanceVersion) && entry.toolVersion !== undefined && view.instanceVersion !== null) lines.push(versionLine(entry.toolVersion, view.instanceVersion));
  return lines;
}
