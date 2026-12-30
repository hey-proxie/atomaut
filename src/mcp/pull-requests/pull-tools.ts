// @ts-check
import { namingUnreadable } from "../../lib/received.ts";
import { isUnreadable } from "../../lib/unreadable.ts";
import type { PullRecordCheck, PullRecordReview } from "../../plugins/contracts/code-host-pull-record.types.ts";
import type { CheckFailure } from "../../ticket-mode/check-failures/read-failures.types.ts";
import { missList } from "../../ticket-mode/paperwork/list.ts";
import { actionTool } from "../action-tools/action-tool.ts";
import type { BoardClient } from "../board/board-client.types.ts";
import { clockOf, CONCISE_BYTES, detailText, fitLines, oneLine } from "../cap.ts";
import type { TrimmableList } from "../cap.types.ts";
import { isPending, isRed } from "../check-state.ts";
import type { Tool, ToolAnswer } from "../protocol.types.ts";
import { movedWords, reasonWords, startChecksWords } from "../tickets/queue-words.ts";
import { CONFIRM_SCHEMA, confirmRefusal, DETAIL_SCHEMA, isDetailWanted, KEY_SCHEMA, keyArgument, objectSchema, optionalFlag, optionalText, textArgument } from "../tool-arguments.ts";
import type { Arguments } from "../tool-arguments.types.ts";
import type { BoardPullRecord, ClosedPull, PullToolDependencies, ReviewAnswer } from "./pull-tools.types.ts";

const READS_HOST = { readOnlyHint: true, openWorldHint: true } as const;
const DESTROYS_ON_HOST = { readOnlyHint: false, destructiveHint: true, openWorldHint: true } as const;

/** How long `review` waits for the board: a restart removes a review checkout and a start makes one, which on a loaded host outlasts an ordinary call. */
export const REVIEW_CALL_MS = 3 * 60_000;

export const PULL_SCHEMA = { type: "string", description: "the pull request: its address (https://github.com/owner/repo/pull/5740), owner/repo#5740, or repo#5740 for a repository the board works in" } as const;

const FAILURES_SCHEMA = { type: "boolean", description: "true adds, for the first eight red checks of the head (the rest are named), the failing tests, the first and last lines of each error, the ::error lines, or the last lines before the step failed, read from its job's log (about 2,000 characters a check; longer with detail: true)" } as const;

/** How long `pr` with `failures` waits for the board, which reads each red check's log. */
const FAILURES_CALL_MS = 90_000;

const short = (sha: string): string => sha.slice(0, 7);
const names = (checks: readonly PullRecordCheck[]): string => checks.map(({ name }) => name).join(", ");

/** The lists `detail: true` may trim to fit, each read oldest first but the overlap, which is newest first. */
const RECORD_LISTS: readonly TrimmableList[] = [
  { path: ["queueRun", "failures"], drop: "back", get: (dropped) => `${dropped.length} excerpts of the queue run are on its page` },
  { path: ["inlineComments"], drop: "front", get: (dropped) => `the ${dropped.length} oldest inline comments are on the pull request's page` },
  { path: ["reviews"], drop: "front", get: (dropped) => `the ${dropped.length} oldest reviews are on the pull request's page` },
  { path: ["checks"], drop: "back", get: (dropped) => `${dropped.length} checks are on the pull request's Checks tab` },
  { path: ["files"], drop: "back", get: (dropped) => `${dropped.length} files are on the pull request's Files tab` },
  { path: ["overlapping"], drop: "back", get: (dropped) => `${dropped.length} older overlapping pull requests are left out` },
];

/**
 * The pull request tools, over `dependencies`.
 * Every call goes to the board's `/api/pulls/` route, which reads and closes through the code host as the workers' GitHub App: the server runs no program and holds no token, and a refusal is the route's own sentence.
 * A run never reaches them: the server refuses to start under `ATOMAUT_TICKET`, and the hook refuses these tools (`tool-names.ts`) and the `/api/pulls/` routes.
 */
export function pullTools(dependencies: PullToolDependencies): Tool[] {
  return [
    pullReadTool(dependencies),
    reviewTool(dependencies),
    closePullTool(dependencies),
  ];
}

function pullReadTool(dependencies: PullToolDependencies): Tool {
  return actionTool({ name: "pr", title: "Pull request", annotations: READS_HOST, inputSchema: objectSchema({ pull: PULL_SCHEMA, failures: FAILURES_SCHEMA, detail: DETAIL_SCHEMA }, ["pull"]),
    description: "Read one pull request through the board's code host, as the workers' GitHub identity: its body, reviews, inline comments (and whether each thread is resolved), changed files, checks, merge state, "
      + "when the merge queue last removed it and why, with the jobs that failed in that queue run, and the newest open pull requests of its repository that change the same files. failures: true says why the red checks and the queue run failed. Concise by default; detail: true answers the whole record as JSON." }, (commandArguments) => readPull(dependencies, commandArguments));
}

function reviewTool(dependencies: PullToolDependencies): Tool {
  return actionTool({ name: "review", title: "Review a pull request", annotations: DESTROYS_ON_HOST,
    inputSchema: objectSchema({ pull: PULL_SCHEMA, restart: { type: "boolean", description: "true retires the reviewer this pull request has, and starts another: for one that started and never posted its review, or for a head whose verdict is needs a decision, or changes requested with Decisions added or the body edited since, which is then reviewed again" }, confirm: CONFIRM_SCHEMA }, ["pull", "confirm"]),
    description: "Start the board's reviewer on a pull request's current head, as the board's own sweep does; the verdict posts as a review on the pull request. Nothing is started for a head that has a review, a reviewer already, "
      + "or checks that have not settled green: the answer says which. restart: true retires a reviewer that is stuck (on a dialog, say) and starts another; a reviewer that is working is not retired, unless the board found it stalled (retrying a provider error, or with no new output for 10 minutes; needs_attention's reviewer-stalled). "
      + "restart: true on a head whose verdict is needs a decision starts a re-review that reads the ticket's Decisions; so does restart: true on a changes-requested head when the ticket's Decisions changed after the reviewer was last briefed (or the board cannot tell). So does restart: true on a changes-requested head whose pull request body changed since its review was started. An approved head is left alone, and so is a changes-requested one with unchanged Decisions and body, unless its reviewer said it could give no verdict (review blocked). A call that times out goes on at the board: call again without restart to see. Needs confirm: true." },
  (commandArguments) => startReview(dependencies, commandArguments));
}

function closePullTool(dependencies: PullToolDependencies): Tool {
  return actionTool({ name: "close_pr", title: "Close a pull request", annotations: DESTROYS_ON_HOST,
    inputSchema: objectSchema({ pull: PULL_SCHEMA, key: { ...KEY_SCHEMA, description: "the ticket whose Decisions hold the decision to close, and receive the carry-over" },
      successor: { ...PULL_SCHEMA, description: "the pull request the work continues in, named in the closing comment; " + PULL_SCHEMA.description },
      who: { type: "string", description: "the name the carry-over entry is headed with; the tracker's name for the key's person when left out" }, confirm: CONFIRM_SCHEMA }, ["pull", "key", "confirm"]),
    description: "Close a pull request unmerged, salvaging it first, as the workers' GitHub identity. Refused unless the ticket's Decisions already hold a line that names the pull request and says to close it (record one with "
      + "add_decision). Lists the commits and files only its branch has, appends that carry-over to the ticket's Decisions, then closes it with a comment naming where the work went. The branch is left in place. Needs confirm: true." },
  (commandArguments) => closePull(dependencies, commandArguments));
}

/**
 * `close_pr(pull, key, successor?, who?, confirm)`: the carry-over recorded in the ticket's Decisions, then the pull request closed with a comment that says where the work went.
 * The route refuses a close unless the ticket's Decisions already hold the person's decision to close, and checks `confirm` again.
 * @param dependencies the board the tools call
 * @param commandArguments the call's arguments
 */
async function closePull(dependencies: PullToolDependencies, commandArguments: Arguments): Promise<ToolAnswer> {
  const pull = textArgument(commandArguments, "pull").trim();
  const key = keyArgument(commandArguments);
  const successor = optionalText(commandArguments, "successor");
  const who = optionalText(commandArguments, "who");
  const unconfirmed = confirmRefusal(commandArguments, `closing ${oneLine(pull, 80)}`);
  if (unconfirmed !== null) return unconfirmed;
  const closed = (await dependencies.board.send("/api/pulls/close", { pull, key, ...(successor !== undefined && { successor }), ...(who !== undefined && { who }), confirm: true }, { accepts: true })) as ClosedPull;
  const part = closed.filesComplete ? "" : ", the host listed part of the files";
  return { text: `closed ${closed.url}; carry-over (${closed.commits} commits, ${closed.files} files${part}) recorded in ${closed.key}'s Decisions under "${closed.heading}"; branch ${closed.branch} left in place` };
}

/**
 * `review(pull, restart?, confirm)`: the board starts the pull request's reviewer, retiring the one it has first with `restart`.
 *
 * @param dependencies the board
 * @param commandArguments the call's arguments
 */
async function startReview(dependencies: PullToolDependencies, commandArguments: Arguments): Promise<ToolAnswer> {
  const pull = textArgument(commandArguments, "pull").trim();
  const isRestart = optionalFlag(commandArguments, "restart") === true;
  const unconfirmed = confirmRefusal(commandArguments, `${isRestart ? "restarting the reviewer of" : "starting a review of"} ${oneLine(pull, 80)}`);
  if (unconfirmed !== null) return unconfirmed;
  const { said } = (await dependencies.board.send("/api/pulls/review", { pull, ...(isRestart && { restart: isRestart }), confirm: true }, { timeoutMs: REVIEW_CALL_MS })) as ReviewAnswer;
  return { text: said };
}

/**
 * `pr(pull, failures?, detail?)`: the pull request read in full through the board's code host, with why its red checks failed when asked.
 * @param dependencies the board the tools call
 * @param commandArguments the call's arguments
 */
async function readPull(dependencies: PullToolDependencies, commandArguments: Arguments): Promise<ToolAnswer> {
  const pull = textArgument(commandArguments, "pull").trim();
  const isFailures = optionalFlag(commandArguments, "failures") === true;
  const record = await readRecord(dependencies.board, pull, isFailures ? (isDetailWanted(commandArguments) ? "all" : "1") : null);
  if (isDetailWanted(commandArguments)) return { text: detailText(record, RECORD_LISTS, "pr without detail: true") };
  return { text: isFailures ? [conciseRecord(record), ...failureLines(record), ...queueFailureLines(record)].join("\n") : conciseRecord(record) };
}

/**
 * The record of `pull` from the board's route.
 * @param board the board the record is read from
 * @param pull the pull request reference
 * @param failures the route's `failures` value, or null to leave it out
 */
async function readRecord(board: BoardClient, pull: string, failures: string | null): Promise<BoardPullRecord> {
  const path = `/api/pulls/record?pull=${encodeURIComponent(pull)}&queue=1`;
  const read = failures === null ? await board.read(path) : await board.read(`${path}&failures=${failures}`, { timeoutMs: FAILURES_CALL_MS });
  return namingUnreadable(read as BoardPullRecord, { queueRun: "the queue run could not be read" });
}

/**
 * The lines `failures: true` adds to the concise answer. PURE.
 * @param record the record the board answered
 * @param record.failures why each red check failed, absent from an older board's record
 * @param record.head the commit the checks ran on
 */
function failureLines({ failures, head }: BoardPullRecord): string[] {
  if (failures === undefined) return ["why the checks are red: the board did not say; it is older than failures: true, so restart_board"];
  if (failures.length === 0) return ["why the checks are red: no check is red"];
  return [`why the red checks failed, at ${short(head)}:`, ...failures.map(failureBlock)];
}

const failureBlock = ({ name, conclusion, excerpt, note }: CheckFailure): string => `== ${name} (${conclusion})\n${excerpt ?? note}`;

/** The lines `failures: true` adds for the merge queue run (`queueRun`) that removed the pull request, none when there is no such run to explain. PURE. */
function queueFailureLines({ queueRun }: BoardPullRecord): string[] {
  const failures = queueRun === undefined || isUnreadable(queueRun) ? [] : (queueRun.failures ?? []);
  return failures.length === 0 ? [] : ["why the queue run failed:", ...failures.map(failureBlock)];
}

/**
 * The concise answer to `pr`: the body's lines last, so a long body is what is cut, with the way to read the rest. PURE.
 * @param record the record `pr` reads from the board
 */
export function conciseRecord(record: BoardPullRecord): string {
  const head = `${record.repository}#${record.number} "${oneLine(record.title, 120)}" by ${record.author}, ${record.state}${record.draft ? ", draft" : ""}: ${record.base} ← ${record.branch} at ${short(record.head)}`;
  const held = holdLines(record);
  return fitLines(head, recordLines(record, held), { limit: CONCISE_BYTES + Buffer.byteLength(held.join("\n")) });
}

/**
 * The lines that say what holds a record for its paperwork, none when nothing does. PURE.
 * @param record the record the board answered
 * @param record.url the pull request's address
 * @param record.paperworkHold what holds it, absent when nothing does
 */
function holdLines({ url, paperworkHold }: BoardPullRecord): string[] {
  if (paperworkHold === undefined) return [];
  const { misses, since, edited } = paperworkHold;
  const unread = edited ? ["the description was edited since, and the board has yet to read the edit"] : [];
  return [`held for paperwork since ${clockOf(since)}, so no reviewer starts:`, ...missList(url, misses).split("\n"), ...unread];
}

/** The concise answer's lines after its head, for `record`, with the lines of its paperwork hold (`held`). PURE. */
function recordLines(record: BoardPullRecord, held: readonly string[]): string[] {
  return [
    ...standingLines(record, held),
    inlineCommentsLine(record.inlineComments),
    `${record.files.length} files changed${record.filesComplete ? "" : " (the host listed part of them)"}`,
    ...overlapLines(record),
    ...(record.overlapComplete ? [] : ["overlaps: the repository's open list was read in part, so one may be missing"]),
    ...bodyLines(record.body),
  ];
}

function standingLines(record: BoardPullRecord, held: readonly string[]): string[] {
  return [
    mergeLine(record.merge),
    ...queueRemovalLines(record),
    ...uncheckedLines(record),
    checksLine(record.checks),
    ...(record.waitsForRunner === undefined ? [] : [record.waitsForRunner]),
    ...(record.reviewGate === undefined ? [] : [`review gate: ${record.reviewGate}`]),
    ...held,
    reviewsLine(record.reviews),
  ];
}

function mergeLine(merge: BoardPullRecord["merge"]): string {
  return `merge: ${merge.mergeable}, ${merge.mergeState ?? "no merge state"}, review ${merge.reviewDecision ?? "not required"}, ${merge.armed ? "armed" : "not armed"}, ${merge.queued ? "queued" : "not queued"}`;
}

/** The line that says when and why (`queueRemoval`, with its `queueRun`) the merge queue last removed a pull request whose `state` is open and whose head is `head`, none when it never did or the host does not say. PURE. */
function queueRemovalLines({ state, head, queueRemoval, queueRun }: BoardPullRecord): string[] {
  if (state !== "open" || !queueRemoval) return [];
  const when = `${queueRemoval.at.slice(0, 16).replace("T", " ")}Z`;
  return [`merge queue: last taken out ${when}: ${reasonWords(queueRemoval)}${queueRunWords(queueRun)}${builtHeadWords(queueRun, head)}${movedWords(queueRemoval)}`];
}

/** What failed in the `queueRun`: nothing when the board read none, and that it could not be read when it is unreadable. PURE. */
function queueRunWords(queueRun: BoardPullRecord["queueRun"]): string {
  if (queueRun === undefined) return "";
  if (isUnreadable(queueRun)) return "; the queue run's failed jobs could not be read";
  return queueRun.jobs.length === 0 ? "; the queue run names no failed job" : `; failed in the queue run: ${queueRun.jobs.join(", ")}`;
}

/** That the `queueRun` built an older head than the `head` the pull request has now, so its failure is not this head's; or that which it built could not be read. PURE. */
function builtHeadWords(queueRun: BoardPullRecord["queueRun"], head: string): string {
  if (!queueRun || isUnreadable(queueRun) || queueRun.builtHead === head) return "";
  if (queueRun.builtHead === null) return "; which head that run built could not be read";
  return `; that run built ${short(queueRun.builtHead)}, not the head ${short(head)}, so the failure is not the head's`;
}

/** The line for the `head` of pull request `number` of `repository` that has had no check run since `uncheckedSince`, with what starts the checks. PURE. */
function uncheckedLines({ repository, number, head, uncheckedSince }: BoardPullRecord): string[] {
  return uncheckedSince ? [`no check run on the head ${short(head)} since ${clockOf(Date.parse(uncheckedSince))}: ${startChecksWords(repository, number)}`] : [];
}

function inlineCommentsLine(comments: BoardPullRecord["inlineComments"]): string {
  const unresolved = comments.filter(({ resolved }) => !resolved).length;
  return `${comments.length} inline comments (${unresolved} unresolved)`;
}

function overlapLines(record: BoardPullRecord): string[] {
  return record.overlapping.map(({ number, title, sharedFiles }) => `overlaps ${record.repository}#${number} "${oneLine(title, 80)}" on ${sharedFiles[0]}${sharedFiles.length > 1 ? `, +${sharedFiles.length - 1}` : ""}`);
}

function bodyLines(text: string): string[] {
  const body = text.split("\n").map((line) => line.trimEnd()).filter((line) => line.trim() !== "").map((line) => oneLine(line));
  return body.length === 0 ? ["body: empty"] : ["body:", ...body];
}

/**
 * The checks line: how many are green, red (named) and pending, and which required ones are red. PURE.
 * @param checks the checks on the pull request
 */
export function checksLine(checks: readonly PullRecordCheck[]): string {
  const red = checks.filter(isRed);
  const green = checks.filter((check) => !isPending(check) && !isRed(check)).length;
  const requiredRed = red.filter(({ required }) => required);
  return `checks: ${green} green, ${red.length} red${red.length === 0 ? "" : ` (${names(red)})`}, ${checks.filter(isPending).length} pending; required red: ${requiredRed.length === 0 ? "none" : names(requiredRed)}`;
}

/**
 * The reviews line: each reviewer's newest review, oldest reviewer first. PURE.
 * @param reviews the reviews on the pull request, oldest first
 */
function reviewsLine(reviews: readonly PullRecordReview[]): string {
  const newest = new Map<string, string>();
  for (const { author, state } of reviews) {
    newest.delete(author);
    newest.set(author, state);
  }
  return `reviews: ${newest.size === 0 ? "none" : [...newest].map(([author, state]) => `${author} ${state}`).join(", ")}`;
}
