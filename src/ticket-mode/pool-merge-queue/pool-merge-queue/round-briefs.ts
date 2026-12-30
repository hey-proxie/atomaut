// @ts-check
/** The lines of the round a removal starts: a fix round for failed checks, or a conflict round. */
import { timeOf } from "../../../lib/values/time-of.ts";
import type { QueueRemoval } from "../../../plugins/contracts/code-host.ts";
import type { QueueHead } from "../../board-view/queue-head.types.ts";
import { openPulls } from "../../board-view/view-types-and-filters.ts";
import { queueRegenerationWords } from "../../generated-files/conflict-words.ts";
import type { Generated } from "../../generated-files/declared.types.ts";
import { QUOTED_LINES } from "../../pool-checks/pool-checks.ts";
import { failedTestOf } from "../../pr-state-machine/failure-words.ts";
import type { QueueRound, ReadJob } from "../../pr-state-machine/merge-queue-types.types.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { conflictLine } from "../../worker-files/worker-files.ts";
import type { Pull, PullAnswer } from "../pool-merge-queue.types.ts";
import type { FailedBriefInput } from "./round-briefs.types.ts";

/**
 * The line that names a job that failed for an infrastructure reason in a round that is not about it. PURE.
 * @param read the failed job with its log read
 * @param read.job the job that failed
 * @param read.check its log read, with the infrastructure reason it has, if any
 */
const infrastructureJobLine = ({ job, check }: ReadJob): string =>
  `${job.name} also failed in the merge group for an infrastructure reason (${check.infrastructure}): that is not a fault in your change, so leave it.`;

/**
 * What a round is told when every failed job failed before the code ran and the board is not asking the arm bot to arm the pull request again: how often it did. PURE.
 * @param base the branch the pull request merges into
 * @param rearms how many times the board asked the arm bot to arm it at this head
 */
const beforeTheCode = (base: string, rearms: number): string =>
  `Every job that failed did so before your code ran${rearms === 0 ? "" : `, and the pull request was removed again after the board asked the arm bot to arm it ${rearms} ${rearms === 1 ? "time" : "times"}`}. ` +
  `Read the logs: if something in the change causes it (a version the registry does not list, say), merge ${base} in, fix it, and push.`;

/** The last line of a round for a removal: a round that finds nothing to change ends without a push, and the board then asks the arm bot to arm the pull request again. */
const WHEN_NOTHING_TO_FIX = "If nothing in your change causes it, push nothing and say so: the board asks the arm bot to arm the pull request again.";

/**
 * The lines of the round the machine started for `round` on `pull`, as a fix round or as a conflict round; a conflict round names the `generated` files of the pull request's repository (A11-558). PURE.
 * @param pull the open pull request
 * @param round the round the machine started, if one is due
 * @param generated the files the pull request's repository declares as generated
 */
export function briefOf(pull: Pull, round: QueueRound | undefined, generated: readonly Generated[]): Pick<PullAnswer, "feedback" | "conflict"> {
  if (round === undefined) return {};
  if (round.kind === "conflict") return { conflict: conflictBrief(pull, round.removal, generated) };
  const { removal, failure, jobs, prior } = round.seen;
  const read = { own: jobs.filter(({ check }) => check.infrastructure === null), infrastructure: jobs.filter(({ check }) => check.infrastructure !== null) };
  return { feedback: failedBrief({ pull, removal, failure, read, history: { rearms: round.rearms, willRearm: round.willRearm, earlier: prior } }) };
}

/**
 * The clone name of the repository the open `pull` of the run `entry` is in, as the run records it: the key the generated files are kept under; empty when the run does not list it. PURE.
 * @param entry the run the pull request is in
 * @param pull the open pull request
 */
export const repositoryOfPull = (entry: Entry, pull: Pull): string => openPulls(entry).find(({ url }) => url === pull.url)?.repo ?? "";

/**
 * The brief of a round for the `removal` of `pull` because it conflicts with its base: the sentence a conflict round is recognised by (`conflictLine`), then why the queue named it, then, where the repository declares `generated` files, how to resolve a conflict in them (A11-558). PURE.
 * @param pull the open pull request
 * @param pull.url its address
 * @param pull.read what the watch read of it
 * @param removal the removal the queue made
 * @param generated the files the pull request's repository declares as generated
 */
function conflictBrief({ url, read }: Pull, removal: QueueRemoval, generated: readonly Generated[]): string {
  const base = read.base ?? "its base branch";
  const regenerate = queueRegenerationWords(generated);
  return [conflictLine(url, read.base), `The merge queue removed it at ${timeOf(removal.at)} because of it (${removal.reason}). Merge ${base} in, resolve the conflict, and push.`, ...(regenerate === null ? [] : [regenerate])].join("\n");
}

/**
 * The brief of a round for a removal after a failed `merge_group` run: what happened, which jobs failed and where, and what to do. PURE.
 * @param brief the open pull request, the removal the queue made, the failing run, the failed jobs, and the rearms
 * @param brief.pull the open pull request
 * @param brief.removal the removal the queue made
 * @param brief.failure the failing run, or null when it could not be read
 * @param brief.read the failed jobs, split into those the code caused and those of the infrastructure
 * @param brief.history the rearms counted, whether the board will ask again, and the round before
 */
function failedBrief({ pull, removal, failure, read, history }: FailedBriefInput): string {
  const { url, read: feedback } = pull;
  const base = feedback.base ?? "its base branch";
  const run = failure === null ? "" : ` (${failure.runUrl})`;
  const where = `The failure is on the result of merging it with ${base}, not on its own head${feedback.failing.length === 0 ? ", whose checks are green" : ""}.`;
  const isBeforeTheCodeOnly = read.own.length === 0 && read.infrastructure.length > 0;
  const named = namedJobLinesOf(failure, read);
  const closing = isBeforeTheCodeOnly ? beforeTheCode(base, history.rearms) : `Merge ${base} in, reproduce the failure, fix it, and push.`;
  return [`${url} was removed from the merge queue at ${timeOf(removal.at)} because its merge_group run failed${run}. ${where}`, ...rerunLines(history.earlier, read.own), ...named, closing, ...(history.willRearm ? [WHEN_NOTHING_TO_FIX] : [])].join("\n");
}

/**
 * The lines that name the failing jobs of a removed pull request's run, or say why they cannot be named.
 * @param failure the failing run, or null when it could not be read
 * @param read the failed jobs, split into those the code caused and those of the infrastructure
 */
function namedJobLinesOf(failure: FailedBriefInput["failure"], read: FailedBriefInput["read"]): string[] {
  if (failure === null) return ["Its merge_group run could not be read, so the failing job is not named."];
  if (failure.jobs.length === 0) return ["The run names no failing job."];
  return read.own.length === 0 ? ownJobLines(read.infrastructure) : [...ownJobLines(read.own), ...read.infrastructure.map(infrastructureJobLine)];
}

/**
 * What a round is told of the rerun the board made before it (A11-371), and the test that failed: nothing when the board made none. PURE.
 * @param earlier the record of the round the board made before, if any
 * @param own the failed jobs the code caused
 */
function rerunLines(earlier: QueueHead | undefined, own: readonly ReadJob[]): string[] {
  if (earlier?.retried !== true) return [];
  const said = earlier.rerunPassed === true ? "The board reran the failed jobs once and they passed, so it asked the arm bot to queue the pull request again; the queue removed it again."
    : (earlier.step === "retrying" ? "The board reran the failed jobs and they did not pass."
      : "The board reran the failed jobs once before; the queue removed the pull request again.");
  return [said, ...own.flatMap(failureLines)];
}

/** The line that says why the failed `job` failed, by what `check` read of its log: its failing test, or what it ended on; none when its log says neither. PURE. */
function failureLines({ job, check }: ReadJob): string[] {
  const { failure } = check;
  if (failure === undefined) return [];
  const said = failure.kind === "test" ? `The failing test in ${job.name}: ${failedTestOf(check)}` : `What ${job.name} ended on: ${failure.text}`;
  return [said];
}

/**
 * The lines that name the jobs the code failed, with the error lines of their logs: at most {@link QUOTED_LINES} for all of them. PURE.
 * @param own the failed jobs the code caused, with their log reads
 */
function ownJobLines(own: readonly ReadJob[]): string[] {
  const share = Math.max(1, Math.floor(QUOTED_LINES / own.length));
  return own.flatMap(({ job, check }) => {
    const where = job.step === null ? `${job.name} failed` : `${job.name} failed at step "${job.step}"`;
    if (!check.readable) return `${where}; its log could not be read.`;
    const quoted = check.lines.slice(-share);
    if (quoted.length === 0) return `${where}; its log names no error.`;
    return [`${where}:`, ...quoted.map((line) => `  ${line}`)];
  });
}
