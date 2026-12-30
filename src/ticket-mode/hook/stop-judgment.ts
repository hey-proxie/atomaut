/**
 * The judgment of one stop: what the outcome file found says, and the checks that answer it (the working outcome's wake, a new-ticket run's contract, a decision round).
 */
import { dirname, join } from "node:path";

import { lastAssistantText, liveBackgroundWork, liveCount } from "../background-work/background-work.ts";
import { decisionsStop } from "../decisions/decisions-stop.ts";
import type { WriterMode } from "../queue/queue-entries-and-outcomes.ts";
import { attachmentProblem } from "../run-filing/tickets.ts";
import { parseWriterOutcome } from "../run-filing/writer.ts";
import { checkOutcome, isStale } from "../ticket-source/outcome.ts";
import { STALE_OUTCOME_FILE, WORKING_STOP_FILE, WRITER_FILE } from "../worker-files/worker-files.ts";
import { cycleStop, standoffStop } from "./decision-stops.ts";
import { offListStop } from "./escalation-stops.ts";
import { paperworkStop } from "./paperwork-stop.ts";
import { claimsRetry, findingsRetry } from "./plan-retry-stops.ts";
import { ALLOW } from "./refusal.ts";
import type { HookResult } from "./refusal.types.ts";
import type { AllowedStop, LiveWork, ModeMark, PathReader, RoundStopCall, WorkingCall } from "./stop-judgment.types.ts";
import type { Judgment, OutcomeRead, StopAsk, StopIo, StopSubject } from "./stop-types.types.ts";

/** The writer modes a `mode` mark may name, and so the modes a new-ticket run may be in. */
const MARKED_MODES: ReadonlySet<unknown> = new Set(["grill", "verify", "migrate", "here"]);

/** What a `working` outcome is refused with when the session has no live background work to wake it (A11-85). */
export const NOTHING_WAKES = "nothing is running that will wake you; wait in the foreground or arm a Monitor on the process (its PID or its log)";

/**
 * The judgment `ask` stands for: the first stop judgment that answers the outcome file it found, else the outcome's own verdict; and what to write
 * before stopping when it found no outcome file. A plan that misses a blocker pull request or claims a folder other tickets write into is judged here too.
 */
export function stopJudgment(ask: StopAsk): Judgment {
  const { ticketDir: ticketDirectory, outcome, found, io, lastMessage, transcriptPath, read } = ask;
  if (found === null) return { ask: `write ${outcome} before you stop, with one of the outcomes your brief lists, such as { "kind": "needs-human", "reason": "..." }.`, stuck: `without ${outcome}, so this one is allowed and the board records no outcome` };
  return offListStop(ticketDirectory, found, io) ?? cycleStop(ticketDirectory, found, io) ?? standoffStop(ticketDirectory, found, io) ?? decisionsRoundStop({ ticketDir: ticketDirectory, read: found, io, said: questionAsked(lastMessage, transcriptPath, read) }) ?? paperworkStop(found, io) ?? judgeOutcome({ outcome, stamp: join(ticketDirectory, WORKING_STOP_FILE), transcriptPath, writer: writerModeOf(ticketDirectory, io) }, found, io);
}

/**
 * The verdict `allowed` stands for, on a stop the outcome file allows: a plan retry is asked for and answers on its own when it refuses — a plan that
 * misses a blocker pull request is refused once, before the planner ends, and the refusal is no outcome problem, the count left as it is (A11-207),
 * and so is a plan that claims a folder other tickets write into (A11-212), asked after the findings, so that each refusal names one thing to fix —
 * else the count is reset and `allowed.verdict` answers, the retry's when it has one.
 */
export function allowedStopVerdict(allowed: AllowedStop): HookResult {
  const { ticketDir: ticketDirectory, counter, found, io, verdict } = allowed;
  const retry = found !== null && verdict.code === 0 ? findingsRetry(ticketDirectory, found, io) ?? claimsRetry(ticketDirectory, found, io) : null;
  if (retry?.code === 2) return retry;
  io.write(counter, "0");
  return retry ?? verdict;
}


/**
 * The judgment of the outcome file as it stands: refused when the contract refuses it, allowed unless it says `working`, and `working` judged on its own.
 * A near miss the board can read is refused too, and the problem names the field the contract wants, so the worker fixes the file in the same turn.
 * @param subject what is judged: the outcome file's path, the stamp a working outcome leaves, the session's transcript and the new-ticket run's mode
 * @param outcome the outcome file as it was read
 * @param outcome.text its text
 * @param outcome.mtime its modification time in ms
 * @param io the filesystem the judgment reads and writes
 */
function judgeOutcome(subject: StopSubject, { text, mtime }: OutcomeRead, io: StopIo): Judgment {
  if (subject.writer !== null) return judgeWriterOutcome(subject.outcome, text, subject.writer);
  const checked = checkOutcome(text);
  if ("problem" in checked) {
    const stuck = checked.ok
      ? `on the same outcome in ${subject.outcome}, which the board can read though it is not in the contract's shape, so this one is allowed and the board records what it reads`
      : `on the same invalid outcome in ${subject.outcome}, so this one is allowed and the board hands the run back for a person`;
    return { ask: `${checked.problem}. Write ${subject.outcome} again as the last thing you do, in the shape your brief shows.`, stuck };
  }
  return checked.outcome.kind === "working" ? judgeWorking({ subject, mtime, io, waits: checked.outcome.waits }) : { verdict: ALLOW };
}


/**
 * A `working` outcome: allowed once its stamp is written, while live background work will wake the worker (A11-80, A11-85), or while the outcome declares the events it waits on, which the board polls and prompts the
 * worker for (A11-245): such a worker has no shell of its own running, and ends its turn to be woken. Refused otherwise. A second stop on the same file is refused either way, once the work or the board has woken the worker.
 * @param call what is judged
 * @param call.subject the outcome file's path, the stamp a working outcome leaves, and the session's transcript
 * @param call.mtime the outcome file's modification time in ms
 * @param call.io the filesystem the judgment reads and writes
 * @param call.waits the events the outcome declares it waits on, when it declares any
 */
function judgeWorking(call: WorkingCall): Judgment {
  const { subject, mtime, io, waits } = call;
  const isDeclared = waits !== undefined;
  const working = String(mtime);
  if (io.exists(subject.stamp) && io.read(subject.stamp).trim() === working) return repeatedWorking(subject.outcome, isDeclared ? "the board woke you for the wait it declares" : "your background work woke you");
  const work = isDeclared ? null : liveWork(subject.transcriptPath, io.read);
  if (work !== null && work.unreadable === undefined && work.live === 0) return idleWorking(subject.outcome);
  io.write(subject.stamp, working);
  return { verdict: work === null || work.unreadable === undefined ? ALLOW : { code: 0, say: [`ticket:hook: could not read the transcript (${work.unreadable}), so working is ALLOWED.`] } };
}

function repeatedWorking(outcome: string, woken: string): Judgment {
    return { ask: `${outcome} still says working from before ${woken}: write it again with how the run stands now, or with { "kind": "working", "reason": "..." } again if more of it is still running.`, stuck: workingStuck(outcome) };
}

function idleWorking(outcome: string): Judgment {
  return { ask: `${NOTHING_WAKES}. ${outcome} says working, but none of your background work (a background shell, a Monitor or a background agent) is running: wait for the work in the foreground, declare what you wait on in waitingOn (a fleet job, a CI run, a pull request, a ticket, a fleet lease with \`{ "fleetLease": "<holder or label>" }\`, a free fleet with \`{ "fleet": "free" }\`, or free boxes with \`{ "fleetBoxes": 1 }\`), or write the outcome the run ended on.`, stuck: workingStuck(outcome) };
}

function workingStuck(outcome: string): string {
  return `on the same working outcome in ${outcome}, so this one is allowed and the board keeps the run in progress`;
}

/**
 * The background work the session's transcript shows as live: its count, or the reason it could not be read (the Stop payload named no transcript,
 * or the file is not there or not readable). A transcript that cannot be read is not a refusal: the caller allows the stop out loud.
 * @param transcriptPath the session's transcript, or undefined when the payload names none
 * @param read reads the text of a file at a path
 */
function liveWork(transcriptPath: string | undefined, read: PathReader): LiveWork {
  return transcriptPath === undefined ? { live: 0, unreadable: "the Stop payload names no transcript_path" } : readLiveWork(transcriptPath, read);
}

function readLiveWork(transcriptPath: string, read: PathReader): LiveWork {
  try {
    return { live: liveCount(liveBackgroundWork(read(transcriptPath))) };
  } catch (error) {
    return { live: 0, unreadable: `${transcriptPath}: ${String((error as Error)?.message ?? error).split("\n", 1)[0]}` };
  }
}

/**
 * The judgment of a new-ticket run's outcome file (A11-267): the writer's own contract, `parseWriterOutcome`, which is the one the board reads it with (`pool-board-runs.ts`). The kinds a ticket worker ends on are not the writer's:
 * a writer ends on `tickets`, `created`, `decided` or `needs-human`, so `created` is allowed here and refused for a worker, and a writer's `working` is refused, since nothing in its brief lets it wait.
 * @param outcome the outcome file's path
 * @param text the outcome file's text
 * @param mode the new-ticket run's mode
 */
function judgeWriterOutcome(outcome: string, text: string, mode: WriterMode): Judgment {
  const parsed = parseWriterOutcome(text, mode);
  const problem = typeof parsed === "string" ? parsed : (parsed.kind === "tickets" ? attachmentProblem(dirname(outcome), parsed.tickets) : null);
  if (problem === null) return { verdict: ALLOW };
  return { ask: `${outcome}: ${problem}. Write ${outcome} again as the last thing you do, in the shape your brief shows.`, stuck: `on the same invalid outcome in ${outcome}, so this one is allowed and the board fails the run` };
}


/**
 * The outcome a stop judges: the file as it was read, unless the board marked it stale when a parked run resumed. An outcome written at or before the
 * mark is the one the run parked on, so it is no outcome (A11-152). A mark that is not a number makes every outcome stale: the refusal is bounded by the
 * count, so a worker is never held longer than a missing outcome holds it.
 * @param ticketDirectory the run's ticket folder
 * @param found the outcome file as it was read, or null when there is none
 * @param io the filesystem the check reads
 */
export function currentOutcome(ticketDirectory: string, found: OutcomeRead | null, io: StopIo): OutcomeRead | null {
  const mark = join(ticketDirectory, STALE_OUTCOME_FILE);
  if (found === null || !io.exists(mark)) return found;
  return isStale(found.mtime, io.read(mark)) ? null : found;
}

/**
 * The mode of the new-ticket run whose mark is in the folder (a mark that names none, or cannot be read, is `quick`), or null when the folder holds no mark: it is a ticket run's.
 * @param ticketDirectory the run's ticket folder
 * @param io the filesystem the check reads
 */
export function writerModeOf(ticketDirectory: string, io: StopIo): WriterMode | null {
  const mark = join(ticketDirectory, WRITER_FILE);
  return io.exists(mark) ? markedMode(mark, io) : null;
}

function markedMode(mark: string, io: StopIo): WriterMode {
  try {
    const { mode } = JSON.parse(io.read(mark)) as ModeMark;
    return MARKED_MODES.has(mode) ? (mode as WriterMode) : "quick";
  } catch {
    return "quick";
  }
}

/**
 * Whether a new-ticket run is grill: its mark names the mode, and the person answers its questions in its terminal, so it may end a turn with no
 * outcome while it waits (A11-124). A mark that is not that mode's, or not read, is not grill.
 * @param ticketDirectory the run's ticket folder
 * @param io the filesystem the check reads
 */
export function isInteractiveWriter(ticketDirectory: string, io: StopIo): boolean {
  const mark = join(ticketDirectory, WRITER_FILE);
  return io.exists(mark) && isGrillMark(mark, io);
}

function isGrillMark(mark: string, io: StopIo): boolean {
  try {
    return (JSON.parse(io.read(mark)) as ModeMark).mode === "grill";
  } catch {
    return false;
  }
}

/**
 * The question a grill run asked before it ended its turn: the Stop payload's last message when it carries one, else the transcript's last assistant
 * text, else "". A transcript that cannot be read gives "", and the board shows its fixed line for a wait with no question (A11-129).
 * @param lastMessage the message the agent ended its turn with, if the payload carries it
 * @param transcriptPath the session's transcript, or undefined when the payload names none
 * @param read reads the text of a file at a path
 */
export function questionAsked(lastMessage: string | undefined, transcriptPath: string | undefined, read: PathReader): string {
  const said = lastMessage?.trim() ?? "";
  if (said !== "") return said;
  return transcriptPath === undefined ? "" : lastTextOf(transcriptPath, read);
}

function lastTextOf(transcriptPath: string, read: PathReader): string {
  try {
    return lastAssistantText(read(transcriptPath));
  } catch {
    return "";
  }
}


/**
 * A `reviewed` THAT ANSWERS A CHANGE OF THE TICKET'S DECISIONS (A11-305). A round whose brief opens with new lines of the Decisions (`decisions-round.json`) that pushed to no pull request must quote them in its final message and say why the pull requests already meet them;
 * otherwise it is refused, counted and bounded like every refusal. See `decisions-stop.ts`. Null for any other round and any other outcome.
 * @param call what is judged
 * @param call.ticketDir the run's ticket folder
 * @param call.read the outcome file as it was read
 * @param call.io the filesystem the check reads
 * @param call.said what the run said as it ended its turn, which the round's decision is read from
 */
function decisionsRoundStop(call: RoundStopCall): Judgment | null {
  const { ticketDir: ticketDirectory, io, said } = call;
  const { text } = call.read;
  const checked = checkOutcome(text);
  if ("problem" in checked) return null;
  const judged = checked.outcome.kind === "reviewed" ? decisionsStop(ticketDirectory, `${said}\n${text}`, io) : "stands";
  if (judged === "stands") return null;
  return "ask" in judged ? judged : { verdict: { code: 0, say: [judged.say] } };
}
