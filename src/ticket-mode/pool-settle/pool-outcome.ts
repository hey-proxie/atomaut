// @ts-check
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { PullFeedback } from "../../plugins/contracts/code-host.ts";
import { escalationReason } from "../decisions/escalation.ts";
import { type WrittenOutcome } from "../queue/queue-entries-and-outcomes.ts";
import { isStale, rereadOutcome } from "../ticket-source/outcome.ts";
import { conflictLine, OUTCOME_FILE, STALE_OUTCOME_FILE } from "../worker-files/worker-files.ts";
import type { BaseMerges, OutcomeReadOptions, PullRead, WorkerResult } from "./pool-outcome.types.ts";

/** How a publish run ended. It lives in `publish-protocol.ts`, a leaf a publisher plugin's helpers reach without this file (HEY-92). */
export { publishResult } from "../brief-text/publish-protocol.ts";

/** The largest file a planning run's plan may hold. A plan is prose; anything bigger is not one. */
export const PLAN_FILE_BYTES = 1_000_000;

/** How much of a batch ticket's `QUESTION.md` becomes the reason its run hands it to a person. */
export const QUESTION_CHARS = 500;

/**
 * The comment the board posts on a ticket it completes on its worker's `done`: the reason, the evidence as a list, and whose verdict the
 * completion is. PURE.
 * @param outcome the worker's reason and the evidence for it
 */
export const doneComment = (outcome: WorkerResult): string => resultComment(outcome, "Completed by the ticket board on the worker's verified outcome.");

/**
 * The worker's reason and evidence as a list, then `signOff`: what the board did with the result. PURE.
 * @param outcome the worker's reason and evidence
 * @param outcome.reason why the worker says the ticket is done
 * @param outcome.evidence the lines that show it
 * @param signOff what the board did with the result
 */
export const resultComment = ({ reason, evidence }: WorkerResult, signOff: string): string =>
  [reason, `Evidence:\n${evidence.map((line) => `- ${line}`).join("\n")}`, signOff].join("\n\n");

/**
 * The outcome a worker wrote, or `needs-human` saying why the file is not one: the field the contract wants and what the file holds in its place (the
 * text the Stop hook refuses it with, A11-118). An unreadable file is flagged, so a corrected one is read again. A `working` one is not how the run
 * ended: `settle` records it as the run's latest note. A kind no ticket run ends on (`published`, `drafted`) is marked `refused`, so the pool sends the refusal back to the live worker once before the run parks on
 * it (A11-489). PURE over the file's text.
 */
/**
 * Marks a run's outcome stale, beside the file: the stop hook judges an outcome written at or before `since` (ms) as no outcome, so its worker writes a
 * new one. Nothing is moved, so the worker's own file is never taken from it.
 * @param directory the run's folder
 * @param since the time, in milliseconds, from which the outcome is stale
 */
export function markOutcomeStale(directory: string, since: number): void {
  writeFileSync(join(directory, STALE_OUTCOME_FILE), `${since}\n`);
}

/**
 * Whether the worker has written how its run ended: an outcome that is not stale and is no `working` one, which only says the run waits. Such a run takes no more words, although no pass may have settled it yet. A file that is
 * not a valid outcome counts, until the board sends the run back.
 * @param directory the run's folder
 */
export function isResultWritten(directory: string): boolean {
  return isOutcomeWritten(directory) && parseOutcome(textIfThere(join(directory, OUTCOME_FILE)) ?? "").kind !== "working";
}

/**
 * Whether the worker wrote the outcome file beside `directory` since its run was marked stale. A file the run parked on is no outcome for the board either, so a
 * worker that ends with none ends the run with none, as the stop hook judges it (A11-152).
 */
export function isOutcomeWritten(directory: string): boolean {
  const path = join(directory, OUTCOME_FILE);
  if (!existsSync(path)) return false;
  return !isStale(statSync(path).mtimeMs, textIfThere(join(directory, STALE_OUTCOME_FILE)));
}

/** The text of the file at `path`, or undefined when there is none. */
const textIfThere = (path: string): string | undefined => (existsSync(path) ? readFileSync(path, "utf8") : undefined);

/**
 * The outcome a worker's file holds, read as the board reads it. A talk session's stop only says it waits for the person in its terminal, so its escalation is not read from the card.
 * @param text the text of the worker's outcome file
 * @param options how the file is read
 * @param options.talk whether the run is a talk session
 */
export function parseOutcome(text: string, { talk = false }: OutcomeReadOptions = {}): WrittenOutcome {
  const checked = rereadOutcome(text);
  if (!checked.ok) return { kind: "needs-human", reason: `the worker's outcome file is not valid: ${checked.problem}`, unreadable: true };
  const { outcome } = checked;
  if (outcome.kind === "published" || outcome.kind === "drafted") {
    const refused = `the worker wrote ${outcome.kind}, which this run cannot end on`;
    return { kind: "needs-human", reason: refused, refused };
  }
  return !talk && outcome.kind === "needs-human" ? { ...outcome, reason: escalationReason(outcome.escalation, outcome.reason) } : outcome;
}

/** The `git` command that merges `base` into a branch, as a conflict round's brief gives it. */
export const mergeCommand = (base: string | null = null): string => `git fetch origin ${base ?? "<base>"} && git merge origin/${base ?? "<base>"}`;

/**
 * What new feedback, if any, reached a run's pull requests after `since`, the end of its last round, as the round's brief names it: the newest
 * comments and who left them; and each pull request that conflicts with its base. Null when nothing is newer. The checks that failed are not here: they are
 * answered once for each head they are red at, with their log lines (`answerChecks`). A conflict the board is merging the base into is not named, and one its merge found real is named with the files and the command (`merges`). PURE.
 * A conflict is a state, so its line does not wait for `since`: it is named on every watch until the pull request is clear of it.
 * @param reads each of the run's pull requests with the feedback read on it
 * @param since the time the run's last round ended
 * @param merges what the board did about each pull request's base, if anything
 */
export function feedbackSince(reads: readonly PullRead[], since: number, merges?: BaseMerges): string | null {
  const lines = reads.filter(({ read }) => read.state === "open").flatMap(({ url, read }) => [
    ...(read.conflicting ? conflictOf(url, read, merges) : []),
    ...(read.feedbackAt !== null && read.feedbackAt > since ? [`New review feedback on ${url}, the newest from ${read.authors[0] ?? "someone"}.`] : []),
  ]);
  return lines.length === 0 ? null : lines.join("\n");
}

/**
 * The lines about one conflicting pull request, given what the board did about its base at the head it is read at: none while the board's merge is under way (`merging`, or the files of a conflict are being listed), the conflict line and the two
 * lines of {@link baseMergeLines} once the merge found a real conflict (`round`), and the conflict line alone otherwise. PURE.
 * @param url the pull request's address
 * @param read the pull request's feedback as it was read
 * @param merges what the board did about each pull request's base, if anything
 */
function conflictOf(url: string, read: PullFeedback, merges: BaseMerges | undefined): readonly string[] {
  const done = merges?.get(url);
  const at = done !== undefined && done.head === read.head ? done : undefined;
  if (at?.step === "merging" || at?.step === "listing") return [];
  return [conflictLine(url, read.base), ...(at?.step === "round" ? baseMergeLines(read.base, at.files ?? null) : [])];
}

/**
 * The two lines a conflict round adds to the conflict line once the board's own merge of the base reported a real conflict: the files it conflicted in (or that they could not be listed), and the merge command to run, so the worker
 * starts from what the merge found. PURE.
 * @param base the branch the pull request is merged into, or null when it is not known
 * @param files the files the merge conflicted in, or null when they could not be listed
 */
export function baseMergeLines(base: string | null, files: readonly string[] | null): readonly string[] {
  const named = base ?? "its base";
  const conflicted = files === null || files.length === 0 ? `Merging ${named} into it conflicted, and the board could not list the files.` : `Merging ${named} into it conflicted in ${files.join(", ")}.`;
  return [conflicted, `Merge it with: ${mergeCommand(base)}, resolve the files above, run the tests and push.`];
}

/**
 * The conflict lines of a run's open pull requests, as {@link feedbackSince} names them, and no other feedback: all that wakes a parked run.
 * Null when none of them conflicts. PURE.
 * @param reads each of the run's pull requests with the feedback read on it
 * @param merges what the board did about each pull request's base, if anything
 */
export function conflictLines(reads: readonly PullRead[], merges?: BaseMerges): string | null {
  const lines = reads.filter(({ read }) => read.state === "open" && read.conflicting).flatMap(({ url, read }) => conflictOf(url, read, merges));
  return lines.length === 0 ? null : lines.join("\n");
}
