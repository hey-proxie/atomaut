// @ts-check
/**
 * module: what the board says of a check that ran too long (HEY-278) -- the card's notes and the round its worker gets. PURE
 */
import { LOG_TIMESTAMP, withoutColour } from "../../ci/ci-log-lines.ts";
import type { OverlongCheck, Overrun } from "../board-view/check-rerun-record.types.ts";
import { shortHead } from "../pr-state-machine/red-check-transitions/head-records.ts";

const MINUTE_MS = 60_000;

/** The most lines of a stopped job's log a round quotes, and the most characters of each. */
const LOG_LINES = 20;
const LINE_CHARS = 160;

/** The line the runner writes when a job is cancelled: what follows is its own clean-up. */
const CANCELLED_LINE = /##\[error\]The operation was cancell?ed/;
/** The runner's clean-up of the processes a job left, at the end of a log that has no such line. */
const CLEAN_UP_LINE = /^(?:Cleaning up orphan processes|Terminate orphan process)/;

/** `ms` in whole minutes, never 0: "took 0" says nothing. */
const minutes = (ms: number): number => Math.max(1, Math.round(ms / MINUTE_MS));

/** `items` as a sentence lists them. */
const listed = (items: readonly string[]): string => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

/** The names of `checks`. */
const namesOf = (checks: readonly OverlongCheck[]): string => listed(checks.map(({ name }) => name));

/** How long `check` ran and what it was judged by, after `subject`. */
const ranClause = (subject: string, check: OverlongCheck): string => `${subject} ran ${minutes(check.ranMs)} min${check.afterHold === true ? " after the board's hold went" : ""}, ${judgedBy(check)}`;

/** What `check` was judged by beside how long it ran: its progress and its longest healthy run. A record written before HEY-548 has only what was usual. */
function judgedBy(check: OverlongCheck): string {
  const { usualMs = 0, longestMs, quietMs, step } = check;
  if (longestMs === undefined) return `usually ${minutes(usualMs)}`;
  const longest = `its longest healthy run took ${minutes(longestMs)}`;
  if (quietMs === undefined) return `and ${longest} (its steps could not be read)`;
  const inStep = step ? ` (in "${step}")` : "";
  return `with no step finished for ${minutes(quietMs)} min${inStep}, and ${longest}`;
}

/** A clause for each of `checks`, with its own figures. */
const ranClauses = (checks: readonly OverlongCheck[]): string => checks.map((check) => ranClause(check.name, check)).join("; ");

/** What of `checks` ran too long on `head`, and by what: how every note of a check being stopped opens. */
const running = (head: string, checks: readonly OverlongCheck[]): string =>
  checks.map((check, at) => `${check.name} has run ${minutes(check.ranMs)} min${check.afterHold === true ? " since the board's hold went" : ""}${at === 0 ? ` on ${shortHead(head)}` : ""}, ${judgedBy(check)}`).join("; ");

/** The note once the code host took the cancel of `overrun` at `head`. */
export const stoppedNote = (head: string, overrun: Overrun): string =>
  (overrun.final === true ? `${running(head, overrun.checks)}, after a rerun: stopped, and the worker is asked` : `${running(head, overrun.checks)}: stopped, and it will be run again once`);

/** The note while the code host refuses the cancel of `overrun` at `head`, for the reason `why`, and the board will ask again. */
export const refusedNote = (head: string, overrun: Overrun, why: string): string => `${running(head, overrun.checks)}, and could not be stopped yet (${why}): asked again next watch`;

/** The note once the board has stopped trying to end the runs of `overrun` at `head`, for the reason `why`: only a person can end the run. */
export const unstoppableNote = (head: string, overrun: Overrun, why: string): string => `${running(head, overrun.checks)}, and could not be stopped (${why}): a person decides`;

/** The note once `checks` were rerun at `head`. */
export const reranNote = (head: string, checks: readonly OverlongCheck[]): string =>
  `Reran ${namesOf(checks)} on ${shortHead(head)}: ${checks.length === 1 ? ranClause("it", checks[0]) : ranClauses(checks)}. If it runs too long again, the worker is asked`;

/** What a worker does about a failure at a head that has had its one rerun, in place of asking for another. */
export const NO_RERUN_ADVICE = "The board will not run it again at this commit. If the cause is not your change, name the ticket that owns it in a `Blocked-by:` line of the pull request's body.";

/** What every round about a check that ran too long asks of its worker. */
const FIX_THE_HANG = `Find what does not end, and push a fix. ${NO_RERUN_ADVICE}`;

/** The lines of the round that asks the worker of the pull request at `url` about the checks of `overrun`, with the end of each job's log from `logs` (null: it could not be read). */
export function overrunRound(url: string, overrun: Overrun, logs: readonly (string | null)[]): string[] {
  const quoted = overrun.checks.flatMap(({ name }, at) => quotedLog(name, logEnd(logs[at] ?? "")));
  return [`${namesOf(overrun.checks)} ran too long on the head commit of ${url}: ${attemptsOf(overrun)}. The board stopped it. ${FIX_THE_HANG}`, ...quoted];
}

/** What the attempts of `overrun` came to, for the worker. */
function attemptsOf(overrun: Overrun): string {
  const { checks, first } = overrun;
  if (first === undefined) return `the board had already rerun the jobs of this commit once, and then ${ranClauses(checks)}`;
  return `on the first attempt ${ranClauses(first)}; on the second ${ranClauses(checks)}`;
}

/** The `lines` of the log of the check `name`, as a round quotes them. */
const quotedLog = (name: string, lines: readonly string[]): string[] =>
  (lines.length === 0 ? [`The log of ${name} could not be read or is empty.`] : [`The last lines of the log of ${name} before it was stopped:`, ...lines.map((line) => `  ${line}`)]);

/** The lines of the round that asks the worker of the pull request at `url` when the code host refused the one rerun of the stopped `checks`, for the reason `why`. */
export const refusedRerunRound = (url: string, checks: readonly OverlongCheck[], why: string): string[] =>
  [`${ranClauses(checks)}, on the head commit of ${url}. The board stopped it, and could not rerun it (${why}). ${FIX_THE_HANG}`];

/** The lines of the round that asks the worker of the pull request at `url` when the rerun of the stopped `checks` was cancelled, as a job is by its own time limit. */
export const cancelledRerunRound = (url: string, checks: readonly OverlongCheck[]): string[] =>
  [`${ranClauses(checks)}, on the head commit of ${url}. The board stopped it and ran it again, and that run was cancelled before it ended, as a job is at its own time limit. ${FIX_THE_HANG}`];

/** The last lines of a stopped job's `log` that are the job's own: up to its cancellation, without the runner's clean-up, the colour codes and the timestamps. */
export function logEnd(log: string): string[] {
  const lines = withoutColour(log).split("\n").map((line) => line.replace(LOG_TIMESTAMP, "").trimEnd());
  const cancelled = lines.findLastIndex((line) => CANCELLED_LINE.test(line));
  const own = cancelled === -1 ? lines : lines.slice(0, cancelled);
  return own.filter((line) => line.trim() !== "" && !CLEAN_UP_LINE.test(line)).slice(-LOG_LINES).map((line) => line.slice(0, LINE_CHARS));
}
