/**
 * Decides whether a claim may go past the rows and holders already taken (the B4 yield), and the reason it gives when it may not.
 */
import { REPO } from "../project/project-identity.ts";
import { readChairmanPriority, EMERGENCY_PRIORITY_LABEL, readEmergencyPriority, readEmergencyPriorityOption } from "../work-gate/causes/rows-offer.ts";
import { CHAIRMAN_PRIORITY_LABEL } from "../work-gate/vocabulary.ts";
import { lookup } from "../merge-guard/lookups.ts";
import { inBuildReason, lookupHeldRows } from "./own-pr-health-rule.ts";
import { blockedByEdgeReason, lookupBlockedByEdge } from "./blocked-by-edge-rule.ts";
import { claimedRegionOverlapReason, fileOverlapReason, lookupClaimedRegions, lookupMyRegionFiles, lookupOpenPrFiles } from "./file-overlap-rule.ts";
import { readRowsByLabel } from "../ticket-port/rows-by-label.ts";
import { sweepFreezeAtClaim } from "../readings/sweep-window.ts";
import type { RowsRun } from "../plugins/contracts/code-host-rows.ts";
import { claimGh } from "./claim-runners-and-vocabulary.ts";

/**
 * Whether `mySession` may start a new row right now, with the row's own `blockedBy` edge, B2 and B4 composed. `null` means proceed; a string is the refusal reason.
 * All three checks fail open on a lookup failure, unlike `decideClaim`, because that rule protects a verdict about who holds a row while this one protects a session's ability to claim anything at all. A convenience guard that blocks all work on a lookup failure gets bypassed and then never consulted again, which is worse than the rare miss it would catch.
 * @param issueNumber the row about to be claimed
 * @param mySession the session asking
 * @param deps the reads the check makes
 * @param deps.ghRun the run the reads are handed; the code host's own when absent
 * @param deps.repo the tracker the row lives in, the first one by default
 * @param deps.repos the code repositories B4 reads, every one the project declares when absent
 * @param deps.adoptedBranch the branch `--adopt` is re-stamping, so the open pull request from it is the row's own work under B4 even if it declares `Closes: none`
 */
export function sessionEligibilityReason(issueNumber: number, mySession: string, deps: {
    ghRun?: RowsRun; repo?: string; repos?: readonly { key: string; repo: string; }[]; adoptedBranch?: string;
} = {}): string | null {
  return sessionEligibility(issueNumber, mySession, deps).reason;
}

/** A holder a priority row was let past. `repo` is set for a pull request in a repository other than the first. */
export type WalkedPast = { kind: "row" | "pr"; number: number; repo?: string; };

/**
 * The verdict of {@link sessionEligibilityReason}, and the holders a priority row was let past, so the claim can say whose rebase it has ordered. `walked` is empty for every row that is not a verified priority row and for every claim that overlapped nothing. `emergency` is the incident a `priority:emergency` yield was for, and `null` for a chairman's yield and for a refusal.
 * B2 asks whether a row is in build, not whether a pull request is open, and an inconclusive lookup returns no refusal: a failed lookup must never invent a block any more than a clearance.
 * The row being claimed may itself carry an open `blockedBy` edge, checked before B4's file-overlap round trip, because a row that should not be claimed at all needs no comparison against anyone's pull request.
 * @param issueNumber the row being claimed
 * @param mySession the session asking
 * @param deps the reads and the tracker they are about
 * @param deps.ghRun the run the reads are handed
 * @param deps.repo the tracker the row lives in
 * @param deps.repos the code repositories B4 reads
 * @param deps.adoptedBranch the branch `--adopt` is re-stamping
 */
export function sessionEligibility(issueNumber: number, mySession: string, { ghRun = claimGh, repo = REPO, repos, adoptedBranch }: {
    ghRun?: RowsRun; repo?: string; repos?: readonly { key: string; repo: string; }[]; adoptedBranch?: string;
} = {}): YieldVerdict {
  const held = heldBeforeB4(issueNumber, mySession, { run: ghRun, repo });
  if (held) return { reason: held, walked: [], emergency: null };
  const ask: B4Ask = { myFiles: lookupMyRegionFiles(issueNumber, { run: ghRun, repo }),
    otherPrFiles: lookupOpenPrFiles({ run: ghRun, trackerRepo: repo, repos }), issueNumber, adoptedBranch, run: ghRun, repo, repos };
  const refusal = b4Refusal(ask);
  return refusal === null ? { reason: null, walked: [], emergency: null } : chairmanYield(ask, refusal);
}

function heldBeforeB4(issueNumber: number, mySession: string, { run, repo }: { run: RowsRun; repo: string; }): string | null {
  const heldRows = lookupHeldRows(mySession, issueNumber, { run, repo });
  const inBuild = heldRows === null ? null : inBuildReason(heldRows, Date.now(), { repo });
  if (inBuild) return inBuild;
  const blockedRow = lookupBlockedByEdge(issueNumber, { run, repo });
  return blockedByEdgeReason(blockedRow, repo === REPO ? {} : { repo });
}

/** A B4 verdict and the holders a priority row was let past. `emergency` is the incident its `priority:emergency` yield was for, else `null`. */
export type YieldVerdict = { reason: string | null; walked: WalkedPast[]; emergency: string | null; };

export type ClaimedRows = { number: number; files: string[]; blockedBy: number[]; }[];

/**
 * The inputs of B4's halves. `made` is set for `check`, which asks the same questions of the reads it already made and writes nothing; the claim reads its own.
 */
export type B4Ask = {
  myFiles: string[] | null; otherPrFiles: Parameters<typeof fileOverlapReason>[1] | null; issueNumber: number; adoptedBranch?: string;
  run: (args: string[]) => string; repo: string; repos?: readonly { key: string; repo: string; }[];
  made?: { claimed: ClaimedRows | null; sweepFreeze: (myFiles: string[]) => string | null; chairmanRows: () => ReadonlySet<number> | null;
    emergencyRows: () => ReadonlyMap<number, string> | null; };
};

/**
 * The rows a listed pull request declares it closes. `closes` may carry a bare number, as the hand-run fixtures write it.
 * @param pr a listed pull request
 * @param pr.closes the rows the pull request says it closes
 */
export const closedByPr = (pr: { closes?: number[] | number | null; }): number[] => (Array.isArray(pr.closes) ? pr.closes : Number.isInteger(pr.closes) ? [Number(pr.closes)] : []);

/**
 * B4's two halves over every holder, or, with `only` (#4793), over the holders that are those rows' own: a pull request declaring `Closes` on one, a claimed row that is one.
 * The comparison, its exclusions and its refusals are the same code with or without `only`, so the holders that remain are the gate's own verdict and not a second reading of it.
 * The row's own pull request is not a competitor for its files: without the row's number, B4 would refuse a row whose pull request was opened before its claim.
 * @param ask the row's files, the open pull requests and the claimed rows B4 compares them with
 * @param only the holders to compare with, when not all of them
 */
export function b4Refusal(ask: B4Ask, only?: ReadonlySet<number>): string | null {
  const { myFiles, otherPrFiles, issueNumber } = ask;
  if (myFiles === null) return null;
  const prs = otherPrFiles === null || only === undefined ? otherPrFiles : otherPrFiles.filter((pr) => closedByPr(pr).some((n) => only.has(n)));
  const overlap = prs === null ? null : openPrOverlap(myFiles, prs, { ask, only });
  if (overlap) return overlap;
  return claimedRegionsReason(myFiles, { issueNumber, openPrs: prs ?? [], run: ask.run, repo: ask.repo, repos: ask.repos, only, made: ask.made });
}

function openPrOverlap(myFiles: string[], prs: NonNullable<B4Ask["otherPrFiles"]>, { ask, only }: { ask: B4Ask; only?: ReadonlySet<number>; }) {
  const { reason, emptyOtherPrs } = fileOverlapReason(myFiles, prs, { rowNumber: ask.issueNumber, adoptedBranch: ask.adoptedBranch });
  if (only === undefined && ask.made === undefined) warnOfEmptyPrs(emptyOtherPrs);
  return reason;
}

function warnOfEmptyPrs(emptyOtherPrs: (number | string)[]) {
  for (const prNumber of emptyOtherPrs) {
    process.stderr.write(`row-claim: ${prLabel(prNumber)} is open and reports ZERO changed files -- not folded `
      + "into \"no overlap\", just nothing to compare against right now. Worth a look if that surprises "
      + "you (B4, #462).\n");
  }
}

/**
 * Only a B4 refusal is relaxed, and only for a row the chairman labelled, so a label somebody else added buys nothing and an unreadable history fails closed to the refusal.
 * Two chairman rows still exclude each other, because B4 is asked again over the chairman holders alone, and the offer and the claim must give one answer for one set of inputs.
 * @param ask the reads the B4 verdict was made from
 * @param refusal the refusal B4 gave
 */
export function chairmanYield(ask: B4Ask, refusal: string): YieldVerdict {
  const verdict = chairmanYieldVerdict(ask, refusal);
  if (verdict.reason === null) {
    const by = verdict.emergency === null ? "a chairman row, so B4 yields (#4793)" : `an emergency row for ${verdict.emergency}, so B4 yields (#989)`;
    process.stderr.write(`row-claim: #${ask.issueNumber} is ${by}: claiming over ${walkedNames(verdict.walked)}. They rebase onto it when it lands.\n`);
  }
  return verdict;
}

/**
 * The decision, shared by the claim and `check`, of what happens to a B4 refusal: both call this, so the two cannot be taught different rules for whose a row is.
 * A priority row is one the chairman labelled `priority:chairman` or one whose `priority:emergency` the gate honours; the two are read as one set, so two priority rows still exclude each other.
 * @param ask the reads the B4 verdict was made from
 * @param refusal the refusal B4 gave
 */
export function chairmanYieldVerdict(ask: B4Ask, refusal: string): YieldVerdict {
  const chairmanRows = ask.made === undefined ? lookupChairmanRows({ run: ask.run, repo: ask.repo }) : ask.made.chairmanRows();
  const emergencyRows = ask.made === undefined ? lookupEmergencyRows({ run: ask.run, repo: ask.repo }) : ask.made.emergencyRows();
  const priority = new Set<number>([...(chairmanRows ?? []), ...(emergencyRows?.keys() ?? [])]);
  if (!priority.has(ask.issueNumber)) return { reason: refusal, walked: [], emergency: null };
  const remaining = b4Refusal(ask, priority);
  if (remaining !== null) return { reason: remaining, walked: [], emergency: null };
  return { reason: null, walked: holdersWalkedPast(ask), emergency: emergencyRows?.get(ask.issueNumber) ?? null };
}

/**
 * Every holder that would have refused this row alone: the claimed rows and the pull requests, in the order B4's halves are read.
 * Each holder is judged beside the asker alone, so the "lower number proceeds" rule sees the same two rows it saw.
 * @param ask the reads the B4 verdict was made from
 */
export function holdersWalkedPast(ask: B4Ask): WalkedPast[] {
  const { myFiles, otherPrFiles, issueNumber, adoptedBranch } = ask;
  if (myFiles === null) return [];
  const openPrs = otherPrFiles ?? [];
  const prs = openPrs.filter((pr) => fileOverlapReason(myFiles, [pr], { rowNumber: issueNumber, adoptedBranch }).reason !== null)
    .map((pr): WalkedPast => ({ kind: "pr", number: pr.number, ...(pr.repo === undefined ? {} : { repo: pr.repo }) }));
  const claimed = (ask.made === undefined ? lookupClaimedRegions({ run: ask.run, repo: ask.repo }) : ask.made.claimed) ?? [];
  const rows = claimed.filter((holder) => holder.number !== issueNumber
    && claimedRegionsVerdict(myFiles, claimed.filter((row) => row.number === holder.number || row.number === issueNumber), { issueNumber, openPrs }) !== null)
    .map((holder): WalkedPast => ({ kind: "row", number: holder.number }));
  return [...rows, ...prs];
}

export const walkedNames = (walked: WalkedPast[]): string => walked
  .map((holder) => (holder.kind === "row" ? `row #${holder.number}` : `pull request #${holder.number}${holder.repo === undefined ? "" : ` in ${holder.repo}`}`)).join(", ");

/**
 * The open rows the chairman labelled `priority:chairman`, or `null` when that could not be read, which every caller reads as not a chairman row.
 * It is the gate's `readChairmanPriority` over the tracker's own list, so the claim and the offer read whose a row is the same way and cannot disagree.
 * It is asked only after B4 has refused, so a claim that overlaps nothing pays nothing for it. A list that cannot be held whole throws, since a chairman row missing from it would read as not the chairman's.
 * `gh` fills the `{owner}/{repo}` placeholder of the events path from the directory it runs in, which may be another repository, so the placeholder is filled here.
 * @param given the run the reads are handed and the tracker they are about
 * @param given.run the function that runs `gh`
 * @param given.repo the tracker to read
 */
export function lookupChairmanRows({ run, repo }: { run: (args: string[]) => string; repo: string; }): ReadonlySet<number> | null {
  return lookup(() => {
    const listed = readRowsByLabel({ label: CHAIRMAN_PRIORITY_LABEL, state: "OPEN", select: "number labels(first:50){nodes{name}}", run, repo })
      .map((row) => ({ number: Number(row.number), labels: (row.labels?.nodes ?? []).map((label: { name: string; }) => ({ name: String(label.name) })) }));
    const inThisTracker = (args: string[]) => run(args.map((arg) => arg.replace("repos/{owner}/{repo}/", `repos/${repo}/`)));
    return readChairmanPriority(listed, inThisTracker).chairmanRows;
  });
}

/**
 * The rows whose `priority:emergency` the gate honours this tick, each with the incident it fixes, or `null` when the labelled rows could not be listed, which every caller reads as not honoured.
 * It is the gate's `readEmergencyPriority` over the tracker's own list, so the claim and the offer cannot disagree.
 * `readEmergencyPriority` reads `repos/{owner}/{repo}/...` from the directory `gh` runs in, so the placeholder is filled here, as for {@link lookupChairmanRows}.
 * @param given the run the reads are handed and the tracker they are about
 * @param given.run the function that runs `gh`
 * @param given.repo the tracker to read
 */
export function lookupEmergencyRows({ run, repo }: { run: (args: string[]) => string; repo: string; }): ReadonlyMap<number, string> | null {
  const option = readEmergencyPriorityOption();
  if (!option.enabled) return new Map();
  return lookup(() => {
    const listed = readRowsByLabel({ label: EMERGENCY_PRIORITY_LABEL, state: "OPEN", select: "number body labels(first:50){nodes{name}}", run, repo })
      .map((row) => ({ number: Number(row.number), body: String(row.body ?? ""), labels: (row.labels?.nodes ?? []).map((label: { name: string; }) => ({ name: String(label.name) })) }));
    const inThisTracker = (args: string[]) => run(args.map((arg) => arg.replace("repos/{owner}/{repo}/", `repos/${repo}/`)));
    return new Map(readEmergencyPriority(listed, option, inThisTracker).honoured.map((honoured) => [honoured.number, honoured.incident] as const));
  });
}

/**
 * B4's second half at the claim: this row's Region against the Regions of the rows already `in-progress`, which hold files from their claim and have no open pull request until their first push.
 * A failed read refuses, naming itself inconclusive, because this comparison is the only thing between two claims and one file for the whole claim-to-first-push window; "could not read who holds what" must not pass as "nobody does".
 * A declared sweep freezes its whole Region for its window, pull request or none, and `check` reads the same freeze without writing.
 * @param myFiles the row's Region files
 * @param where the row and the reads the comparison is made with
 * @param where.issueNumber the row being claimed
 * @param where.openPrs the open pull requests the pull-request comparison was given
 * @param where.run the function that runs `gh`
 * @param where.repo the tracker the row lives in
 * @param where.repos the code repositories B4 reads
 * @param where.only the chairman holders alone, for a chairman row's yield, with the asker itself
 * @param where.made the reads `check` already made, when `check` is asking
 */
export function claimedRegionsReason(myFiles: string[], { issueNumber, openPrs, run, repo, repos, only, made }: { issueNumber: number; openPrs: { closes?: number[] | number | null; }[]; run: (args: string[]) => string; repo: string; repos?: readonly { key: string; repo: string; }[]; only?: ReadonlySet<number>; made?: B4Ask["made"]; }): string | null {
  if (myFiles.length === 0) return null;
  const claimed = made === undefined ? lookupClaimedRegions({ run, repo }) : made.claimed;
  if (claimed === null) return claimedRowsUnread("retry the claim (the gate offers the row again by itself).");
  const frozen = made === undefined ? sweepFreezeAtClaim({ myFiles, issueNumber, reads: { run, repo, ...(repos === undefined ? {} : { repos }) } }) : made.sweepFreeze(myFiles);
  if (frozen) return frozen;
  const holders = only === undefined ? claimed : claimed.filter((row) => only.has(row.number) || row.number === issueNumber);
  return claimedRegionsVerdict(myFiles, holders, { issueNumber, openPrs });
}

/** @param then what happens next, which differs between the claim and `check` */
export const claimedRowsUnread = (then: string): string => "B4 COULD NOT BE ASKED which rows are already claimed: that list could not be read, so this row's "
  + `Region cannot be compared with theirs. INCONCLUSIVE, not clear -- ${then}`;

/**
 * The verdict over a read that succeeded, shared by the claim and `check` so the prediction is the refusal.
 * A row already claimed yields only to the claimed rows with a lower number, because two rows dispatched before either claimed would otherwise refuse each other forever; a row not yet claimed yields to every one.
 * @param myFiles the row's Region files
 * @param claimed every `in-progress` row with a Region, the asker's included
 * @param where the row being asked about and the open pull requests
 * @param where.issueNumber the row being asked about
 * @param where.openPrs the open pull requests
 */
export function claimedRegionsVerdict(myFiles: string[], claimed: { number: number; files: string[]; blockedBy: number[]; }[], { issueNumber, openPrs }: { issueNumber: number; openPrs: { closes?: number[] | number | null; }[]; }): string | null {
  const alreadyClaimed = claimed.some((row) => row.number === issueNumber);
  const competitors = alreadyClaimed ? claimed.filter((row) => row.number < issueNumber) : claimed;
  const edges = new Map(claimed.map((row) => [row.number, row.blockedBy]));
  const blockersOf = (n: number) => edges.get(n) ?? null;
  return claimedRegionOverlapReason(myFiles, competitors, { rowNumber: issueNumber, blockersOf, openPrs });
}

/**
 * A pull request is named by its number for the first repository, and by `owner/repo#n` for another, because two repositories both have a #7.
 * @param pr the number, or the spelled name for another repository
 */
export function prLabel(pr: number | string): string {
  return typeof pr === "number" ? `#${pr}` : pr;
}
