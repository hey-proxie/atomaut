/**
 * The reading of one day over the approved open pull requests: which have stood unarmed too long, why, and which could not be read.
 */

import { UNQUEUED_MINUTES } from "../../org-health/org-health.ts";
import { openPullsOf, reviewsOf } from "../../ticket-port/approved-unqueued-reads.ts";
import type { ArmedReadInput, ListedPr, ListingInput, OpenPr, Reading, ReadingInput, ReadOnePr, Run, Unqueued, Unread } from "../approved-unqueued.types.ts";
import { armedFromApi, armedQueryArguments } from "../pr-state/pr-armed-state.ts";
import { holdersOf } from "../pr-state/pr-hold-state.ts";
import { isBrokenRed } from "../pr-state/red-pr.ts";
import { approvedSince, MINUTE_MS, readRepositoryP90 } from "./approval-to-queue.ts";
import { utcDay } from "./persistence.ts";

export const REASONS = Object.freeze(["draft", "hold", "failing check", "not armed"] as const);

export type Reason = (typeof REASONS)[number];

const labelNames = (pr: OpenPr): string[] => (pr.labels ?? []).map((label) => (typeof label === "string" ? label : String(label?.name ?? "")));

/**
 * Whether a check has FAILED on the newest run of its name and nothing excuses it: `red-pr.ts`'s one decider (#2956), so a hold's own deliberate red is the hold's and a
 * superseded failed run is not a failure. Pending and skipped are not red.
 * @param pr the open pull request whose checks are read
 */
export const isFailingCheck = (pr: Pick<OpenPr, "labels" | "statusCheckRollup">): boolean => isBrokenRed(pr);

/** The fields of an open pull request the reading classifies on: review state for the approval clock, the labels for a hold, the rollup for a failing check. */
const OPEN_FIELDS = "number,title,isDraft,labels,reviewDecision,reviews,statusCheckRollup";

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
export function readReading({ prs, repos, now, run }: ReadingInput): Reading {
  const listed: Unqueued[] = [];
  const unread: Unread[] = [];
  const approved = prs.filter((candidate) => repos.includes(candidate.repo) && candidate.reviewDecision === "APPROVED");
  for (const pr of approved) {
    readOnePr({ pr, now, run, listed, unread });
  }
  listed.sort((a, b) => b.waitingMinutes - a.waitingMinutes);
  return { day: utcDay(now), listed, unread, p90: repos.map((repository) => readRepositoryP90(repository, run)) };
}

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
    unread.push({ repo: pr.repo, number: pr.number, why: String((error as Error)?.message ?? error).split("\n", 1)[0].slice(0, 120) });
  }
}

function readCandidate({ pr, now, run, listed, unread }: ReadOnePr): void {
  const reviews = Array.isArray(pr.reviews) ? pr.reviews : reviewsOf({ repo: pr.repo, number: pr.number, run });
  const approvedAt = approvedSince(reviews);
  if (approvedAt === null) { unread.push({ repo: pr.repo, number: pr.number, why: "no approving review in what was read" }); return; }
  if (!(now - approvedAt > UNQUEUED_MINUTES * MINUTE_MS)) return;
  const isArmed = pr.isDraft !== true && isArmedRead({ pr, run });
  const row = listingOf({ pr, approvedAt, armed: isArmed, now }); if (row !== null) listed.push(row);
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
export function listingOf({ pr, approvedAt, armed, now }: ListingInput): Unqueued | null {
  const waitingMs = now - approvedAt;
  if (armed || !(waitingMs > UNQUEUED_MINUTES * MINUTE_MS)) return null;
  const holders = holdersOf(labelNames(pr)).map((label) => label.slice("hold:".length));
  const reason = reasonOf(pr, holders);
  return { repo: pr.repo, number: pr.number, title: pr.title ?? "", reason, holders, approvedAt, waitingMinutes: Math.floor(waitingMs / MINUTE_MS) };
}

/**
 * Why an approved, unarmed pull request is listed: it is a draft, it is held, its check failed, or it is simply not armed.
 * @param pr the approved open pull request
 * @param holders the holders named by its hold labels
 */
function reasonOf(pr: OpenPr, holders: string[]): Reason {
  if (pr.isDraft === true) return "draft";
  if (holders.length > 0) return "hold";
  return isFailingCheck(pr) ? "failing check" : "not armed";
}

/**
 * Armed is a pull request with auto-merge enabled or a queue entry, by `pr-armed-state.ts`'s definition, which is imported: a second spelling of that rule is how that file's header records three rows going wrong.
 * @param input the open pull request and the seam that runs one gh command
 * @param input.pr the open pull request to read
 * @param input.run the seam that runs one gh command
 */
function isArmedRead({ pr, run }: ArmedReadInput): boolean {
  const node = JSON.parse(run(armedQueryArguments({ number: pr.number, repo: pr.repo })));
  if (node === null || typeof node !== "object") throw new Error("the arming read returned no pull request");
  return armedFromApi(node);
}

export function openPullsAcross(repos: string[], run: Run): OpenPr[] {
  return repos.flatMap((each) => (openPullsOf({ repo: each, fields: OPEN_FIELDS, run }) as ListedPr[]).map((pr) => ({ ...pr, repo: each })));
}
