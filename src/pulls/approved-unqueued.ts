// @ts-check
/** Never use a top-level `await` here: main imports work-gate.ts, which imports this module, and a module awaiting its own importer never settles. */
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { FAILURE_LEDGER_FILE, recordFailures } from "../failures/failure-ledger.ts";
import type { FailureEvent } from "../failures/failure-ledger.types.ts";
import { flagValue, refuseUnknownFlags } from "../lib/cli-flags.ts";
import { holdersOf } from "./pr-hold-state.ts";
import { armedFromApi, armedQueryArgs } from "./pr-armed-state.ts";
import { UNQUEUED_MINUTES } from "../org-health.ts";
import { isBrokenRed } from "./red-pr.ts";
import { editComment, keyedCommentsOf, mergedWindowOf, openPullsOf, postRowComment, reviewsOf } from "../ticket-port/approved-unqueued-reads.ts";

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const P90 = 0.9;

/** How long an approved pull request may stand unarmed before it is listed. THE ROW'S FIGURE, the one `org-health.ts`'s `approved-unqueued` canary signal already counts by; a pull request at exactly this age is not listed. */
export { UNQUEUED_MINUTES };
/** The target for approval-to-queue (#4970): the p90 is over it when it is MORE than this. */
export const P90_TARGET_MINUTES = 5;
/** How many merged pull requests per repository the p90 is over. */
export const MERGED_WINDOW = 40;
/** How many recently UPDATED merged pull requests are read to find the newest {@link MERGED_WINDOW} by merge time: GraphQL cannot order merged pull requests by `mergedAt`. */
const MERGED_READ = 60;
/** A streak of this many consecutive days with a count above 0 is the incident. */
export const PERSIST_DAYS = 2;
/** The failure-ledger class key, an event kind like `row-not-finishable`; NOT in `FAILURE_KINDS`, for the reason `CHAIRMAN_LABEL_NOT_CHAIRMAN_KIND` (`failure-ledger.ts`) states. */
export const APPROVED_UNQUEUED_KIND = "approved-unqueued";
/** The row the daily reading is posted on, in the home tracker: the one `board-truth-audit.ts`'s table and the DORA block are posted on. */
export const READING_ROW = 928;

/** The day's comment is found by this key in its first line, so a re-run edits it and never duplicates it. */
const MARKER = "<!-- approved-unqueued: ";
const DAY_LENGTH = 10;
/** A budget refusal INSIDE a day's text (#1674). `BUDGET_REFUSAL` (`unpark-satisfied.ts`) is anchored to a whole message; this one sits in a table cell of the comment, so it is the same words unanchored. */
const BUDGET_IN_TEXT = /gate-budget: refused /;
const budgetRefusedIn = (text: string): boolean => BUDGET_IN_TEXT.test(text);

export const REASONS = Object.freeze(["draft", "hold", "failing check", "not armed"] as const);
export type Reason = (typeof REASONS)[number];

/** One approved pull request as the tick's list reads it (`gh pr list --json`), with `repo` stamped on it. Only the fields named here are read. */
export type OpenPr = {
  repo: string; number: number; title?: string; isDraft?: boolean; reviewDecision?: string | null;
  labels?: ({ name?: string } | string)[]; statusCheckRollup?: any[]; reviews?: ReviewRead[];
};
export type ReviewRead = { state?: string; submittedAt?: string | null; submitted_at?: string | null };
export type Unqueued = { repo: string; number: number; title: string; reason: Reason; holders: string[]; approvedAt: number; waitingMinutes: number };
export type Unread = { repo: string; number: number; why: string };
export type RepositoryP90 = { repo: string; measured: number; of: number; p90Minutes: number | null; overTarget: boolean | null; why?: string };
export type Reading = { day: string; listed: Unqueued[]; unread: Unread[]; p90: RepositoryP90[] };

const utcDay = (at: number): string => new Date(at).toISOString().slice(0, DAY_LENGTH);
const labelNames = (pr: OpenPr): string[] => (pr.labels ?? []).map((label) => (typeof label === "string" ? label : String(label?.name ?? "")));
const submittedOf = (review: ReviewRead): number => Date.parse(String(review?.submittedAt ?? review?.submitted_at ?? ""));

/**
 * Whether a check has FAILED on the newest run of its name and nothing excuses it: `red-pr.ts`'s one decider (#2956), so a hold's own deliberate red is the hold's and a
 * superseded failed run is not a failure. Pending and skipped are not red.
 * @param pr the open pull request whose checks are read
 */
export const failingCheck = (pr: Pick<OpenPr, "labels" | "statusCheckRollup">): boolean => isBrokenRed(pr);

/** A merged pull request as the daily read returns it. */
export type MergedPr = { number: number; mergedAt?: string | null; reviews?: ReviewRead[]; queuedAt?: (string | null)[] };

type Run = (args: string[]) => string;

/**
 * The day's count as the first line carries it: a number, or `unread` for a day with nothing listed that could not be fully read.
 * @param reading the day's reading
 */
export const countOf = (reading: Reading): number | "unread" => (reading.listed.length === 0 && reading.unread.length > 0 ? "unread" : reading.listed.length);

const minutesText = (minutes: number): string => (minutes < 10 ? minutes.toFixed(1) : String(Math.round(minutes)));
const cell = (text: string): string => text.replaceAll("|", "\\|").replaceAll("\n", " ");
const link = (row: { repo: string; number: number }): string => `${row.repo}#${row.number}`;

const dayBefore = (day: string, days: number): string => utcDay(Date.parse(`${day}T00:00:00Z`) - days * DAY_MS);

export type PostResult =
  | { posted: true; how: "created" | "edited"; day: string; count: number | "unread"; incidents: number }
  | { posted: false; why: "already-posted" | "unchanged" | "unread"; day: string; incidents: number; detail?: string };

/**
 * THE TICK'S ONE LINE: `approvedUnqueuedNow({ prs, repos, repo, stateDir })`. NEVER THROWS and returns nothing, so it cannot stop a tick or add an order: a failure is said on
 * stderr and the next tick asks again, since the row is the state. `prs` are as the gate read them; one without a `repo` is the home repository's.
 * @param input the tick's arguments
 * @param input.prs the open pull requests as the gate read them, `null` for a refused read
 * @param input.repos the repositories whose pull requests are read
 * @param input.repo the home repository, for a pull request without a repo
 * @param input.stateDir the directory that holds the failure ledger
 * @param input.now the current time in milliseconds
 * @param input.run the seam that runs one gh command
 * @param input.refresh whether to re-read and edit a day already posted
 */
export function approvedUnqueuedNow({ prs, repos, repo, stateDir, now = Date.now(), run, refresh = false }:
  { prs: any[] | null; repos: string[]; repo: string; stateDir: string; now?: number; run: Run; refresh?: boolean }): PostResult | null {
  try {
    const logPath = `${stateDir}/${FAILURE_LEDGER_FILE}`;
    return postApprovedUnqueued({ prs: prs === null ? null : prs.map((pr) => ({ ...pr, repo: pr.repo ?? repo })), repos, repo, now, run, logPath, refresh });
  } catch (error) {
    process.stderr.write(`approved-unqueued: the day's reading was not posted (${String((error as Error)?.message ?? error).split("\n")[0]}); the next tick asks again\n`);
    return null;
  }
}

/**
 * THE DAY'S POST. `prs` is the tick's own list across the declared repositories (`null` is a refused read: nothing is posted, never a 0). With the day's comment already on the row
 * and `refresh` false it reads nothing more and files only what the comments themselves say; with `refresh` it reads, and EDITS the comment when its text changed.
 * A day's comment whose text carries a budget refusal is NOT "already posted" (#1674): the tick that has budget reads it again and edits it. A day whose text still carries
 * one when the NEXT day's tick runs has ended with it, so its key is stamped `unread` and it ends a streak as any day that cannot be cited does.
 * A failed ledger write or comment is thrown to the caller, which says so: a post that could not tell whether the day's comment is there must not guess.
 * It is read-only except for its one comment, and that comment is the state: a streak is read from the previous days' first lines, so nothing local can disagree with the row.
 * @param input the tick's list and the reading's settings
 * @param input.prs the open pull requests across the repositories, `null` for a refused read
 * @param input.repos the repositories the reading covers
 * @param input.repo the home repository, where the row is
 * @param input.now the current time in milliseconds
 * @param input.run the seam that runs one gh command
 * @param input.logPath the failure ledger file the incidents are written to
 * @param input.refresh whether to re-read and edit a day already posted
 */
export function postApprovedUnqueued({ prs, repos, repo, now, run, logPath, refresh = false }:
  { prs: OpenPr[] | null; repos: string[]; repo: string; now: number; run: Run; logPath: string; refresh?: boolean }): PostResult {
  const day = utcDay(now);
  const keyed = keyedCommentsOf({ repo, row: READING_ROW, marker: MARKER, since: `${dayBefore(day, PERSIST_DAYS)}T00:00:00Z`, run });
  const counts = countsOfRow({ keyed, day, repo, run });
  const today = keyed.find(({ body }) => parseKey(body)?.day === day);
  if (today !== undefined && !refresh && !budgetRefusedIn(today.body)) return { posted: false, why: "already-posted", day, incidents: recordIncidents({ logPath, day, counts, repo, now }) };
  if (prs === null) return { posted: false, why: "unread", day, incidents: 0, detail: "the open pull-request list was refused" };
  return postReading({ reading: readReading({ prs, repos, now, run }), today, counts, repo, run, logPath, now });
}

function countsOfRow({ keyed, day, repo, run }: { keyed: ReturnType<typeof keyedCommentsOf>; day: string; repo: string; run: Run }): Map<string, number | null> {
  const counts = new Map<string, number | null>();
  for (const { body } of keyed) { const key = parseKey(body); if (key !== null) counts.set(key.day, key.count); }
  endBudgetRefusedDay({ keyed, yesterday: dayBefore(day, 1), repo, run, counts });
  return counts;
}

function recordIncidents({ logPath, day, counts, repo, now }: { logPath: string; day: string; counts: ReadonlyMap<string, number | null>; repo: string; now: number }): number {
  const events = incidentEvents({ day, counts, repo });
  return recordFailures({ logPath, events, now }).appended;
}

function postReading({ reading, today, counts, repo, run, logPath, now }: {
  reading: Reading; today: ReturnType<typeof keyedCommentsOf>[number] | undefined; counts: Map<string, number | null>;
  repo: string; run: Run; logPath: string; now: number;
}): PostResult {
  const text = renderReading(reading);
  counts.set(reading.day, parseKey(text)?.count ?? null);
  const incidents = recordIncidents({ logPath, day: reading.day, counts, repo, now });
  return writeRowComment({ reading, text, today, incidents, repo, run });
}

function writeRowComment({ reading, text, today, incidents, repo, run }: {
  reading: Reading; text: string; today: ReturnType<typeof keyedCommentsOf>[number] | undefined; incidents: number; repo: string; run: Run;
}): PostResult {
  if (today === undefined) {
    postRowComment({ repo, row: READING_ROW, body: text, run });
    return { posted: true, how: "created", day: reading.day, count: countOf(reading), incidents };
  }
  if (today.body === text) return { posted: false, why: "unchanged", day: reading.day, incidents };
  editComment({ repo, id: today.id, body: text, run });
  return { posted: true, how: "edited", day: reading.day, count: countOf(reading), incidents };
}

/**
 * The previous day's comment, when it still carries a budget refusal and a count (#1674): its key is stamped `unread` in the row, so it ends the streak, and its count is forgotten.
 * @param day what the stamping reads and edits
 * @param day.keyed the row's keyed comments, as read
 * @param day.yesterday the day before the reading's day
 * @param day.repo the home repository
 * @param day.run the seam that runs one gh command
 * @param day.counts the day-to-count map, stamped `unread` for `yesterday` here
 */
function endBudgetRefusedDay({ keyed, yesterday, repo, run, counts }: { keyed: ReturnType<typeof keyedCommentsOf>; yesterday: string; repo: string; run: Run; counts: Map<string, number | null>; }): void {
  const ended = keyed.find(({ body }) => parseKey(body)?.day === yesterday);
  if (ended === undefined || !budgetRefusedIn(ended.body) || parseKey(ended.body)?.count === null) return;
  editComment({ repo, id: ended.id, body: ended.body.replace(/^(<!-- approved-unqueued: \S+) count=\d+ -->/, "$1 count=unread -->"), run });
  counts.set(yesterday, null);
}

/**
 * THE READING of one day over the open pull requests `prs` the tick already holds (`null` entries are not in it: a refused list is the caller's to refuse before this).
 * Per approved candidate: its approval time from the `reviews` the list carries (the REST read is the fallback for a payload without them), then, only for one past the
 * threshold and not a draft, ONE arming read. The p90 is one merged read per repository.
 * @param input the open pull requests and the reading's settings
 * @param input.prs the open pull requests the tick holds
 * @param input.repos the repositories the reading covers
 * @param input.now the current time in milliseconds
 * @param input.run the seam that runs one gh command
 */
export function readReading({ prs, repos, now, run }: { prs: OpenPr[]; repos: string[]; now: number; run: Run }): Reading {
  const listed: Unqueued[] = [];
  const unread: Unread[] = [];
  for (const pr of prs.filter((candidate) => repos.includes(candidate.repo) && candidate.reviewDecision === "APPROVED")) {
    readOnePr({ pr, now, run, listed, unread });
  }
  listed.sort((a, b) => b.waitingMinutes - a.waitingMinutes);
  return { day: utcDay(now), listed, unread, p90: repos.map((repo) => readRepositoryP90(repo, run)) };
}

type ReadOnePr = Readonly<{ pr: OpenPr; now: number; run: Run; listed: Unqueued[]; unread: Unread[]; }>;

/**
 * A draft is not read for arming, since `gh pr merge --auto` refuses a draft. A candidate whose reads fail is named as unread and not counted, because a read nobody could make is not a zero.
 * @param input the candidate and the lists it is added to
 * @param input.pr the approved open pull request
 * @param input.now the current time in milliseconds
 * @param input.run the seam that runs one gh command
 * @param input.listed the day's list of unqueued pull requests, which this adds to
 * @param input.unread the day's list of pull requests not read, which this adds to
 */
function readOnePr({ pr, now, run, listed, unread }: ReadOnePr): void {
  try {
    readCandidate({ pr, now, run, listed, unread });
  } catch (error) {
    unread.push({ repo: pr.repo, number: pr.number, why: String((error as Error)?.message ?? error).split("\n")[0].slice(0, 120) });
  }
}

function readCandidate({ pr, now, run, listed, unread }: ReadOnePr): void {
  const reviews = Array.isArray(pr.reviews) ? pr.reviews : reviewsOf({ repo: pr.repo, number: pr.number, run });
  const approvedAt = approvedSince(reviews);
  if (approvedAt === null) { unread.push({ repo: pr.repo, number: pr.number, why: "no approving review in what was read" }); return; }
  if (!(now - approvedAt > UNQUEUED_MINUTES * MINUTE_MS)) return;
  const armed = pr.isDraft !== true ? armedRead({ pr, run }) : false;
  const row = listingOf({ pr, approvedAt, armed, now }); if (row !== null) listed.push(row);
}

/**
 * Armed is a pull request with auto-merge enabled or a queue entry, by `pr-armed-state.ts`'s definition, which is imported: a second spelling of that rule is how that file's header records three rows going wrong.
 * @param input the open pull request and the seam that runs one gh command
 * @param input.pr the open pull request to read
 * @param input.run the seam that runs one gh command
 */
function armedRead({ pr, run }: { pr: OpenPr; run: Run }): boolean {
  const node = JSON.parse(run(armedQueryArgs({ number: pr.number, repo: pr.repo })));
  if (node === null || typeof node !== "object") throw new Error("the arming read returned no pull request");
  return armedFromApi(node);
}

/**
 * WHEN THE PULL REQUEST BECAME APPROVED: the first APPROVED review after the last verdict that took the approval away (CHANGES_REQUESTED or DISMISSED), so a second approver
 * arriving later does not restart the clock and a re-approval after a refusal does. `until` ends the walk (the queue entry, for a merged pull request). `null` is "no approval
 * stands in what was read", which is not a time.
 * @param reviews the pull request's reviews as read, in any order
 * @param options the optional end of the walk
 * @param options.until the time in milliseconds after which a review is not read
 */
export function approvedSince(reviews: ReviewRead[] | null | undefined, { until = Infinity }: { until?: number } = {}): number | null {
  const dated = (reviews ?? []).map((review) => ({ state: String(review?.state ?? "").toUpperCase(), at: submittedOf(review) }))
    .filter(({ at }) => Number.isFinite(at) && at <= until)
    .sort((a, b) => a.at - b.at);
  let since: number | null = null;
  for (const { state, at } of dated) {
    if (state === "APPROVED") since ??= at;
    else if (state === "CHANGES_REQUESTED" || state === "DISMISSED") since = null;
  }
  return since;
}

/**
 * One repository's p90, `null`-valued with the reason when the read was refused: an unreadable window is unread and never a 0.
 * @param repo the repository whose merged pull requests are read
 * @param run the seam that runs one gh command
 */
export function readRepositoryP90(repo: string, run: Run): RepositoryP90 {
  try {
    return repositoryP90(repo, mergedNodesOf({ repo, run }));
  } catch (error) {
    return { repo, measured: 0, of: 0, p90Minutes: null, overTarget: null, why: String((error as Error)?.message ?? error).split("\n")[0].slice(0, 120) };
  }
}

function mergedNodesOf({ repo, run }: { repo: string; run: Run }): MergedPr[] {
  const nodes = mergedWindowOf({ repo, window: MERGED_READ, run });
  if (!Array.isArray(nodes)) throw new Error("the merged list is not a list");
  return nodes;
}

/**
 * PURE. The p90 of the newest {@link MERGED_WINDOW} merged pull requests of one repository, with how many of them could be measured.
 * @param repo the repository the pull requests belong to
 * @param merged the merged pull requests read for it, in any order
 */
export function repositoryP90(repo: string, merged: MergedPr[]): RepositoryP90 {
  const newest = [...merged].filter((pr) => Number.isFinite(Date.parse(String(pr.mergedAt ?? ""))))
    .sort((a, b) => Date.parse(String(b.mergedAt)) - Date.parse(String(a.mergedAt))).slice(0, MERGED_WINDOW);
  const minutes = newest.map(approvalToQueueMinutes).filter((value): value is number => value !== null);
  const p90Minutes = p90Of(minutes);
  return { repo, measured: minutes.length, of: newest.length, p90Minutes, overTarget: p90Minutes === null ? null : p90Minutes > P90_TARGET_MINUTES };
}

/**
 * PURE. Approval-to-queue of ONE merged pull request in minutes, or `null` when it cannot be measured: no queue entry (merged by hand, not through the queue), or no approval at
 * or before the first one. A negative interval is not a wait (auto-merge enabled, then approved, then queued by the platform at the approval), so it reads 0.
 * The clock STARTS at the approval and so includes a check that was still running at the approval: the row's figure is approval-to-queue, and says so in the comment.
 * @param pr the merged pull request
 */
export function approvalToQueueMinutes(pr: MergedPr): number | null {
  const entries = (pr.queuedAt ?? []).map((at) => Date.parse(String(at ?? ""))).filter(Number.isFinite);
  if (entries.length === 0) return null;
  const queued = Math.min(...entries);
  const approved = approvedSince(pr.reviews, { until: queued });
  return approved === null ? null : Math.max(0, (queued - approved) / MINUTE_MS);
}

/**
 * NEAREST-RANK p90 (the value at ceil(0.9 n) of the sorted list), so it is always a measured value and never an interpolated one; `null` for none.
 * @param values the minutes to take the p90 of
 */
export function p90Of(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(sorted.length * P90) - 1)];
}

/**
 * PURE. The listing for ONE approved pull request, or `null` when it is not one: inside the {@link UNQUEUED_MINUTES} (exactly that age included) or already armed. `armed` is
 * `null` for a read nobody could make, which is the caller's to say as unread and is never a listing. A draft is never read for arming, so it passes `false`.
 * @param input the approved pull request and the time it is read at
 * @param input.pr the open pull request
 * @param input.approvedAt when it was approved, in milliseconds
 * @param input.armed whether it is armed
 * @param input.now the current time in milliseconds
 */
export function listingOf({ pr, approvedAt, armed, now }: { pr: OpenPr; approvedAt: number; armed: boolean; now: number }): Unqueued | null {
  const waitingMs = now - approvedAt;
  if (!(waitingMs > UNQUEUED_MINUTES * MINUTE_MS) || armed) return null;
  const holders = holdersOf(labelNames(pr)).map((label) => label.slice("hold:".length));
  const reason: Reason = pr.isDraft === true ? "draft" : holders.length > 0 ? "hold" : failingCheck(pr) ? "failing check" : "not armed";
  return { repo: pr.repo, number: pr.number, title: pr.title ?? "", reason, holders, approvedAt, waitingMinutes: Math.floor(waitingMs / MINUTE_MS) };
}

/**
 * The comment: its first line is the KEY and the count, so the next day's streak is read from the row itself.
 * @param reading the day's reading
 */
export function renderReading(reading: Reading): string {
  const count = countOf(reading);
  const lines = [`${MARKER}${reading.day} count=${count} -->`,
    `### Approved pull requests left unqueued, ${reading.day} (UTC)`, "",
    `**${count === "unread" ? "Not known" : count} approved pull request${count === 1 ? "" : "s"} unarmed more than ${UNQUEUED_MINUTES} minutes after approval.**`];
  if (reading.listed.length > 0) lines.push(...listedRowLines(reading.listed));
  if (reading.unread.length > 0) lines.push("", `Not read, so not counted: ${reading.unread.map((row) => `${link(row)} (${cell(row.why)})`).join("; ")}.`);
  lines.push(...p90SectionLines(reading.p90));
  lines.push("", "_The clock runs from the approval to the first queue entry, so a check still running at the approval is in it. A merged pull request with no queue entry is not measured._",
    "_Read once a day by the work-gate tick (a11ign/agent-org#893); read-only, and a re-run edits this comment._");
  return lines.join("\n");
}

function listedRowLines(listed: Unqueued[]): string[] {
  return ["", "| Pull request | Waiting (min) | Reason |", "| --- | --- | --- |",
    ...listed.map((row) => `| ${link(row)} ${cell(row.title)} | ${row.waitingMinutes} | ${row.reason}${row.holders.length > 0 ? ` (${row.holders.join(", ")})` : ""} |`)];
}

function p90SectionLines(p90: RepositoryP90[]): string[] {
  return ["", `**p90 approval-to-queue, last ${MERGED_WINDOW} merged pull requests per repository, against a target of ${P90_TARGET_MINUTES} minutes or less:**`, "",
    "| Repository | p90 (min) | Measured | Against target |", "| --- | --- | --- | --- |",
    ...p90.map((row) => `| ${row.repo} | ${row.p90Minutes === null ? "unknown" : minutesText(row.p90Minutes)} | ${row.measured} of ${row.of} | ${
      row.overTarget === null ? `not read${row.why === undefined ? "" : ` (${cell(row.why)})`}` : row.overTarget ? "OVER" : "within"} |`)];
}

/**
 * `{ day, count }` of a comment body's first line, or `null` when it is not one of these. `count` is `null` for `unread`.
 * @param body the comment's text, whose first line is the key
 */
export function parseKey(body: string): { day: string; count: number | null } | null {
  const match = /^<!-- approved-unqueued: (\d{4}-\d{2}-\d{2}) count=(\d+|unread) -->/.exec(body);
  return match === null ? null : { day: match[1], count: match[2] === "unread" ? null : Number(match[2]) };
}

/**
 * PURE. THE INCIDENT: exactly when the run ending today REACHES {@link PERSIST_DAYS}, so one standing wait is one incident and not one a day. The ref cites each day's reading as
 * `<repo>#<row>@<day>=<count>`, and `recordFailures` skips a (class, ref) it holds, so a re-run of the same day appends nothing twice.
 * @param input the day, the counts and the repository
 * @param input.day the day the run ends on
 * @param input.counts the day-to-count map the row holds
 * @param input.repo the home repository
 */
export function incidentEvents({ day, counts, repo }: { day: string; counts: ReadonlyMap<string, number | null>; repo: string }): FailureEvent[] {
  if (streakEnding(day, counts) !== PERSIST_DAYS) return [];
  const cited = Array.from({ length: PERSIST_DAYS }, (_unused, at) => dayBefore(day, PERSIST_DAYS - 1 - at))
    .map((each) => `${repo}#${READING_ROW}@${each}=${counts.get(each)}`);
  return [{ classKey: APPROVED_UNQUEUED_KIND, ref: cited.join(",") }];
}

/**
 * PURE. How many CONSECUTIVE days, ending at `day`, have a count above 0, from the counts the row holds (`day -> count`, `null` for `unread`). A missing day or an `unread` one
 * ends the run, because a day that cannot be cited is not a reading and neither is it a 0.
 * @param day the last day of the run, as YYYY-MM-DD
 * @param counts the day-to-count map the row holds, `null` for unread
 */
export function streakEnding(day: string, counts: ReadonlyMap<string, number | null>): number {
  let streak = 0;
  for (let at = day; ; at = dayBefore(at, 1)) {
    if (!isStreakDay(counts.get(at))) return streak;
    streak += 1;
  }
}

function isStreakDay(count: number | null | undefined): boolean {
  return count !== undefined && count !== null && count !== 0;
}

/** The fields of an open pull request the reading classifies on: review state for the approval clock, the labels for a hold, the rollup for a failing check. */
const OPEN_FIELDS = "number,title,isDraft,labels,reviewDecision,reviews,statusCheckRollup";

/**
 * The manual run, `node src/pulls/approved-unqueued.ts [--refresh] [--dry-run]`: it reads the open list itself and goes through the gate's own runner, `defaultRun`, for the host's cache and the pool's accounting.
 */
async function main(): Promise<void> {
  refuseUnknownFlags(["--refresh", "--dry-run", "--repo="], { entry: import.meta.url, command: "node src/pulls/approved-unqueued.ts" });
  const { homeProjectDeclaration, stateEntryPath, defaultRun } = await loadRunDependencies();
  const declaration = homeProjectDeclaration();
  const repos = [...new Set(declaration.tracker.map((tracker) => tracker.repo))];
  const now = Date.now();
  const prs = openPullsAcross(repos, defaultRun);
  if (process.argv.includes("--dry-run")) return printDryRun({ prs, repos, now, run: defaultRun });
  const repo = flagValue(process.argv, "repo") ?? declaration.repo;
  const result = postApprovedUnqueued({ prs, repos, repo, now, run: defaultRun, logPath: stateEntryPath(FAILURE_LEDGER_FILE), refresh: process.argv.includes("--refresh") });
  process.stdout.write(`${JSON.stringify(result)}\n`);
}

async function loadRunDependencies() {
  const { homeProjectDeclaration } = await import("../project/project-config.ts");
  const { stateEntryPath } = await import("../host/host-config.ts");
  const { defaultRun } = await import("../work-gate/reads/read-memo-and-exit.ts");
  return { homeProjectDeclaration, stateEntryPath, defaultRun };
}

function openPullsAcross(repos: string[], run: Run): OpenPr[] {
  return repos.flatMap((each) => (openPullsOf({ repo: each, fields: OPEN_FIELDS, run }) as any[]).map((pr) => ({ ...pr, repo: each })));
}

function printDryRun({ prs, repos, now, run }: { prs: OpenPr[]; repos: string[]; now: number; run: Run }): void {
  process.stdout.write(`${renderReading(readReading({ prs, repos, now, run }))}\n`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  main().catch((error) => {
    process.stderr.write(`approved-unqueued: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
