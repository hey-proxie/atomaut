/**
 * The dead-claim check: an `in-progress` row that no open pull request, push or comment backs is a claim nobody is working.
 * It reads the facts from GitHub and git, and the decision on them (`claimsNobodyIsWorking`) is a pure function.
 */
import { CLAIM_LABEL } from "../claims/claim-labels.ts";
import { rows as hostRows } from "../plugins/rows.ts";
import { SESSION_PREFIX } from "../project/project-vocabulary.ts";
import { ghRun, trackerRepo, codeRepo, pullPages, listUntilShort, rowName } from "./tracker-walk.ts";
import type { LabelledIssue } from "./tracker-walk.ts";

type ClaimActivity = { hasOpenPr: Map<number, boolean>; lastPushMinutes: Map<number, number>; claimedMinutes: Map<number, number>; lastCommentMinutes?: Map<number, number>; };

export type StaleClaim = { number: number; title: string; sessions: string[]; minutes: number | null; claimedMinutesAgo: number | null; };

/**
 * The line names the criterion it applied, so a reader can tell a changed rule from a changed row. It is pure, so the string can be tested without spawning `gh`.
 * @param given the stale claim
 * @param given.number the row's issue number
 * @param given.title the row's title
 * @param given.sessions the `session:` labels that hold the row
 * @param given.minutes minutes since the newest push to the row's branch, or null when there is no branch
 */
export function formatDeadClaimLine({ number, title, sessions, minutes }: { number: number; title: string; sessions: string[]; minutes: number | null; }) {
  const held = sessions.length > 0 ? sessions.join(", ") : "nobody (no session label)";
  const age = minutes === null ? "no branch at all" : `last push ${minutes} min ago`;
  return `DEAD-CLAIM  ${rowName(number)} "${title}" -- held by ${held}, no open PR, ${age}, `
    + "no comment in the window -- none of `ceo`'s three legs (#723)\n";
}

/**
 * The facts `claimsNobodyIsWorking` needs, read from the real repository.
 * They are separated from the decision so the decision can be driven by fixtures: the live tracker is clean most of the time, so a check exercised only against it is one that has never been seen to fire.
 * The open pull requests are read through the checked walk, because an under-read here would release a claim that somebody is working.
 * Only a closing keyword counts as work in flight, not a passing mention of the row.
 * The claim's age comes from its label event, the only clock that separates not started from never started.
 * The newest comment's age counts, since comments come back oldest-first; the first comment would make every long-lived row read as dead.
 * @param numbers the row numbers to read
 * @param given the reads' seams, supplied by the caller
 * @param given.branchAgesOf reads the minutes since each row's newest branch push, from the branches' ages
 */
export function fetchClaimActivity(numbers: number[], { branchAgesOf }: { branchAgesOf: (numbers: number[]) => Map<number, number>; }): ClaimActivity {
  if (numbers.length === 0) {
    return { hasOpenPr: new Map<number, boolean>(), lastPushMinutes: new Map<number, number>(), claimedMinutes: new Map<number, number>(), lastCommentMinutes: new Map<number, number>() };
  }
  const hasOpenPr = openPrRowsOf(numbers);
  const lastPushMinutes = branchAgesOf(numbers);
  const claimedMinutes = minutesOfEach(numbers, claimMinuteOf);
  const lastCommentMinutes = minutesOfEach(numbers, commentMinuteOf);
  return { hasOpenPr, lastPushMinutes, claimedMinutes, lastCommentMinutes };
}

/**
 * The rows that an open pull request closes, read from the code repository's open pull requests.
 * @param numbers the row numbers to look for
 */
function openPrRowsOf(numbers: number[]): Map<number, boolean> {
  const hasOpenPr: Map<number, boolean> = new Map();
  const prs = listUntilShort({ what: "open PRs", repo: codeRepo(), list: pullPages({ state: "open", fields: ["number", "body", "headRefName"] }) });
  for (const rowNumber of numbers) {
    if (prs.some((pr) => new RegExp(`[Cc]loses:?\\s+#${rowNumber}(?![0-9])`).test(pr.body ?? ""))) {
      hasOpenPr.set(rowNumber, true);
    }
  }
  return hasOpenPr;
}

/**
 * The minutes each row's `minuteOf` reading gives, for the rows where it gives one.
 * @param numbers the row numbers to read
 * @param minuteOf reads one row's minutes, or null when it cannot
 */
function minutesOfEach(numbers: number[], minuteOf: (number: number) => number | null): Map<number, number> {
  const minutes: Map<number, number> = new Map();
  for (const rowNumber of numbers) {
    const minute = minuteOf(rowNumber);
    if (minute !== null) minutes.set(rowNumber, minute);
  }
  return minutes;
}

/**
 * Minutes since the row was claimed, or null when its timeline cannot be read: such a row is left absent, never assumed fresh.
 * @param number the row's issue number
 */
function claimMinuteOf(number: number): number | null {
  try {
    const at = hostRows().newestLabeledAtOf({ repo: trackerRepo(), number, label: CLAIM_LABEL, run: ghRun() });
    return at ? Math.floor((Date.now() - Date.parse(at)) / 60000) : null;
  } catch {
    return null;
  }
}

/**
 * Minutes since the row's newest comment, or null when its comments cannot be read: such a row is left absent, never assumed fresh.
 * @param number the row's issue number
 */
function commentMinuteOf(number: number): number | null {
  try {
    const at = hostRows().newestCommentAtOf({ repo: trackerRepo(), number, run: ghRun() });
    return at ? Math.floor((Date.now() - Date.parse(at)) / 60000) : null;
  } catch {
    return null;
  }
}

/**
 * Pure: which `in-progress` rows have no open pull request and no push behind them?
 * A claim says a session is working the row now, so it is checked: a claim nobody can falsify is only a decoration.
 * An open pull request is proof of work in flight, a recent push is work not yet in a pull request, and a recent comment is work that has produced no commit. A row is stale only when none of the three holds.
 * The claim's own age is the clock: a row claimed minutes ago has no branch because nobody has pushed yet, and a row claimed long ago has none because nobody started, so only the claim time tells them apart.
 * A comment counts as `ceo`'s release rule counts it, since a guard that disagrees with the rule trains its reader to overrule it. Every session posts as the same GitHub user, so any comment counts, not only the claimant's; the error is toward not releasing a claim, the safe direction for a release authority.
 * `behind` is not a signal: during a drain every merge puts every branch behind.
 * A comment is read after the push, so the reported minutes still describe the branch.
 * @param issues the rows to check, each with `number`, `title` and `labels`
 * @param activity the facts about each row, which travel together
 * @param activity.hasOpenPr whether each row has an open pull request
 * @param activity.lastPushMinutes minutes since each row's newest branch push
 * @param activity.claimedMinutes minutes since each row was claimed
 * @param activity.lastCommentMinutes minutes since each row's newest comment; optional, and absent reads as no comment seen, never as fresh
 * @param staleAfterMinutes how old a signal must be before it stops counting as live
 */
export function claimsNobodyIsWorking(issues: { number: number; title: string; labels: string[]; }[], activity: ClaimActivity, staleAfterMinutes: number = 240): StaleClaim[] {
  const stale: StaleClaim[] = [];
  for (const issue of issues) {
    const claim = staleClaimOf(issue, activity, staleAfterMinutes);
    if (claim !== null) stale.push(claim);
  }
  return stale;
}

/**
 * The claim of one row when it is stale, or null when it is not a claim or a signal of work is live.
 * @param issue the row, with its `number`, `title` and `labels`
 * @param activity the facts about each row, which travel together
 * @param staleAfterMinutes how old a signal must be before it stops counting as live
 */
function staleClaimOf(issue: LabelledIssue, activity: ClaimActivity, staleAfterMinutes: number): StaleClaim | null {
  if (!issue.labels.includes(CLAIM_LABEL)) return null;
  if (isClaimStillWorked(issue.number, activity, staleAfterMinutes)) return null;
  return { number: issue.number, title: issue.title,
    sessions: issue.labels.filter((label) => label.startsWith(SESSION_PREFIX)),
    minutes: activity.lastPushMinutes.get(issue.number) ?? null, claimedMinutesAgo: activity.claimedMinutes.get(issue.number) ?? null };
}

/**
 * Whether one of the three signals of work (an open pull request, a recent claim, a recent push or comment) is still live for the row.
 * @param number the row's issue number
 * @param activity the facts about each row, which travel together
 * @param staleAfterMinutes how old a signal must be before it stops counting as live
 */
function isClaimStillWorked(number: number, activity: ClaimActivity, staleAfterMinutes: number): boolean {
  const { hasOpenPr, lastPushMinutes, claimedMinutes, lastCommentMinutes } = activity;
  if (hasOpenPr.get(number)) return true;
  const claimAge = claimedMinutes.get(number);
  if (claimAge !== undefined && claimAge < staleAfterMinutes) return true;
  const age = lastPushMinutes.get(number);
  if (age !== undefined && age < staleAfterMinutes) return true;
  const commentAge = lastCommentMinutes?.get(number);
  return commentAge !== undefined && commentAge < staleAfterMinutes;
}
