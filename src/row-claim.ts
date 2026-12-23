// @ts-check
// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: check, claim, or decline a tracker row by reading its labels, the record, never git history
/**
 * Imports are relative, never a package specifier: this file is reachable from a pre-install entry where a dist build may be missing.
 * `CLAIM_LABEL` and `STARTED_LABEL` are imported and then exported in two statements, because the local names are needed and a bare `export ... from` creates none.
 * The claim scope and the claim-record leaves live in their own files, because the tick cannot import this file.
 * The entry guard compares `fileURLToPath` values, not `.pathname`, since a pathname is percent-encoded and a path with a space would never match.
 */
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { existsSync, realpathSync, readFileSync, writeFileSync, renameSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { refuseUnknownFlags } from "./lib/cli-flags.ts";
import { REPO } from "./project-identity.ts";
import { homeProjectDeclaration, PROJECT_DECLARATION_PATH } from "./project-config.ts";
import { READY_LABEL, WAS_READY_LABEL } from "./ready-label-audit.ts";
import { gitCommonDir, appendJsonl, testsFirstOf, readTestsFirstFlag } from "./merge-guard.ts";
import { withBoardSnapshot, PROJECT_OWNER, PROJECT_NUMBER } from "./board-snapshot.ts";
import { runnerReason, laneReason, drainReason, oneRowReason } from "./row-claim/runner-rule.ts";
import { readStandIns, type LaneStandIn } from "./row-claim/lane-stand-in.ts";
import { activeDrain } from "./wake/release-line-and-seats.ts";
import { sparePathsFrom } from "./wake/session-endings.ts";
import { ledgerPathFrom } from "./wake/seat-reset.ts";
import { isSpareRole } from "./wake/merge-queue-wait.ts";
import { isPersistentRole, readSpareRegistry } from "./wake/fyi-delivery-and-limits.ts";
import { readWaitRef } from "./work-gate/org-health.ts";
import { readWithFirstWaveTogether, runBatch } from "./work-gate/reads/read-memo-and-exit.ts";
import { readChairmanPriority, EMERGENCY_PRIORITY_LABEL, readEmergencyPriority, readEmergencyPriorityOption } from "./work-gate/causes/rows-offer.ts";
import { CHAIRMAN_PRIORITY_LABEL } from "./work-gate/vocabulary.ts";
import { lookup } from "./merge-guard/lookups.ts";
import { readJsonObject, cloneOfKey, unmetWaitingFor } from "./claim-stall/stall-causes-and-claim-readings.ts";
import { writeJsonObject } from "./claims/claim-stall.ts";
import { inBuildReason, lookupHeldRows, lookupOtherHeldIssues } from "./row-claim/own-pr-health-rule.ts";
import { resolveBlockedByOverride, blockedByExceptionNote } from "./row-claim/blocked-by-rule.ts";
import { blockedByEdgeReason, lookupBlockedByEdge } from "./row-claim/blocked-by-edge-rule.ts";
import { claimedRegionOverlapReason, fileOverlapReason, lookupClaimedRegions, lookupMyRegionFiles, lookupOpenPrFiles } from "./row-claim/file-overlap-rule.ts";
import { isRowsByLabelRead, readRowsByLabel } from "./ticket-port/rows-by-label.ts";
import { readSweepWindows, recordOverrunRefusal, sweepFreezeAtClaim, sweepFreezeOf, type SweepRow } from "./sweep-window.ts";
import { templateFieldsReason, lookupIssueBody } from "./row-claim/template-fields-rule.ts";
import { scopeHash, claimedScopeOf, CLAIM_RECORD_SCOPE } from "./claims/claim-scope.ts";
import { REPOSITORY as INSTALLED_RULE_REPOSITORY, staleRuleReason } from "./row-claim/stale-rule-guard.ts";
import { stateEntryPath } from "./host-config.ts";
import { CLAIM_GUARD_HELD_KIND, CLAIM_REFUSED_KIND, FAILURE_LEDGER_FILE, recordFailure } from "./failure-ledger.ts";
import { LS_REMOTE_ARGS, branchesForRow } from "./row-claim/row-branch-rule.ts";
import { sandboxGitEnv } from "./lib/git-env.ts";
import { pnpmCliInvocation } from "./lib/npm-cli-executable.ts";
import { primaryWorktreeOf } from "./lib/worktree-git.ts";
import { unverifiedRecords } from "./lib/worktree-records.ts";
import { claimRefusal, recordRemoval } from "./worktree-removal.ts";

/** What the worktree-removal log names as the asker for this file's two removers. */
const CALLER = "row-claim.ts";
import { CLAIM_LABEL, STARTED_LABEL, CLAIM_RECORD_MARKER, STATE_LABELS, stateLabelFindings } from "./claims/claim-labels.ts";
import { BLOCKED_LABEL, BACKLOG_LABEL, ANSWER_PREFIX, SESSION_PREFIX } from "./project-vocabulary.ts";
import { worktreeOwner, stampWorktree, OWNER_FILE } from "./worktree-owner.ts";
import { launchGate } from "./board-snapshot-scope.ts";
import { assertNoLeakInArgv } from "./lib/leak-patterns.ts";
import { rows } from "./plugins/rows.ts";
import { PluginActivationRefusal } from "./plugins/code-host-slot.ts";
import type { CodeHostRows, RowsRun } from "./plugins/contracts/code-host-rows.ts";

export { CLAIM_LABEL, STARTED_LABEL };
/** `decline --answer=<session>` adds `answer:<session>`, the label `waiting-condition.ts` reads as "that session owes an answer". */
const ANSWER_LABEL_PREFIX = ANSWER_PREFIX;

/** A claim records the branch it works on, so a portable row can be told from a held one before anyone offers to take it. */
const BRANCH_LABEL_PREFIX = "branch:";
/** Recording the path lets releasing the claim remove that directory automatically, because only the releasing session knows it is done with it. */
const WORKTREE_LABEL_PREFIX = "worktree:";

/**
 * The claim record is a comment, not a label: GitHub caps a label name at 50 characters, and a worktree path does not fit.
 * A comment is append-only, so two writers cannot clobber each other, which a rewritten row body could let them do.
 */
const CLAIM_RECORD_BRANCH = "Claimed-branch:";
const CLAIM_RECORD_WORKTREE = "Claimed-worktree:";
/** A claim that names no git object, such as a host act or a hand-claim, is still a claim: the stall check reads it by the clock and never releases it. */
const CLAIM_RECORD_NOTHING = "Claimed-nothing:";
const NOTHING_REASON = "the claim named no branch and no worktree";
export { scopeHash };

type IssueClaim = { number: number, title: string, labels: string[], state?: "OPEN" | "CLOSED" };

/**
 * Every spawn scrubs the `GIT_*` variables, because `git worktree remove` destroys a directory and an inherited `GIT_DIR` once redirected a spawned call onto the wrong repository.
 * @param cmd the program to run
 * @param args its argument list
 */
const defaultRun: (cmd: string, args: string[]) => string = (cmd, args): string => {
  assertNoLeakInArgv(cmd, args);
  return execFileSync(cmd, args, { encoding: "utf8", env: sandboxGitEnv() });
};

/** The leak guard judges the argument list of this command and no other: the tracker's CLI, which the code host starts. */
const CODE_HOST_COMMAND = "gh";

/**
 * Every GitHub call of a claim is a named operation of the code host's rows, and this is the run the claim hands each.
 * @param args the argument list of one `gh` call
 */
export const claimGh: RowsRun = (args) => {
  assertNoLeakInArgv(CODE_HOST_COMMAND, args);
  return rows().ownRunWithin(CLAIM_CALL_MS, { withoutGitEnv: true })(args);
};

/**
 * The longest a claim waits for one `gh` call. Ten minutes is the bound the claim's batch and the gate's slowest call already allow; a call that never returns becomes a refusal.
 */
export const CLAIM_CALL_MS = 600_000;

/** The words a claim in a tracker that declares no board says instead of a move, and `runDispatchOrClaim` reads them back to print the line. */
export const NO_BOARD_DECLARED = "no board declared for tracker";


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
type WalkedPast = { kind: "row" | "pr"; number: number; repo?: string; };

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
  const refused = (reason: string): YieldVerdict => ({ reason, walked: [], emergency: null });

  const heldRows = lookupHeldRows(mySession, issueNumber, { run: ghRun, repo });
  const inBuild = heldRows === null ? null : inBuildReason(heldRows, Date.now(), { repo });
  if (inBuild) return refused(inBuild);

  const blockedRow = lookupBlockedByEdge(issueNumber, { run: ghRun, repo });
  const blocked = blockedByEdgeReason(blockedRow, repo === REPO ? {} : { repo });
  if (blocked) return refused(blocked);

  const ask: B4Ask = { myFiles: lookupMyRegionFiles(issueNumber, { run: ghRun, repo }),
    otherPrFiles: lookupOpenPrFiles({ run: ghRun, trackerRepo: repo, repos }), issueNumber, adoptedBranch, run: ghRun, repo, repos };
  const refusal = b4Refusal(ask);
  return refusal === null ? { reason: null, walked: [], emergency: null } : chairmanYield(ask, refusal);
}

/** A B4 verdict and the holders a priority row was let past. `emergency` is the incident its `priority:emergency` yield was for, else `null`. */
type YieldVerdict = { reason: string | null; walked: WalkedPast[]; emergency: string | null; };

type ClaimedRows = { number: number; files: string[]; blockedBy: number[]; }[];

/**
 * The inputs of B4's halves. `made` is set for `check`, which asks the same questions of the reads it already made and writes nothing; the claim reads its own.
 */
type B4Ask = {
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
const closedByPr = (pr: { closes?: number[] | number | null; }): number[] => (Array.isArray(pr.closes) ? pr.closes : Number.isInteger(pr.closes) ? [Number(pr.closes)] : []);

/**
 * B4's two halves over every holder, or, with `only` (#4793), over the holders that are those rows' own: a pull request declaring `Closes` on one, a claimed row that is one.
 * The comparison, its exclusions and its refusals are the same code with or without `only`, so the holders that remain are the gate's own verdict and not a second reading of it.
 * The row's own pull request is not a competitor for its files: without the row's number, B4 would refuse a row whose pull request was opened before its claim.
 * @param ask the row's files, the open pull requests and the claimed rows B4 compares them with
 * @param only the holders to compare with, when not all of them
 */
function b4Refusal(ask: B4Ask, only?: ReadonlySet<number>): string | null {
  const { myFiles, otherPrFiles, issueNumber, adoptedBranch } = ask;
  if (myFiles === null) return null;
  const prs = otherPrFiles === null || only === undefined ? otherPrFiles : otherPrFiles.filter((pr) => closedByPr(pr).some((n) => only.has(n)));
  if (prs !== null) {
    const { reason, emptyOtherPrs } = fileOverlapReason(myFiles, prs, { rowNumber: issueNumber, adoptedBranch });
    for (const prNumber of only === undefined && ask.made === undefined ? emptyOtherPrs : []) {
      process.stderr.write(`row-claim: ${prLabel(prNumber)} is open and reports ZERO changed files -- not folded `
        + "into \"no overlap\", just nothing to compare against right now. Worth a look if that surprises "
        + "you (B4, #462).\n");
    }
    if (reason) return reason;
  }
  return claimedRegionsReason(myFiles, { issueNumber, openPrs: prs ?? [], run: ask.run, repo: ask.repo, repos: ask.repos, only, made: ask.made });
}

/**
 * Only a B4 refusal is relaxed, and only for a row the chairman labelled, so a label somebody else added buys nothing and an unreadable history fails closed to the refusal.
 * Two chairman rows still exclude each other, because B4 is asked again over the chairman holders alone, and the offer and the claim must give one answer for one set of inputs.
 * @param ask the reads the B4 verdict was made from
 * @param refusal the refusal B4 gave
 */
function chairmanYield(ask: B4Ask, refusal: string): YieldVerdict {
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
function chairmanYieldVerdict(ask: B4Ask, refusal: string): YieldVerdict {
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
function holdersWalkedPast(ask: B4Ask): WalkedPast[] {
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

const walkedNames = (walked: WalkedPast[]): string => walked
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
function lookupChairmanRows({ run, repo }: { run: (args: string[]) => string; repo: string; }): ReadonlySet<number> | null {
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
function lookupEmergencyRows({ run, repo }: { run: (args: string[]) => string; repo: string; }): ReadonlyMap<number, string> | null {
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
function claimedRegionsReason(myFiles: string[], { issueNumber, openPrs, run, repo, repos, only, made }: { issueNumber: number; openPrs: { closes?: number[] | number | null; }[]; run: (args: string[]) => string; repo: string; repos?: readonly { key: string; repo: string; }[]; only?: ReadonlySet<number>; made?: B4Ask["made"]; }): string | null {
  if (myFiles.length === 0) return null;
  const claimed = made === undefined ? lookupClaimedRegions({ run, repo }) : made.claimed;
  if (claimed === null) return claimedRowsUnread("retry the claim (the gate offers the row again by itself).");
  const frozen = made === undefined ? sweepFreezeAtClaim({ myFiles, issueNumber, reads: { run, repo, ...(repos === undefined ? {} : { repos }) } }) : made.sweepFreeze(myFiles);
  if (frozen) return frozen;
  const holders = only === undefined ? claimed : claimed.filter((row) => only.has(row.number) || row.number === issueNumber);
  return claimedRegionsVerdict(myFiles, holders, { issueNumber, openPrs });
}

/** @param then what happens next, which differs between the claim and `check` */
const claimedRowsUnread = (then: string): string => "B4 COULD NOT BE ASKED which rows are already claimed: that list could not be read, so this row's "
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
function claimedRegionsVerdict(myFiles: string[], claimed: { number: number; files: string[]; blockedBy: number[]; }[], { issueNumber, openPrs }: { issueNumber: number; openPrs: { closes?: number[] | number | null; }[]; }): string | null {
  const alreadyClaimed = claimed.some((row) => row.number === issueNumber);
  const competitors = alreadyClaimed ? claimed.filter((row) => row.number < issueNumber) : claimed;
  const edges = new Map(claimed.map((row) => [row.number, row.blockedBy]));
  const blockersOf = (n: number) => edges.get(n) ?? null;
  return claimedRegionOverlapReason(myFiles, competitors, { rowNumber: issueNumber, blockersOf, openPrs });
}

/**
 * Exit 4 means the command wrote something before it failed, so a caller must not read the row as untouched.
 * Distinct from 0 (clean), 1 (refused, nothing written), 2 (could not determine) and 3 (claimed, but the status view could not follow).
 */
const LANDED_WRITE_EXIT = 4;

/**
 * The refusal texts this file can print, each listed once beside its kind, matched by the text it prints.
 * A refusal matching a `claim-guard-held` entry is the claim guard working, with no class and no repeat; one matching `claim-refused` is a failure of the claim path.
 * The entries are matched in order and the guard entries come first, so a rate-limited read is held and not a failure; a refusal no entry matches still counts as `claim-refused`, since the default errs toward the signal.
 * `row-claim-refusal-kind.test.ts` makes an unlisted refusal a red build by reading every refusal literal this file builds against this list.
 */
export const CLAIM_REFUSAL_TEXTS: readonly { pattern: RegExp; kind: string; }[] = [
  { pattern: /live worktrees, at or over the cap of/, kind: CLAIM_GUARD_HELD_KIND },
  { pattern: /ALREADY EXISTS/, kind: CLAIM_GUARD_HELD_KIND },
  { pattern: /\boverlaps (?:the Region of )?#\d+/, kind: CLAIM_GUARD_HELD_KIND },
  { pattern: /\brate limit\b/i, kind: CLAIM_GUARD_HELD_KIND },
  { pattern: /BEHIND THE RELEASE THE HOST RUNS/, kind: CLAIM_GUARD_HELD_KIND },
  { pattern: /is already claimed by /, kind: CLAIM_GUARD_HELD_KIND },
  { pattern: /`Waiting-for: .+` is not yet true/, kind: CLAIM_GUARD_HELD_KIND },
  { pattern: /^CANNOT ASK whether this checkout's copy of the rule is current: .* is not inside a git work tree/, kind: CLAIM_GUARD_HELD_KIND },
  { pattern: /^row-claim: could not read issue #/, kind: CLAIM_REFUSED_KIND },
  { pattern: /^B4 COULD NOT BE ASKED/, kind: CLAIM_REFUSED_KIND },
  { pattern: /^no tracker with key `/, kind: CLAIM_REFUSED_KIND },
  { pattern: /^lost a race to /, kind: CLAIM_REFUSED_KIND },
  { pattern: /^a claim in tracker .* creates its worktree from that repository's clone/, kind: CLAIM_REFUSED_KIND },
  { pattern: /^CANNOT ASK whether (?:this checkout's copy|the INSTALLED copy) of the rule is current/, kind: CLAIM_REFUSED_KIND },
];


/**
 * The empty key is the primary project's first tracker, so every name, ledger line and label that exists today keeps its meaning.
 * A write to another tracker goes to that tracker's repository, never the first's same-numbered issue.
 * `board` is optional: a tracker with no board has a card nobody may move, and `moveProjectStatus` says so rather than moving the first tracker's card.
 */
export type Tracker = { key: string, repo: string, board?: { owner: string, number: number } };


/**
 * The "cannot tell" answer to whether this session's predecessor instance is confirmed gone: a pure stub for tests and for callers with no ledger to read.
 * Production reads the ledger through {@link predecessorGoneReading}, so the ordinary claim can reach the adoption its row promises.
 */
export function predecessorLivenessUnknown(): null {
  return null;
}

/** Where a decline's "predecessor confirmed gone" attestations live, beside the wake ledger, one entry per session. */
const PREDECESSOR_GONE_FILE = "declined-predecessors";

/**
 * The cap leaves room for three claims above the count it was set from.
 * Only the prune brings the count down, since a claim never removes a worktree to make room for itself.
 */
export const WORKTREE_CAP = 100;

/**
 * A command run in a directory, which `defaultRun` cannot be, since it takes no `cwd`; a `git -C` is not an install.
 * @param cmd the program to run
 * @param args its argument list
 * @param where where the command runs
 * @param where.cwd the directory it runs in
 */
const defaultExec: (cmd: string, args: string[], where: { cwd: string; }) => string = (cmd, args, { cwd }): string =>
  execFileSync(cmd, args, { cwd, encoding: "utf8", env: sandboxGitEnv(), stdio: ["ignore", "pipe", "pipe"], timeout: 10 * 60 * 1000 });

/**
 * The part of `declineRow` from the worktree removal on; every write is recorded in `given.landed` as it succeeds, so a later failure can say what landed.
 * The release goes on the record, so the newest claim-record comment stops naming a worktree this call has just removed.
 * A label carries no free text, so the blocked reason goes in a comment a future reader can see.
 * @param issueNumber the row being released
 * @param given the release's inputs and the reads it made
 * @param given.run the function that runs commands
 * @param given.moveStatus moves the row's Status view
 * @param given.blockedReason why the row is marked blocked, when it is
 * @param given.removeWorktree removes the claimed worktree
 * @param given.keepWorktree whether the recorded worktree stays
 * @param given.predecessorGone whether the caller asserts the predecessor is gone
 * @param given.answer the session that owes an answer, when there is one
 * @param given.mySession the session releasing the row
 * @param given.before the row's state before the release
 * @param given.status the row's claim status
 * @param given.recorded the branch and worktree the claim recorded
 * @param given.recorded.branch the branch the claim recorded, when one was
 * @param given.recorded.worktree the worktree the claim recorded, when one was
 * @param given.recorded.nothing set when the claim named no git object
 * @param given.landed the writes made so far, appended as they succeed
 * @param given.recordGone records the predecessor as gone
 * @param given.tracker the tracker the row lives in, the first one when absent
 */
function releaseRow(issueNumber: number,
  { run, moveStatus, blockedReason, removeWorktree, keepWorktree, predecessorGone, answer, mySession, before, status, recorded, landed, recordGone, tracker }: {
      run: typeof defaultRun; moveStatus: typeof moveProjectStatus; blockedReason?: string;
      removeWorktree: typeof removeClaimedWorktree; keepWorktree: boolean; predecessorGone: boolean; answer?: string; mySession: string;
      before: IssueClaim; status: ReturnType<typeof claimStatus>; recorded: { branch: string | null; worktree: string | null; nothing?: true; };
      landed: string[]; recordGone: typeof recordPredecessorGone; tracker?: Tracker;
  }): ReturnType<typeof declineRow> {
  const repo = tracker?.repo ?? REPO;
  const refusal = removeOrKeepWorktree({ recorded, keepWorktree, predecessorGone, mySession, run, landed, recordGone, removeWorktree });
  if (refusal !== null) return refusal;
  const isClosed = before.state === "CLOSED";
  const wasReady = before.labels.includes(WAS_READY_LABEL);
  const keepsState = before.labels.some((label) => label !== CLAIM_LABEL && STATE_LABELS.includes(label));
  const { restoreReady, addLabels } = declineAddLabels({ isClosed, wasReady, blockedReason, answer, keepsState });
  const removeLabels = declineRemoveLabels(status, mySession, { wasReady });
  writeDeclineLabels(issueNumber, removeLabels, addLabels, { landed, closed: isClosed, repo });

  postReleaseRecord(issueNumber, { session: mySession, recorded }, repo);
  if (recorded.branch || recorded.worktree || recorded.nothing) landed.push("posted the release record");

  if (blockedReason && !isClosed) {
    rows().postRowComment({ repo, row: issueNumber, body: `Declined by \`${mySession}\` and marked \`blocked\`: ${blockedReason}`, run: claimGh });
    landed.push("posted the blocked reason");
  }

  return declineVerdict({ issueNumber, isClosed, restoreReady, blockedReason, moveStatus, tracker });
}

/**
 * Takes the worktree off first, before any label is touched: a dirty one refuses the whole decline, so the claim record stays intact until an operator has dealt with the uncommitted work.
 * A keep-worktree decline is not by itself proof the predecessor is gone, so only an explicit predecessor-gone assertion writes the record.
 * @param given the decline's inputs
 * @param given.recorded the branch and worktree the claim recorded
 * @param given.recorded.branch the branch the claim recorded, when one was
 * @param given.recorded.worktree the worktree the claim recorded, when one was
 * @param given.recorded.nothing set when the claim named no git object
 * @param given.keepWorktree whether the recorded worktree stays
 * @param given.predecessorGone whether the caller asserts the predecessor is gone
 * @param given.mySession the session releasing the row
 * @param given.run the function that runs commands
 * @param given.landed the writes made so far, appended as they succeed
 * @param given.recordGone records the predecessor as gone
 * @param given.removeWorktree removes the recorded worktree
 */
function removeOrKeepWorktree({ recorded, keepWorktree, predecessorGone, mySession, run, landed, recordGone, removeWorktree }: { recorded: { branch: string | null; worktree: string | null; nothing?: true; }; keepWorktree: boolean; predecessorGone: boolean; mySession: string; run: typeof defaultRun; landed: string[]; recordGone: typeof recordPredecessorGone; removeWorktree: typeof removeClaimedWorktree; }): { declined: false; reason: string; } | null {
  if (!recorded.worktree) return null;
  if (keepWorktree) {
    landed.push(`KEPT the recorded worktree ${recorded.worktree} (#2470: it holds the released instance's work)`);
    if (predecessorGone) recordGone(mySession);
    return null;
  }
  const removal = removeWorktree(recorded.worktree, { run, session: mySession, branch: recorded.branch });
  if (!removal.removed) return { declined: false, reason: removal.reason };
  landed.push(`removed the recorded worktree ${recorded.worktree}`);
  return null;
}

/**
 * Chooses the reply of a decline. A closed row is off the board's lanes, so nothing moves; a blocked row has no Status to move to, so only labels change.
 * `statusMoved` reads as "nothing needed moving", not "something moved". Unclaimed and Ready are the same state, so a decline moves the Status view back the way a claim moved it forward.
 * @param given the decline's inputs
 * @param given.issueNumber the row being declined
 * @param given.isClosed whether the row is closed
 * @param given.restoreReady whether the row goes back to Ready
 * @param given.blockedReason why the row is marked blocked, when it is
 * @param given.moveStatus moves the row's Status view
 * @param given.tracker the tracker the row lives in
 */
function declineVerdict({ issueNumber, isClosed, restoreReady, blockedReason, moveStatus, tracker }: {
  issueNumber: number; isClosed: boolean; restoreReady: boolean; blockedReason: string | undefined; moveStatus: typeof moveProjectStatus; tracker?: Tracker;
}): ReturnType<typeof declineRow> {
  if (isClosed) return { declined: true, restoredReady: false, blocked: false, closed: true, statusMoved: true };
  if (!restoreReady) return { declined: true, restoredReady: false, blocked: Boolean(blockedReason), closed: false, statusMoved: true };
  const statusResult = moveStatus(issueNumber, "Ready", tracker ? { tracker } : {});
  if (statusResult.moved) return { declined: true, restoredReady: true, blocked: false, closed: false, statusMoved: true };
  return { declined: true, restoredReady: true, blocked: false, closed: false, statusMoved: false,
    notOnBoard: statusResult.notOnBoard, statusReason: statusResult.reason };
}

/**
 * Pure: does this label set say the row is claimed, by whom, and has work actually started?
 * A claim can be recorded before its session is, so an empty `sessions` list is still a claim, not an unclaimed row.
 * `started` is a third, independent bit: `in-progress` alone is dispatched but not begun, and that state is what this function exists to make visible.
 * `branch` is `null` when no branch is recorded, a real state for a row dispatched but not started; only the first such label is read, since two would mean two claims wrote branches without one being declined first.
 * `worktree` is recorded beside `branch` so `declineRow` knows which directory to remove, without guessing a path.
 * @param labels the row's label names
 */
export function claimStatus(labels: string[]): { claimed: boolean; started: boolean; sessions: string[]; branch: string | null; worktree: string | null; } {
  const branchLabel = labels.find((label) => label.startsWith(BRANCH_LABEL_PREFIX));
  const worktreeLabel = labels.find((label) => label.startsWith(WORKTREE_LABEL_PREFIX));
  return {
    claimed: labels.includes(CLAIM_LABEL),
    started: labels.includes(STARTED_LABEL),
    sessions: labels.filter((label) => label.startsWith(SESSION_PREFIX)).map((label) => label.slice(SESSION_PREFIX.length)),
    branch: branchLabel ? branchLabel.slice(BRANCH_LABEL_PREFIX.length) : null,
    worktree: worktreeLabel ? worktreeLabel.slice(WORKTREE_LABEL_PREFIX.length) : null,
  };
}

/**
 * Records that this session's predecessor is gone, and only on an explicit predecessor-gone assertion: a keep-worktree decline alone is not proof the process has stopped.
 * This file does not re-verify liveness; it remembers that a caller who knows, such as the stall release that passes the flag only when its workspace is closed or already absent, has attested it.
 * @param mySession the session whose predecessor is gone
 * @param deps the record's inputs
 * @param deps.ledgerPath the wake ledger the record sits beside
 */
export function recordPredecessorGone(mySession: string, { ledgerPath = ledgerPathFrom(process.argv) }: { ledgerPath?: string; } = {}) {
  const path = predecessorGonePath(ledgerPath);
  const all = readJsonObject(path);
  all[mySession] = { at: Date.now() };
  writeJsonObject(path, all);
}

/** @param ledgerPath the wake ledger file, whose directory holds the attestations */
function predecessorGonePath(ledgerPath: string): string {
  return `${dirname(ledgerPath)}/${PREDECESSOR_GONE_FILE}`;
}

/**
 * Moves an issue's Project Status field, which is only the view, to match the label that is the record: a claim that wrote the label and left Status behind let stale values regenerate.
 * On the first tracker's board it snapshots first, because a single-field Project mutation once dropped every item's Status and only a snapshot made recovery possible; the snapshot covers only the item this edit touches and excludes it from the floor that refuses a board with an open `ready` row lacking Status.
 * It never throws, because "could not ask" and "asked and wrote" must not look the same: a half-applied claim is worse than none, so a failed write is reported with `notOnBoard: false`.
 * A row not on the Project at all is a common, stable state, reported as `notOnBoard: true` and not as a failure; `gh` marks it with "is not an item in project".
 * A tracker that declares no board has no card to move, and the first tracker's board is never the fallback.
 * Another tracker's board gets its own `item-edit` and no snapshot, because the snapshot reads the first tracker's board.
 * @param issueNumber the row whose Status moves
 * @param statusName one of the Project's real Status option names, such as "Ready" or "In progress"
 * @param deps the reads and writes it makes, all optional
 * @param deps.log where the one-line report goes
 * @param deps.snapshot the board snapshot wrapper
 * @param deps.tracker the tracker the row lives in, the first one when absent
 */
export function moveProjectStatus(issueNumber: number, statusName: string,
  { log = (line) => process.stderr.write(`${line}\n`), snapshot = withBoardSnapshot, tracker }: { log?: (line: string) => void; snapshot?: typeof withBoardSnapshot; tracker?: Tracker; } = {}): { moved: true; } | { moved: false; reason: string; notOnBoard: boolean; } {
  const url = `https://github.com/${tracker?.repo ?? REPO}/issues/${issueNumber}`;
  if (tracker !== undefined && tracker.board === undefined) {
    const reason = `${NO_BOARD_DECLARED} \`${tracker.key}\` -- the labels are the whole of the claim and there is no card to move`;
    log(`row-claim: ${reason}`);
    return { moved: false, reason, notOnBoard: true };
  }
  const board = tracker?.board ?? { owner: PROJECT_OWNER, number: PROJECT_NUMBER };
  const edit = () => rows().setProjectStatus({ owner: board.owner, projectNumber: board.number, url, status: statusName, run: claimGh });
  const firstBoard = board.owner === PROJECT_OWNER && board.number === PROJECT_NUMBER;
  try {
    if (firstBoard) snapshot(edit, { run: claimGh, log, excludeIssueNumber: issueNumber, touches: issueNumber });
    else edit();
    return { moved: true };
  } catch (error) {
    const message = (error as Error).message;
    const notOnBoard = /is not an item in project/.test(message);
    const reason = `could not move #${issueNumber}'s Status to "${statusName}" -- ${message}`;
    log(`row-claim: ${reason}`);
    return { moved: false, reason, notOnBoard };
  }
}

/**
 * Removes `worktreePath` with `git worktree remove`, refusing on a dirty tree by name and never with `--force`: a dirty worktree is exactly the state this function exists to protect.
 * Clean means what git tracks: `runs/` is gitignored, so a worktree holding the only copies of board snapshots reads clean, and the removal refuses unless every such file is in the primary checkout with a matching sha256.
 * The row the tree names is checked for a session label that is not the declining one, which the owner file cannot show, and a `removing` line precedes the delete.
 * @param worktreePath the worktree to remove
 * @param deps the reads and writes it makes, all optional
 * @param deps.run the function that runs commands
 * @param deps.hash the file hash, injectable so a test can supply one
 * @param deps.session the session that declined the row, already proved to hold its claim
 * @param deps.branch the branch the worktree holds, when known
 * @param deps.claim the claim check
 * @param deps.record the removal log writer
 */
function removeClaimedWorktree(worktreePath: string, { run = defaultRun, hash, session, branch = null, claim = claimRefusal,
  record = recordRemoval }: {
        run?: typeof defaultRun; hash?: (file: string) => string; session?: string; branch?: string | null;
        claim?: typeof claimRefusal; record?: typeof recordRemoval;
    } = {}): { removed: true; } | { removed: false; reason: string; files?: string[]; } {
  if (!existsSync(worktreePath)) return { removed: true };
  const status = worktreeStatus(worktreePath, { run });
  if (!status.clean) {
    return { removed: false,
      reason: `${worktreePath} has uncommitted change(s) -- refusing to remove it: ${status.files.join(", ")}`,
      files: status.files };
  }
  const held = unverifiedRecords(worktreePath, primaryWorktreeOf(worktreePath, { run }), { hash });
  if (held.refused) return { removed: false, reason: held.reason };
  const claimed = claim({ path: worktreePath, branch }, { except: session });
  if (claimed.refused) return { removed: false, reason: claimed.reason };
  const line = { path: worktreePath, branch, caller: CALLER, reason: `decline by ${session ?? "an unnamed session"}` };
  try {
    record({ ...line, event: "removing" });
  } catch (cause) {
    return { removed: false, reason: `the removal log could not be written, so ${worktreePath} was not removed (#2782): ${(cause as Error).message}` };
  }
  try {
    run("git", ["worktree", "remove", worktreePath]);
    record({ ...line, event: "removed" });
    return { removed: true };
  } catch (error) {
    record({ ...line, event: "failed", detail: (error as Error).message });
    return { removed: false,
      reason: `git worktree remove failed -- ${(error as Error).message}` };
  }
}

/**
 * #665: Is `worktreePath` clean (no uncommitted changes)? `{ clean: false }` names every dirty path --
 * the issue's own stated acceptance: "A dirty worktree is refused by name, listing the files." A path
 * that no longer exists (already removed by hand, or never created) reads as CLEAN: nothing there can be
 * lost, and refusing to release a claim over a directory that is already gone would be the housekeeping
 * failure this row exists to fix, one layer over.
 * @param worktreePath the string
 * @param [deps]
 * @param deps.run the run
 * @returns
 */
function worktreeStatus(worktreePath: string, { run = defaultRun }: { run?: typeof defaultRun; } = {}): { clean: true; } | { clean: false; files: string[]; } {
  if (!existsSync(worktreePath)) return { clean: true };
  const out = run("git", ["-C", worktreePath, "status", "--porcelain"]);
  const files = out.split("\n").filter(Boolean);
  return files.length === 0 ? { clean: true } : { clean: false, files };
}

/**
 * Pure: what a decline's label edit should add, and whether that amounts to a `ready` restore. `isClosed` wins over every other reason to add a label: a closed row has no lane to go back to.
 * `answer:` is not a state and clears by being removed, so a row answered with nothing else would be left in no state; `backlog` is the one state nobody has to remember to remove, and `ready` beside `answer:` would be offered.
 * The claim took `backlog` off a row, so a release with no other state puts it back, since a released row left with no state label trips `row-without-exactly-one-state`.
 * @param facts the row's state at the decline
 * @param facts.isClosed whether the row is closed
 * @param facts.wasReady whether the row was Ready before the claim
 * @param facts.blockedReason why the row is marked blocked, when it is
 * @param facts.answer the session that owes an answer, when there is one
 * @param facts.keepsState whether the claim kept a state label the decline does not remove
 */
function declineAddLabels({ isClosed, wasReady, blockedReason, answer, keepsState = false }: { isClosed: boolean; wasReady: boolean; blockedReason: string | undefined; answer?: string; keepsState?: boolean; }): { restoreReady: boolean; addLabels: string[]; } {
  if (isClosed) return { restoreReady: false, addLabels: [] };
  if (answer) return { restoreReady: false, addLabels: [`${ANSWER_LABEL_PREFIX}${answer}`, ...(keepsState ? [] : [BACKLOG_LABEL])] };
  const restoreReady = wasReady && !blockedReason;
  if (blockedReason) return { restoreReady, addLabels: [BLOCKED_LABEL] };
  if (restoreReady) return { restoreReady, addLabels: [READY_LABEL] };
  return { restoreReady, addLabels: keepsState ? [] : [BACKLOG_LABEL] };
}

/**
 * Writes the decline's label edit, then reads the row back and refuses to report a decline that did not durably change it. Labels are created first, because `gh` refuses to add a label it has never created, and a `gh` exit code proves the command ran, never that its effect landed.
 * An open row must hold exactly one state label afterwards: `answer:` is not a state, so a row left with none would be absent from the Ready lane and every label-keyed count.
 * @param issueNumber the row's number
 * @param removeLabels the labels the decline edit takes off
 * @param addLabels the labels the decline edit adds
 * @param given the write's inputs
 * @param given.landed the list the verified write is appended to
 * @param given.closed whether the row is closed; a closed row has no lane to be in
 * @param given.repo the tracker's repository, the first's when absent
 */
function writeDeclineLabels(issueNumber: number, removeLabels: string[], addLabels: string[], { landed, closed, repo = REPO }: { landed: string[]; closed: boolean; repo?: string; }) {
  ensureLabelsExist(addLabels, { repo });
  rows().editRowLabels({ repo, number: issueNumber, remove: removeLabels, add: addLabels, run: claimGh });
  const after = fetchLabels(issueNumber, { repo }).labels;
  const stillThere = removeLabels.filter((label) => after.includes(label));
  const stillMissing = addLabels.filter((label) => !after.includes(label));
  if (stillThere.length > 0 || stillMissing.length > 0) {
    throw new Error(`row-claim: #${issueNumber}'s decline edit did NOT durably land -- re-reading the row, `
      + `it still carries ${stillThere.length > 0 ? stillThere.join(", ") : "(none)"} and is still missing `
      + `${stillMissing.length > 0 ? stillMissing.join(", ") : "(none)"}. Refusing to report DECLINED over a `
      + "write whose effect this call cannot confirm (#2746).");
  }
  const stateless = closed ? [] : stateLabelFindings([{ number: issueNumber, labels: after }]);
  if (stateless.length > 0) {
    throw new Error(`row-claim: #${issueNumber}'s decline edit left an OPEN row with ${stateless[0].labels.length === 0 ? "NO state label" : `TWO state labels (${stateless[0].labels.join(", ")})`}`
      + ` (it carries: ${after.join(", ") || "(none)"}). A row is in exactly one of ${STATE_LABELS.join(", ")}; one in none is absent from the Ready lane, the claim pool `
      + "and every label-keyed count. Refusing to report DECLINED over it (#3942).");
  }
  landed.push(`removed labels ${removeLabels.join(", ")}${addLabels.length > 0 ? `; added ${addLabels.join(", ")}` : ""} (verified by re-read)`);
}

/**
 * Reads an issue's current labels from the real board, through the code host, so it is testable without a network call or a real repo.
 * It refuses to guess: a failed read, or an answer of a shape it does not recognise, throws, because an empty label list would read every failure as unclaimed. It reads REST rather than GraphQL, since an exhausted GraphQL pool refused every claim it read and REST is another pool.
 * A code host that serves no rows is refused by name, rather than reported as a failed read. The `state` field is optional: an absent or unrecognised value is read as not verified closed, so every mock without it behaves as before.
 * @param issueNumber the row's number
 * @param deps the tracker and the project declaration to read it with
 * @param deps.repo the tracker the row lives in, the first one by default
 * @param deps.declaration the project's declaration
 * @param deps.declaration.tracker the trackers the project declares
 *
 * The `in-progress` label is the record: applied to the issue itself and timestamped by GitHub's timeline. The Project Status field is only a view, so it is not read here.
 */
export function fetchLabels(issueNumber: number, { repo = REPO, declaration }: { repo?: string; declaration?: { tracker: readonly Tracker[]; }; } = {}): IssueClaim {
  let read: ReturnType<CodeHostRows["readRestRow"]>;
  try {
    read = rows().readRestRow({ repo, number: issueNumber, run: claimGh });
  } catch (cause) {
    if (cause instanceof PluginActivationRefusal) throw cause;
    throw new Error(`row-claim: could not read issue #${issueNumber} from ${repo} -- refusing to guess `
      + `whether it is claimed${ghSaid(cause)}. ${(cause as Error).message}${missingRowHint(issueNumber, repo, cause, declaration)}`, { cause });
  }
  if ("unreadable" in read) throw new Error(read.unreadable);
  return read.row;
}

/**
 * The first line of `gh`'s stderr, as a parenthetical for a refusal's first line, or empty when `gh` said nothing. `recordClaimRefusal` keeps only the first line of a refusal, so without this a rate limit, a missing issue and a 401 would all read alike.
 * A rate limit names its pool, so every refusal of one exhausted pool reads as one cause on the ledger line.
 * @param cause the error a failed `gh` call threw
 * @returns ` (gh said: …)`, or ""
 */
function ghSaid(cause: unknown): string {
  const stderr = String((cause as { stderr?: unknown })?.stderr ?? "");
  const line = stderr.split("\n").map((text) => text.trim()).find((text) => text !== "");
  if (line === undefined) return "";
  const pool = /rate limit/i.test(line) ? "api-pool-exhausted; " : "";
  return ` (${pool}gh said: ${line.slice(0, 200)})`;
}

/**
 * A 404 on the row read usually means the row is in another tracker, which is what a row of another tracker reads as when its number is given to the first. GitHub also answers 404 for a repository this token cannot see, so the refusal stays `claim-refused` and names both readings.
 * The hint is named on a second line, so the ledger's first line is unchanged; an unreadable declaration names no tracker rather than guessing one.
 * @param issueNumber the row's number, the one the read answered 404 for
 * @param repo the tracker the row was asked for
 * @param cause the error a failed `gh` call threw
 * @param declaration the trackers the project declares, read from the checkout when absent
 * @param declaration.tracker the trackers the project declares
 * @returns "\n…", or "" when the read was not a 404 or no other tracker is declared
 */
function missingRowHint(issueNumber: number, repo: string, cause: unknown, declaration?: { tracker: readonly Tracker[]; }): string {
  const stderr = String((cause as { stderr?: unknown })?.stderr ?? "");
  if (!/\bHTTP 404\b/.test(`${stderr}\n${(cause as Error)?.message ?? ""}`)) return "";
  const known = declaration ?? readableHomeDeclaration();
  if (known === undefined) return "";
  const others = known.tracker.filter((tracker) => tracker.repo !== repo).map((tracker) => trackerSpelling(tracker));
  const elsewhere = others.length === 0 ? "no other tracker is declared" : `the other declared trackers are ${others.join(", ")}`;
  return `\n#${issueNumber} does not exist in ${repo}, or this token cannot see it; ${elsewhere}. If the row is in one of them, claim it with that tracker's \`--tracker=\` key.`;
}

/**
 * A declared tracker as a caller spells it: its repository, and the `--tracker=` key that names it.
 * @param tracker the declared tracker
 */
function trackerSpelling(tracker: Tracker): string {
  return tracker.key === "" ? `\`${tracker.repo}\` (the empty key, \`--tracker=\`)` : `\`${tracker.repo}\` (\`--tracker=${tracker.key}\`)`;
}

/** The declaration of this checkout, or `undefined` when it cannot be read: the refusal then names nothing, which is the honest answer. */
function readableHomeDeclaration(): { tracker: readonly Tracker[]; } | undefined {
  try {
    return homeProjectDeclaration();
  } catch {
    return undefined;
  }
}

/**
 * Creates each label before it is added, because `gh issue edit --add-label` refuses a label that does not exist, and the failure is not atomic: the same command's `--remove-label` still applies. `--force` makes creation idempotent, so a label a previous claim made does not fail.
 * Exported, not module-private, because `row-file.ts` needs the identical creation for the `lane:<owner>` labels it derives.
 * `repo` is the repository the labels are created in: the tracker's, for a claim in a tracker that is not the first, since that repository holds none of them until a claim makes them.
 * @param labels the label names to create
 * @param deps the creation's options, all optional
 * @param deps.batch asks the creates together; absent, one by one
 * @param deps.repo the repository the labels are created in
 */
export function ensureLabelsExist(labels: string[], { batch, repo = REPO }: { batch?: typeof runBatch; repo?: string; } = {}) {
  if (batch !== undefined && labels.length > 1 && createdTogether(labels.map((label) => rows().ensureLabelArgs(label, repo)), batch)) return;
  for (const label of labels) rows().ensureLabelIn({ repo, name: label, run: claimGh });
}

/**
 * The claim's label creates run together. Each create is idempotent and reads nothing of another's, so they can run as one batch.
 * A refused create, or a batch that could not run, is asked again one at a time: `--force` makes the repeat harmless, and the repeat is what throws before any label of the row is written. `false` here means nothing is known to have landed.
 * The batch is a spawn of its own, so the leak guard is asked here as well.
 * @param argvs the argument list of each create
 * @param batch the batch runner
 * @returns whether every create was answered
 */
function createdTogether(argvs: string[][], batch: typeof runBatch): boolean {
  try {
    for (const args of argvs) assertNoLeakInArgv(CODE_HOST_COMMAND, args);
    const answers = batch(argvs.map((args) => ({ args, repo: undefined })));
    if (answers.every((answer) => !("failed" in answer))) return true;
    process.stderr.write("NOTE: a label create was refused in the batch, so the creates run one by one\n");
  } catch (error) {
    process.stderr.write(`NOTE: the label creates could not be batched, so they run one by one: ${error instanceof Error ? error.message : String(error)}\n`);
  }
  return false;
}

/**
 * Every label a decline removes. The branch and worktree labels come off too: a stale one would tell a future escalation that a free row is held.
 * @param status the branch and worktree the claim recorded
 * @param status.branch the branch the claim recorded, when one was
 * @param status.worktree the worktree the claim recorded, when one was
 * @param mySession the session releasing the row
 * @param given the decline's inputs
 * @param given.wasReady whether the row was Ready before the claim
 */
function declineRemoveLabels(status: { branch: string | null; worktree: string | null; }, mySession: string, { wasReady }: { wasReady: boolean; }): string[] {
  return [CLAIM_LABEL, `${SESSION_PREFIX}${mySession}`, STARTED_LABEL,
    ...(status.branch ? [`${BRANCH_LABEL_PREFIX}${status.branch}`] : []),
    ...(status.worktree ? [`${WORKTREE_LABEL_PREFIX}${status.worktree}`] : []),
    ...(wasReady ? [WAS_READY_LABEL] : [])];
}

/**
 * Posts the release record, superseding whatever the last claim recorded. Nothing is posted when nothing was recorded: a row that named no branch or worktree has no record to supersede, and a marker comment on it would be noise.
 * A nothing-claim is a record too, and it is superseded like any other: left newest, a later claim that wrote nothing would inherit its time.
 * @param issueNumber the row being released
 * @param given the release's inputs
 * @param given.session the session releasing the row
 * @param given.recorded the branch, worktree or nothing the claim recorded
 * @param given.recorded.branch the branch the claim recorded, when one was
 * @param given.recorded.worktree the worktree the claim recorded, when one was
 * @param given.recorded.nothing set when the claim named no git object
 * @param repo the tracker's repository, the first's when absent
 */
function postReleaseRecord(issueNumber: number, { session, recorded }: { session: string; recorded: { branch: string | null; worktree: string | null; nothing?: true; }; }, repo: string = REPO) {
  if (!recorded.branch && !recorded.worktree && !recorded.nothing) return;
  rows().postRowComment({ repo, row: issueNumber, body: claimRecordComment({ session, released: true }), run: claimGh });
}

/**
 * The claim-record comment for a claim, or, with both fields absent, for a release.
 * The marker is an HTML comment, so it is invisible in the rendered thread while still being the thing `claimRecordFrom` matches; a prose heading would be matched by anyone quoting the comment.
 * A release writes the marker with no field lines, so "released" and "never recorded" stay distinguishable; without it `check` would keep naming a worktree this tool had removed.
 * `nothing` is the reason a claim names no git object: it is what makes that claim legible to the stall check, which cannot evaluate a claim that wrote none.
 * `scope` is the row's scope hash as the claim read it; a record without the line reads `scope: null`, as every record written before it does.
 * @param given the record's fields
 * @param given.session the session that claimed or released the row
 * @param given.branch the branch the claim records, when one is recorded
 * @param given.worktree the worktree the claim records, when one is recorded
 * @param given.nothing the reason the claim names no git object
 * @param given.scope the scope hash the claim read
 * @param given.released whether the record is a release
 */
export function claimRecordComment({ session, branch, worktree, nothing, scope, released = false }: { session: string; branch?: string | null; worktree?: string | null; nothing?: string | null; scope?: string | null; released?: boolean; }): string {
  const what = released ? `released by \`${session}\`` : `claimed by \`${session}\``;
  const objects = released ? [] : [
    ...(branch ? [`${CLAIM_RECORD_BRANCH} ${branch}`] : []),
    ...(worktree ? [`${CLAIM_RECORD_WORKTREE} ${worktree}`] : []),
    ...(nothing ? [`${CLAIM_RECORD_NOTHING} ${nothing}`] : []),
  ];
  const lines = [...objects, ...(!released && scope ? [`${CLAIM_RECORD_SCOPE} ${scope}`] : [])];
  return [CLAIM_RECORD_MARKER, `**Claim record** -- ${what}.`, "", ...lines,
    ...(objects.length === 0 ? ["No branch or worktree is recorded for this row."] : []),
    "", "The branch and worktree live here rather than in a `branch:`/`worktree:` label because GitHub "
    + "caps a label name at 50 characters and an ordinary absolute path does not fit (#987).",
  ].join("\n");
}

/**
 * A pull request is named by its number for the first repository, and by `owner/repo#n` for another, because two repositories both have a #7.
 * @param pr the number, or the spelled name for another repository
 */
function prLabel(pr: number | string): string {
  return typeof pr === "number" ? `#${pr}` : pr;
}

/**
 * Every flag this command accepts, exported so a test drives the argv its callers build through this real list, not a copy: a flag missing here is refused before any parse.
 */
export const ROW_CLAIM_FLAGS = ["--session", "--row=", "--found=", "--blocked=", "--branch=", "--worktree=",
  "--blocked-by=", "--keep-worktree", "--predecessor-gone", "--answer=", "--adopt=", "--tracker="];

/**
 * Runs the command. Unknown flags are refused by name, because a flag this command silently discards is the worst place for a typo, and the pull loop rests on it; `--row=` is listed beside `--session` because the bare status read uses it.
 * The launch gate runs before any read, so a run from the primary checkout or a plain clone refuses with exit 2.
 * The stale-rule guard runs at this one choke point, before any verdict, since a refusal printed from a retired rule names a policy the org no longer has; `COULD NOT DETERMINE` with exit 2 is the outcome every consumer already classifies.
 */
async function main() {
  refuseUnknownFlags(ROW_CLAIM_FLAGS, { entry: import.meta.url, command: "node packages/agent-org/src/row-claim.ts" });
  if (launchGate("row-claim")) {
    process.exitCode = 2;
    return;
  }
  const stale = staleRuleReason({ compare: (sha) => rows().compareShaWithMain({ repo: INSTALLED_RULE_REPOSITORY, sha, run: (args) => rows().ownRun(args) }) });
  if (stale) {
    process.stderr.write(`COULD NOT DETERMINE: ${stale}\n`);
    recordClaimRefusal(stale);
    process.exitCode = 2;
    return;
  }
  const argv = process.argv.slice(2);
  const rowFlag = argv.find((a) => a.startsWith("--row="));

  if (rowFlag && argv[0] === rowFlag) {
    const issueNumber = Number(rowFlag.slice("--row=".length));
    if (!Number.isInteger(issueNumber) || issueNumber <= 0) {
      process.stderr.write(usage());
      process.exitCode = 2;
      return;
    }
    runStatus(issueNumber, trackerKeyOf(argv));
    return;
  }

  const [mode, issueArg, ...rest] = argv;
  const issueNumber = Number(issueArg);
  if (!mode || !Number.isInteger(issueNumber) || issueNumber <= 0) {
    process.stderr.write(usage());
    process.exitCode = 2;
    return;
  }

  if (mode === "check") {
    runStatus(issueNumber, trackerKeyOf(rest));
    return;
  }
  if (mode === "dispatch" || mode === "claim") {
    runDispatchOrClaim(mode, issueNumber, rest);
    return;
  }
  if (mode === "decline" || mode === "conflict") {
    runDeclineOrConflict(mode, issueNumber, rest);
    return;
  }

  process.stderr.write(usage());
  process.exitCode = 2;
}

function usage() {
  return "Usage:\n"
    + "  node packages/agent-org/src/row-claim.ts --row=<issue-number>                       (status: three states)\n"
    + "  node packages/agent-org/src/row-claim.ts check <issue-number> [--tracker=<key>]     (alias of --row=; #2617: --tracker= reads a row of that tracker of `.agent-org/project.json`, and claim/dispatch/decline/conflict there write THAT tracker's repository and board, a claim's worktree is made from its clone (host.json `clones.<key>`), and an undeclared key, a `wt-<n>` worktree or a `worker-<n>` session is refused before any write; " + homeProjectDeclaration().tracker[0].repo + "#4737)\n"
    + "  node packages/agent-org/src/row-claim.ts dispatch <issue-number> --session=<name>   (mark taken at dispatch)\n"
    + "  node packages/agent-org/src/row-claim.ts claim <issue-number> --session=<name> [--branch=<name>] "
    + "[--worktree=<path>] [--adopt=<session>] [--blocked-by=#N]  (mark started; #2470: --adopt claims that session's EXISTING tree in place instead of creating one; #2748: omitting --adopt still does this when the target is your OWN --session's already-stamped tree and your predecessor instance is independently confirmed gone, never merely quiet; #1432: given both, CREATES the worktree at <path> on new branch <name> from origin/main, refusing first if either exists; #656/#665: records the branch and worktree "
    + "-- #987: in a claim COMMENT, so a path of ANY length works, where a label capped it at 41 characters, "
    + "so a future escalation can tell portable from held, and decline can remove the worktree safely; "
    + "#741: --blocked-by releases B2 only with a measurement comment already on this session's own open "
    + "PR, and only while #N is open)\n"
    + "  node packages/agent-org/src/row-claim.ts decline <issue-number> --session=<name> [--keep-worktree] "
    + "[--predecessor-gone] [--answer=<session>]    (give it back; #665: also "
    + "removes the recorded worktree, refusing by name if it is dirty; #2470: --keep-worktree leaves it, with its work, and "
    + "#2748: --predecessor-gone additionally attests --session's holder is confirmed gone (never implied by --keep-worktree "
    + "alone), so an ordinary same-session reclaim can later adopt the tree it left; "
    + `--answer= releases to that session's \`${ANSWER_PREFIX}\` label instead of \`${READY_LABEL}\`)\n`
    + "  node packages/agent-org/src/row-claim.ts conflict <issue-number> --found=<text>     (#226: reality differed)\n";
}

/**
 * The tracker key a command names with `--tracker=<key>`; the empty key, the first tracker, when it names none.
 * @param args the command's arguments
 */
function trackerKeyOf(args: string[]): string {
  return args.find((a) => a.startsWith("--tracker="))?.slice("--tracker=".length) ?? "";
}

/**
 * Every refusal this file prints is also one failure-ledger line: `claim-refused` for a failure of the claim path, `claim-guard-held` for the guard working.
 * It is written after the verdict is printed and never throws into the claim, and a landed claim is never passed here. The reason is the refusal's first line, with tabs spaced out so the line parses.
 * @param refusal the text after the prefix
 * @param where the ledger (the host's, by default) and the time (now, by default)
 * @param where.logPath the ledger file
 * @param where.now the time in milliseconds
 */
export function recordClaimRefusal(refusal: string, { logPath = stateEntryPath(FAILURE_LEDGER_FILE), now = Date.now() }: { logPath?: string; now?: number; } = {}): void {
  try {
    const ref = refusal.split("\n")[0].replace(/\t/g, " ").trim() || "no reason given";
    recordFailure({ logPath, classKey: claimRefusalKind(refusal), ref, now });
  } catch (cause) {
    process.stderr.write(`row-claim: could not record a refusal in the failure ledger (${String((cause as Error)?.message ?? cause).split("\n")[0]}) -- the verdict stands.\n`);
  }
}

/**
 * The failure-ledger kind a refusal is written under.
 * @param refusal the whole refusal text
 * @returns the failure-ledger kind it is written under
 */
function claimRefusalKind(refusal: string): string {
  return CLAIM_REFUSAL_TEXTS.find(({ pattern }) => pattern.test(refusal))?.kind ?? CLAIM_REFUSED_KIND;
}

/**
 * Claims, dispatches or declines a row for a session. A row of another tracker is refused before any write when its key is not declared.
 * @param mode whether the row is dispatched or claimed
 * @param issueNumber the row
 * @param rest the command's arguments after the issue number
 */
function runDispatchOrClaim(mode: "dispatch" | "claim", issueNumber: number, rest: string[]) {
  const sessionFlag = rest.find((a) => a.startsWith("--session="));
  const mySession = sessionFlag?.slice("--session=".length);
  if (!mySession) {
    process.stderr.write(`row-claim ${mode}: --session=<name> is required\n${usage()}`);
    process.exitCode = 2;
    return;
  }
  const { branch, worktree, blockedBy, adoptFlag } = claimFlags(rest);
  const adopt = adoptFor(mode, mySession, { adoptFlag, branch, worktree });
  const flagsReason = mode === "claim" ? worktreeFlagsReason({ branch, worktree, adopt }) : null;
  if (flagsReason) {
    process.stderr.write(`row-claim claim: ${flagsReason}\n`);
    process.exitCode = 2;
    return;
  }
  const trackerRefusal = trackerClaimRefusal({ mode, key: trackerKeyOf(rest), number: issueNumber, session: mySession, worktree });
  if (trackerRefusal) {
    refuseClaim(trackerRefusal);
    return;
  }
  const key = trackerKeyOf(rest);
  const cloned = claimCloneFor(key, { branch, worktree });
  if (cloned !== null && "refusal" in cloned) {
    refuseClaim(cloned.refusal);
    return;
  }
  try {
    const result = claimOrDispatch(mode, issueNumber, mySession, { branch, worktree, blockedBy, adopt, tracker: trackerOfKey(key),
      ...(cloned === null ? {} : { clone: cloned.clone }) });
    if (result.claimed) {
      claimedOutcome({ mode, issueNumber, mySession, result, branch, worktree, adopt, key });
    } else {
      refuseClaim(result.reason);
    }
  } catch (error) {
    process.exitCode = reportFailure(error);
  }
}

/**
 * Reads the claim's flags from the command's arguments. `--branch`, `--worktree` and `--blocked-by` only mean anything for `claim`: a dispatch precedes any of them existing, so it ignores them rather than refusing.
 * `--adopt` claims that session's existing tree in place, so a respawned released row starts in its work.
 * @param rest the command's arguments after the issue number
 */
function claimFlags(rest: string[]): { branch?: string; worktree?: string; blockedBy?: string; adoptFlag?: string; } {
  const branchFlag = rest.find((a) => a.startsWith("--branch="));
  const branch = branchFlag?.slice("--branch=".length);
  const worktreeFlag = rest.find((a) => a.startsWith("--worktree="));
  const worktree = worktreeFlag?.slice("--worktree=".length);
  const blockedByFlag = rest.find((a) => a.startsWith("--blocked-by="));
  const blockedBy = blockedByFlag?.slice("--blocked-by=".length);
  const adoptFlag = rest.find((a) => a.startsWith("--adopt="))?.slice("--adopt=".length);
  return { branch, worktree, blockedBy, adoptFlag };
}

/**
 * Prints the claim's line and sets the exit code for it. A half-applied claim, where the label is written but the board Status write failed, must never look like plain success, so it exits 3.
 * A row with no Project item at all is a known gap, not a failure, and a tracker that declares no board says so in the claim's own line.
 * Only a claim is recorded as held: a dispatch is an offer the worker may decline, and recording it would leave an entry no release removes.
 * @param given the outcome to print
 * @param given.mode whether the row was dispatched or claimed
 * @param given.issueNumber the row
 * @param given.mySession the session that took the row
 * @param given.result the claim's result
 * @param given.branch the branch flag, when given
 * @param given.worktree the worktree flag, when given
 * @param given.adopt the session whose tree was adopted, when one was
 * @param given.key the tracker key, empty for the first tracker
 */
function claimedOutcome({ mode, issueNumber, mySession, result, branch, worktree, adopt, key }: { mode: "dispatch" | "claim"; issueNumber: number; mySession: string; result: Extract<ReturnType<typeof claimOrDispatch>, { claimed: true; }>; branch: string | undefined; worktree: string | undefined; adopt: string | undefined; key: string; }): void {
  if (mode === "claim") recordHeldRow(mySession, issueNumber);
  const claimLine = claimLineFor(mode, issueNumber, mySession, { branch, worktree, adopt, replacedTip: (result as { replacedTip?: string }).replacedTip, install: (result as { install?: string }).install, ...(key === "" ? {} : { key }) });
  if (result.statusMoved) { process.stdout.write(`${claimLine}\n`); process.exitCode = 0; }
  else if (result.notOnBoard) { const note = result.statusReason.startsWith(NO_BOARD_DECLARED) ? result.statusReason : "not on the Project board -- Status view not applicable"; process.stdout.write(`${claimLine} (${note})\n`); process.exitCode = 0; }
  else { process.stdout.write(`${claimLine}, BUT the Project Status could not be moved to match: ${result.statusReason}\n`); process.exitCode = 3; }
}

/**
 * The declared tracker a keyed claim or decline writes, or `undefined` for the first tracker, which is how a command written before keyed trackers keeps making the calls it always made.
 * Called only after `trackerClaimRefusal` has answered `null`, so a non-empty key is declared.
 * @param key the tracker key the command named
 */
function trackerOfKey(key: string): Tracker | undefined {
  if (key === "") return undefined;
  const found = trackerFor(key);
  return found.ok ? found.tracker : undefined;
}

/**
 * The tracker a key names, or a refusal that lists what is declared: never a fallback to the first, which is how a row number in the wrong repository would be read as the right one without an error.
 * @param key the tracker key the command named
 * @param declaration the project's declaration; defaults to this checkout's
 * @param declaration.tracker the trackers the project declares
 * @returns the tracker, or the refusal
 */
export function trackerFor(key: string, declaration: { tracker: readonly Tracker[]; } = homeProjectDeclaration()): { ok: true; tracker: Tracker; } | { ok: false; reason: string; } {
  const found = declaration.tracker.find((tracker) => tracker.key === key);
  if (found) return { ok: true, tracker: found };
  const declared = declaration.tracker.map((tracker) => (tracker.key === "" ? "the empty key" : `\`${tracker.key}\``)).join(", ");
  return { ok: false, reason: `no tracker with key \`${key}\` is declared in ${PROJECT_DECLARATION_PATH} (declared: ${declared}); `
    + "nothing is defaulted to another tracker's row of the same number" + undeclaredKeyHint(key, declaration) };
}

/**
 * A key that is not declared but is a declared repository's `owner/repo`, name or owner means a caller who knows the repository and not the key. An exact `owner/repo` names one tracker and is the only thing named; otherwise every tracker whose name or owner matches is listed and none is picked, because an owner can own two declared repositories.
 * @param key the key the caller gave
 * @param declaration the project's declaration
 * @param declaration.tracker the trackers the project declares
 * @returns "; …", or "" when no declared repository matches the key
 */
function undeclaredKeyHint(key: string, declaration: { tracker: readonly Tracker[]; }): string {
  const exact = declaration.tracker.filter((tracker) => tracker.repo === key);
  const matches = exact.length > 0 ? exact : declaration.tracker.filter((tracker) => {
    const [owner, name] = tracker.repo.split("/");
    return key === owner || key === name;
  });
  if (matches.length === 0) return "";
  return `; \`${key}\` names a declared repository: ${matches.map((tracker) => trackerSpelling(tracker)).join(", and ")}`;
}

/**
 * The catch of every claim and decline: names a thrown error on stderr, records it as a refusal unless a write landed, and returns the exit code to set.
 * Only the could-not-determine outcome is recorded as a refusal, since a partial write is not one; a failure after a landed write exits `LANDED_WRITE_EXIT` and names the writes.
 * @param error the thrown error
 * @returns the exit code
 */
function reportFailure(error: unknown): number {
  const report = failureReport(error);
  process.stderr.write(`${report.text}\n`);
  if (report.exitCode !== LANDED_WRITE_EXIT) recordClaimRefusal((error as Error).message);
  return report.exitCode;
}

/**
 * What a claim, dispatch or decline prints, and exits with, for a thrown error. One function, so the three catches cannot drift apart.
 * @param error the thrown error
 */
function failureReport(error: unknown): { exitCode: number; text: string; } {
  const message = (error as Error).message;
  if (landedWritesOf(error) === null) return { exitCode: 2, text: `COULD NOT DETERMINE: ${message}` };
  return { exitCode: LANDED_WRITE_EXIT, text: `PARTIALLY WRITTEN (exit ${LANDED_WRITE_EXIT}, NOT "could not determine" `
    + `-- the row has changed): ${message}. Read the row by REST before retrying or editing it by hand.` };
}

/**
 * The writes a `withLandedWrites` failure carries, or `null` for an error that landed nothing.
 * @param error the thrown error
 */
function landedWritesOf(error: unknown): string[] | null {
  const landed = (error as { landed?: unknown } | null)?.landed;
  return Array.isArray(landed) ? landed : null;
}

/**
 * Refuses a claim given one of `--branch` and `--worktree`: `claim` creates the worktree from both, and recording one without the other is the half-claim a hand-written chain used to leave.
 * `--adopt` is refused without both, since it names the tree it claims in place.
 * @param given the claim's flags
 * @param given.branch the branch flag, when given
 * @param given.worktree the worktree flag, when given
 * @param given.adopt the adopt flag, when given
 */
export function worktreeFlagsReason({ branch, worktree, adopt }: { branch?: string; worktree?: string; adopt?: string; }): string | null {
  if (adopt !== undefined && !(branch && worktree)) {
    return "--adopt needs --branch and --worktree (#2470): it claims THAT tree, in place, on THAT branch.";
  }
  if (Boolean(branch) === Boolean(worktree)) return null;
  return "--branch and --worktree go together (#1432): `claim` creates the worktree at --worktree on the new branch "
    + "--branch, from origin/main. Give both, or neither for a row that changes no code.";
}

/**
 * The one-line summary of a successful dispatch or claim. The branch is spelled `branch <name>`, not `branch:<name>`, because no label is written any more; the old tip of a leftover branch is named so a reader can find what the name held.
 * @param mode whether the row was dispatched or claimed
 * @param issueNumber the row
 * @param mySession the session that took the row
 * @param record the summary's fields
 * @param record.branch the branch the claim records
 * @param record.worktree the worktree the claim records
 * @param record.adopt the session whose tree was adopted
 * @param record.replacedTip the old tip of a leftover branch the name was recreated over
 * @param record.install what installing the new tree's lockfile came to, said after the worktree so the first failing command is not a mystery
 * @param record.key the tracker key, when the row is in a tracker that is not the first
 */
export function claimLineFor(mode: "dispatch" | "claim", issueNumber: number, mySession: string, { branch, worktree, adopt, replacedTip, install, key = "" }: { branch?: string; worktree?: string; adopt?: string; replacedTip?: string; install?: string; key?: string; }): string {
  const label = mode === "dispatch" ? "DISPATCHED" : "STARTED";
  const startedSuffix = mode === "claim" ? ` / ${STARTED_LABEL}` : "";
  const branchSuffix = mode === "claim" && branch ? ` / branch ${branch}` : "";
  const worktreeSuffix = mode === "claim" && worktree ? ` / worktree ${worktree}${adopt ? ` (ADOPTED from ${adopt}, work kept)` : ""}` : "";
  const replacedSuffix = replacedTip ? ` (recreated over a leftover branch merged into origin/main, old tip ${replacedTip})` : "";
  const installSuffix = mode === "claim" && install ? ` / ${install}` : "";
  return `${label} -- ${key}#${issueNumber} is now ${CLAIM_LABEL} / session:${mySession}`
    + `${startedSuffix}${branchSuffix}${worktreeSuffix}${replacedSuffix}${installSuffix}`;
}

/**
 * Which write a dispatch or claim makes: a claim given a branch and worktree creates them first.
 * @param mode the CLI's mode: `dispatch` or `claim`
 * @param issueNumber the row's number
 * @param mySession the session making the claim
 * @param flags the claim's options
 * @param flags.branch the branch to create the worktree on
 * @param flags.worktree the worktree to create
 * @param flags.blockedBy the raw `--blocked-by` value
 * @param flags.adopt the session whose tree is adopted
 * @param flags.tracker the declared tracker the row is in, when it is not the first
 * @param flags.clone the tracker's clone, which the worktree is made from
 */
function claimOrDispatch(mode: "dispatch" | "claim", issueNumber: number, mySession: string, { branch, worktree, blockedBy, adopt, tracker, clone }: { branch?: string; worktree?: string; blockedBy?: string; adopt?: string; tracker?: Tracker; clone?: string; }) {
  if (mode === "dispatch") return dispatchRow(issueNumber, mySession, tracker ? { tracker } : {});
  const claimDeps = { blockedBy, drained: drainedNow(), instance: instanceNow(mySession, issueNumber), persistent: persistentNow(mySession),
    ...(tracker ? { tracker } : {}) };
  if (branch && worktree) return claimWithWorktree(issueNumber, mySession, { branch, worktree, adopt, claimDeps, ...(clone === undefined ? {} : { clone }) });
  return claimRow(issueNumber, mySession, claimDeps);
}

/**
 * Claims a row and marks it started. A worker pulling a row with no prior dispatch goes straight from unclaimed to started; one beginning a row `dispatchRow` already marked goes from dispatched to started.
 * `branch` and `worktree` are optional, because not every claimed row changes code, and neither may exist when `started` is written.
 * `blockedBy` releases B2 only, when the claimant's own open pull request carries a qualifying comment and the row it names is open.
 * @param issueNumber the row to claim
 * @param mySession the session claiming it
 * @param deps the reads and writes it makes, all optional
 * @param deps.run the function that runs `gh` for the row's labels
 * @param deps.moveStatus moves the row's Status view
 * @param deps.branch the branch the worktree holds
 * @param deps.worktree the worktree the claim records
 * @param deps.blockedBy the raw `--blocked-by=#N` value
 * @param deps.drained the roles the drain holds back now
 * @param deps.instance what the asking session's instance holds or has held
 * @param deps.instance.spare whether the instance is a spare
 * @param deps.instance.rows the rows the instance holds or has held
 * @param deps.adoptedBranch the branch of the tree `--adopt` resumes, whose open pull request is the row's own work
 * @param deps.persistent whether the roster marks the session a persistent seat
 * @param deps.tracker the tracker the row lives in
 * @param deps.testsFirst whether the project requires tests to be written first
 *
 * It also writes `started`, so a row pulled with no prior dispatch goes straight from unclaimed to started, and a dispatched row goes to started without a second race window.
 */
export function claimRow(issueNumber: number, mySession: string, deps: {
    run?: typeof defaultRun; moveStatus?: typeof moveProjectStatus; branch?: string;
    worktree?: string; blockedBy?: string; drained?: readonly string[];
    instance?: { spare: boolean; rows: readonly number[]; }; adoptedBranch?: string; persistent?: boolean; tracker?: Tracker;
    testsFirst?: boolean;
} = {}): { claimed: true; statusMoved: true; } | { claimed: true; statusMoved: false; notOnBoard: boolean; statusReason: string; } | { claimed: false; reason: string; } {
  return writeRowLabels(issueNumber, mySession, [STARTED_LABEL], deps);
}

/**
 * A label write is followed by a re-read, because a read before the write leaves a gap another session can fill; a collision is detected after the fact, never prevented, since GitHub has no compare-and-swap for labels.
 * The checks only read, so the reads they make first go out together, and nothing from the first write on is part of that. The `ready` label is removed in the same call, because a row cannot be both unclaimed and claimed; `runner:*` is never removed, because it records who the row was reserved for.
 * A failure from the first write on is a partial write, never "could not determine"; the checks above wrote nothing, so their failures propagate as they did.
 * `batch` and `labelBatch` are absent for a test's `run`, which stands for `gh` and sees its calls one at a time.
 * `drained` and `instance` absent mean none, so a caller that does not say is not refused for a fact it never asked about. `tracker` absent is the first tracker, and a claim there makes exactly the calls it always made.
 * @param issueNumber the row
 * @param mySession the session asking
 * @param extraLabels labels written alongside `in-progress` and `session:<name>`: `[]` for a dispatch, `[STARTED_LABEL]` for a claim
 * @param deps the reads and writes it makes, all optional
 * @param deps.run the function that runs `gh`
 * @param deps.moveStatus moves the row's Status view
 * @param deps.branch the branch the worktree holds
 * @param deps.worktree the worktree the claim records
 * @param deps.blockedBy the raw `--blocked-by=#N` value
 * @param deps.drained the roles the drain holds back now
 * @param deps.instance what the asking session's instance holds or has held
 * @param deps.instance.spare whether the instance is a spare
 * @param deps.instance.rows the rows the instance holds or has held
 * @param deps.adoptedBranch the branch of the tree `--adopt` resumes
 * @param deps.persistent whether the roster marks the session a persistent seat
 * @param deps.batch answers the pre-write reads together
 * @param deps.labelBatch asks the label creates together, before the claiming write
 * @param deps.tracker the tracker the row lives in
 * @param deps.testsFirst whether the project requires tests to be written first
 */
function writeRowLabels(issueNumber: number, mySession: string, extraLabels: string[],
  { run = defaultRun, moveStatus = moveProjectStatus, branch, worktree, blockedBy, drained = [],
    instance = { spare: false, rows: [] }, adoptedBranch, persistent = false,
    batch = defaultBatchFor(run),
    labelBatch = defaultBatchFor(run), tracker, testsFirst = readTestsFirstFlag() }: {
          run?: typeof defaultRun; moveStatus?: typeof moveProjectStatus; branch?: string;
          worktree?: string; blockedBy?: string; drained?: readonly string[];
          instance?: { spare: boolean; rows: readonly number[]; }; adoptedBranch?: string; persistent?: boolean;
          batch?: typeof runBatch; labelBatch?: typeof runBatch; tracker?: Tracker; testsFirst?: boolean;
      } = {}): { claimed: true; statusMoved: true; } | { claimed: true; statusMoved: false; notOnBoard: boolean; statusReason: string; } | { claimed: false; reason: string; } {
  const repo = tracker?.repo ?? REPO;
  const gate = claimGate({ issueNumber, mySession, persistent, repo });
  if ("refusal" in gate) return gate.refusal;

  const checked = readWithFirstWaveTogether(
    (together) => preWriteChecks({ issueNumber, mySession, before: gate.before, drained, instance, adoptedBranch, blockedBy, repo, testsFirst },
      readsOnce((args) => {
        assertNoLeakInArgv(CODE_HOST_COMMAND, args);
        return together(args);
      })),
    claimGh, batch);
  if (checked.refusal) return checked.refusal;
  const { blockedByNote, scope } = checked;

  const sessionLabel = `${SESSION_PREFIX}${mySession}`;
  const landed: string[] = [];
  return withLandedWrites(issueNumber, landed, () => {
    const { refusal } = applyClaimLabels(issueNumber, { mySession, extraLabels, landed, labelBatch, repo });
    if (refusal) return { claimed: false, reason: refusal };
    return completeClaim(issueNumber,
      { moveStatus, mySession, sessionLabel, extraLabels, blockedByNote, branch, worktree, scope, landed, tracker });
  });
}

function claimGate({ issueNumber, mySession, persistent, repo }: { issueNumber: number; mySession: string; persistent: boolean; repo: string; }): { refusal: { claimed: false; reason: string; }; } | { before: IssueClaim; } {
  const before = fetchLabels(issueNumber, { repo });
  const decision = decideClaim(before.labels, mySession, standInFor(issueNumber, before));
  if (!decision.proceed) return { refusal: { claimed: false, reason: decision.reason } };
  const notEngineer = persistentReason(mySession, { persistent });
  if (notEngineer) return { refusal: { claimed: false, reason: notEngineer } };
  return { before };
}

function defaultBatchFor(run: typeof defaultRun): typeof runBatch | undefined {
  return run === defaultRun ? runBatch : undefined;
}

/**
 * Runs `act`, which pushes a description onto `landed` after each write it knows succeeded. A failure after at least one is re-thrown carrying that list, so the CLI reports what the row now holds rather than "could not determine"; a failure before any write propagates unchanged, since nothing was written.
 * @template T
 * @param issueNumber the row
 * @param landed the writes so far
 * @param act the writes to run
 */
function withLandedWrites<T>(issueNumber: number, landed: string[], act: () => T): T {
  try {
    return act();
  } catch (cause) {
    if (landed.length === 0) throw cause;
    throw Object.assign(new Error(`row-claim: #${issueNumber} WAS WRITTEN before a later step failed -- `
      + `landed: ${landed.join("; ")}. The step that failed: ${(cause as Error).message}`, { cause }),
    { landed: [...landed] });
  }
}

/**
 * The claim after its labels landed: the verify, the race back-off, the records and the Status move. It is split out so every write here is recorded in `landed` as it succeeds.
 * A lost race backs off by removing only this session's own label and extras, never `in-progress`, which the other session's claim needs.
 * The claim-record comment and the exception note are posted only after the race check, so a claim that lost the race writes neither, and the branch and worktree go on the record only once the race is won.
 * The Status view moves in the same act as the label, since a view corrected only by a later sweep is wrong between sweeps; a claim this session holds completes even when the view cannot be moved, but a failed write is reported rather than folded into success.
 * @param issueNumber the row
 * @param given the claim's inputs
 * @param given.moveStatus moves the row's Status view
 * @param given.mySession the session claiming the row
 * @param given.sessionLabel the session's label on the row
 * @param given.extraLabels the labels written alongside `in-progress`
 * @param given.blockedByNote the note for a `blocked-by` edge, when there is one
 * @param given.branch the branch the claim records
 * @param given.worktree the worktree the claim records
 * @param given.scope the scope hash the claim read
 * @param given.landed the writes so far, appended as they succeed
 * @param given.tracker the tracker the row lives in
 */
function completeClaim(issueNumber: number,
  { moveStatus, mySession, sessionLabel, extraLabels, blockedByNote, branch, worktree, scope, landed, tracker }: {
      moveStatus: typeof moveProjectStatus; mySession: string; sessionLabel: string;
      extraLabels: string[]; blockedByNote: Parameters<typeof postBlockedByNoteIfAny>[1]; branch?: string;
      worktree?: string; scope?: string | null; landed: string[]; tracker?: Tracker;
  }): { claimed: true; statusMoved: true; } | { claimed: true; statusMoved: false; notOnBoard: boolean; statusReason: string; } | { claimed: false; reason: string; } {
  const repo = tracker?.repo ?? REPO;
  const after = fetchLabels(issueNumber, { repo });
  const afterStatus = claimStatus(after.labels);
  const otherSessions = afterStatus.sessions.filter((s) => s !== mySession);
  if (otherSessions.length > 0) {
    rows().editRowLabels({ repo, number: issueNumber, remove: [sessionLabel, ...extraLabels], add: [], run: claimGh });
    landed.push(`backed off: removed labels ${[sessionLabel, ...extraLabels].join(", ")}`);
    return { claimed: false, reason: `lost a race to ${otherSessions.join(", ")} -- backed off` };
  }
  postBlockedByNoteIfAny(issueNumber, blockedByNote, repo);
  if (blockedByNote) landed.push("posted the exception note (--blocked-by, or the chairman row's B4 yield)");
  postClaimRecord(issueNumber, { session: mySession, branch, worktree, scope }, repo);
  landed.push(`posted the claim record (branch ${branch ?? "none"}, worktree ${worktree ?? "none"})`);
  const statusResult = moveStatus(issueNumber, "In progress", tracker ? { tracker } : {});
  if (statusResult.moved) return { claimed: true, statusMoved: true };
  return { claimed: true, statusMoved: false, notOnBoard: statusResult.notOnBoard, statusReason: statusResult.reason };
}

/**
 * Posts the claim record: the branch and worktree, in a comment, because neither fits in a label.
 * A claim that names neither posts the nothing-claim, `Claimed-nothing:`: it still has a time and a claimant, and a claim that wrote no record was skipped by the stall check on every tick. A release is spelled "released by" with no field, and the two states must not share a spelling.
 * @param issueNumber the row
 * @param given the record's fields
 * @param given.session the session that claimed the row
 * @param given.branch the branch the claim was given
 * @param given.worktree the worktree the claim was given
 * @param given.scope the scope hash the claim read
 * @param repo the tracker's repository, the first's when absent
 */
function postClaimRecord(issueNumber: number, { session, branch, worktree, scope }: { session: string; branch?: string; worktree?: string; scope?: string | null; }, repo: string = REPO) {
  const body = claimRecordComment({ session, branch, worktree, scope, nothing: !branch && !worktree ? NOTHING_REASON : null });
  rows().postRowComment({ repo, row: issueNumber, body, run: claimGh });
}

/**
 * Posts the exception comment when an override actually fired. It is split out so that check does not add to the complexity of its caller.
 * @param issueNumber the row
 * @param blockedByNote the exception note, or `null` when no override fired
 * @param repo the tracker's repository, the first's when absent
 */
function postBlockedByNoteIfAny(issueNumber: number, blockedByNote: string | null, repo: string = REPO) {
  if (blockedByNote) {
    rows().postRowComment({ repo, row: issueNumber, body: blockedByNote, run: claimGh });
  }
}

/**
 * A `run` that asks GitHub for a given row's reads once. One claim's checks each read the row they are about, so the same read would otherwise go out twice; a repeated read of the same arguments returns the first answer.
 * Only the pre-write checks are given this, because nothing after the first write may be answered from a snapshot taken before it. A read that throws is not remembered, so a failed read is retried, and a write is never passed through the cache.
 * @param run the function that runs the reads
 */
function readsOnce(run: RowsRun): RowsRun {
  const answers: Map<string, string> = new Map();
  return (args) => {
    const isRowRead = (args[0] === "issue" && (args[1] === "view" || args[1] === "list")) || isRowsByLabelRead(args)
      || (args[0] === "api" && /^repos\/[^/]+\/[^/]+\/issues\/\d+(\/comments)?(\?|$)/.test(args[1] ?? ""));
    if (!isRowRead) return run(args);
    const key = JSON.stringify(args);
    const known = answers.get(key);
    if (known !== undefined) return known;
    const answer = run(args);
    answers.set(key, answer);
    return answer;
  };
}

/**
 * Pure: given the labels read before this session's own claim attempt, should it proceed?
 * An unclaimed row is one a read has earned, never one a failed read defaulted to. A row already carrying this session's label is not a collision, since resuming your own claimed row must not read as someone else having it.
 * The reservation and lane checks come before the claimed check: a row can be `ready` and still reserved for one session, and an unclaimed row in somebody else's lane must not be takeable.
 * @param labelsBefore the labels read before the claim attempt
 * @param mySession the session asking
 * @param lane the row and the stand-ins that may pass its lane; absent for the merge guard's call, when no record is read
 * @param lane.row the row number
 * @param lane.standIns the stand-in records of spawns
 * @param lane.now the current time in milliseconds
 */
export function decideClaim(labelsBefore: string[], mySession: string, lane?: { row?: number; standIns?: readonly LaneStandIn[]; now?: number; }): { proceed: true; } | { proceed: false; reason: string; } {
  const reserved = runnerReason(labelsBefore, mySession);
  if (reserved) return { proceed: false, reason: reserved };

  const laneRefusal = laneReason(labelsBefore, mySession, lane);
  if (laneRefusal) return { proceed: false, reason: laneRefusal };

  const status = claimStatus(labelsBefore);
  if (!status.claimed) return { proceed: true };
  if (status.sessions.includes(mySession)) return { proceed: true };
  const by = status.sessions.length > 0 ? status.sessions.join(", ") : "someone (no session label recorded yet)";
  return { proceed: false, reason: `issue is already claimed by ${by}` };
}

/**
 * The stand-in records handed to `decideClaim`, for an open row only: an unread state is not verified closed.
 * @param issueNumber the row
 * @param issue the row as read
 */
function standInFor(issueNumber: number, issue: IssueClaim): { row?: number; standIns?: readonly LaneStandIn[]; } {
  return issue.state === "CLOSED" ? {} : { row: issueNumber, standIns: readStandIns() };
}

/**
 * Writes the claim's labels, after a read taken here confirms no other session holds the row.
 * The write is one set replacement, not an add and then a removal, because a removal-last order left the row carrying `ready` beside `in-progress` for as long as the second call did not run.
 * A set also carries every other label the row holds, so a label added since the read would be erased, and that could erase another session's claim; the list is therefore computed from a read taken here, and a claim by anyone else in it is refused.
 * GitHub offers no compare-and-set on labels, so the window narrows and never closes; the `completeClaim` re-read still backs off a race that lands in it. The label must exist before it is named, which happens before the read.
 * `ready` is seen only here, so the marker `declineRow` restores it from is decided on the read the write is computed from.
 * No `branch:` or `worktree:` label is built any more, because GitHub caps a label name at 50 characters; the two facts go in a claim comment instead.
 * @param issueNumber the row
 * @param args the claim's inputs
 * @param args.mySession the session claiming the row
 * @param args.extraLabels the labels written alongside `in-progress` and the session label
 * @param args.landed the writes so far, appended as they succeed
 * @param args.labelBatch asks the label creates together
 * @param args.repo the tracker's repository the labels are made in and set on, the first's when absent
 * @returns a refusal means NOTHING was written
 */
function applyClaimLabels(issueNumber: number, { mySession, extraLabels, landed, labelBatch, repo = REPO }: { mySession: string; extraLabels: string[]; landed: string[]; labelBatch?: typeof runBatch; repo?: string; }): { refusal: string | null; } {
  const claimLabels = [CLAIM_LABEL, `${SESSION_PREFIX}${mySession}`, ...extraLabels];
  ensureLabelsExist([...claimLabels, WAS_READY_LABEL], { batch: labelBatch, repo });
  const fresh = fetchLabels(issueNumber, { repo });
  const decision = decideClaim(fresh.labels, mySession, standInFor(issueNumber, fresh));
  if (!decision.proceed) {
    return { refusal: `${decision.reason} -- as read immediately before the label write, which a claim that `
      + "landed since the first read would otherwise have been erased by. Nothing was written." };
  }
  const wasReady = fresh.labels.includes(READY_LABEL);
  const labels = labelSetForClaim(fresh.labels, wasReady ? [...claimLabels, WAS_READY_LABEL] : claimLabels);
  rows().setRowLabels({ repo, number: issueNumber, labels, run: claimGh });
  landed.push(`set the row's labels to ${labels.join(", ")} (\`${READY_LABEL}\` removed in the same write)`);
  return { refusal: null };
}

/**
 * The whole label list a claim leaves the row carrying, computed from the labels read immediately before the write: everything the row holds stays, `ready` and `backlog` go, since a claim leaves the row in exactly one state, and each of `add` joins unless the row has it.
 * Keeping what is there makes the dispatched-to-started resume safe as a set: the row already holds `in-progress`, its session and `was-ready`, so they are passed through rather than re-added.
 * @param labels the labels read before the write
 * @param add the labels the claim adds
 */
export function labelSetForClaim(labels: readonly string[], add: readonly string[]): string[] {
  const kept = labels.filter((label) => label !== READY_LABEL && label !== BACKLOG_LABEL);
  return [...kept, ...add.filter((label) => !kept.includes(label))];
}

/**
 * A persistent seat is a conversation, not an engineer, so it is refused every claim, resumed or new. The offer alone is not the limit: a seat told to claim by hand goes around any router, so the claim refuses it too.
 * @param mySession the session asking
 * @param given the session's roster flags
 * @param given.persistent whether the roster marks the session a persistent seat
 * @returns a refusal reason, or null if `mySession` may claim
 */
export function persistentReason(mySession: string, { persistent }: { persistent: boolean; }): string | null {
  if (!persistent) return null;
  return `${mySession} is a PERSISTENT seat (\`"persistent": true\` in the roster's sessions.json, #3415): a standing conversation `
    + "that is never cleared and is never offered a row or a work order. It claims no row; ask `product-manager` to route the "
    + "work to an engineer.";
}

/**
 * Everything a claim checks before it writes: the template fields, the row's own `blockedBy` edge and, for a new row, B2 and B4. It runs twice under `readWithFirstWaveTogether`, first as a rehearsal against empty answers to see which reads it makes first, so it writes nothing and says nothing on that run; that is what makes the second run safe.
 * The template fields and the `blockedBy` edge are properties of the row, not of who claims it, so they are checked on every attempt, resumed or new. The session-eligibility questions ask whether this session may start any new row, so they are skipped when resuming a row it already holds.
 * The scope is the hash of the body the template check read, so the record names the row as it was checked; it is `null` when the body could not be read.
 * @param given the claim's inputs
 * @param given.issueNumber the row
 * @param given.mySession the session claiming the row
 * @param given.before the row's labels before the claim
 * @param given.before.labels the row's labels
 * @param given.drained the roles the drain holds back now
 * @param given.instance what the asking session's instance holds or has held
 * @param given.instance.spare whether the instance is a spare
 * @param given.instance.rows the rows the instance holds or has held
 * @param given.adoptedBranch the branch of the tree `--adopt` resumes
 * @param given.blockedBy the raw `--blocked-by` value
 * @param given.repo the tracker the row lives in
 * @param given.testsFirst whether the project requires tests to be written first
 * @param preWrite the claim's read-once run
 * @returns the refusal, if any, the blocked-by note, and the scope
 */
function preWriteChecks({ issueNumber, mySession, before, drained, instance, adoptedBranch, blockedBy, repo = REPO, testsFirst = false }: {
        issueNumber: number; mySession: string; before: { labels: string[]; }; drained: readonly string[];
        instance: { spare: boolean; rows: readonly number[]; }; adoptedBranch?: string; blockedBy?: string; repo?: string; testsFirst?: boolean;
    }, preWrite: RowsRun): { refusal: { claimed: false; reason: string; } | null; blockedByNote: Parameters<typeof postBlockedByNoteIfAny>[1]; scope: string | null; } {
  const body = lookupIssueBody(issueNumber, { run: preWrite, repo });
  if (body !== null) {
    const templateReason = templateFieldsReason(body, issueNumber);
    if (templateReason) return { refusal: { claimed: false, reason: templateReason }, blockedByNote: null, scope: null };
    const testsFirstRefusal = testsFirstClaimReason(body, issueNumber, { enabled: testsFirst });
    if (testsFirstRefusal) return { refusal: { claimed: false, reason: testsFirstRefusal }, blockedByNote: null, scope: null };
  }

  const blockedRow = lookupBlockedByEdge(issueNumber, { run: preWrite, repo });
  const blockedReason = blockedByEdgeReason(blockedRow, repo === REPO ? {} : { repo });
  if (blockedReason) return { refusal: { claimed: false, reason: blockedReason }, blockedByNote: null, scope: null };

  const alreadyMine = claimStatus(before.labels).sessions.includes(mySession);
  let blockedByNote = null;
  if (!alreadyMine) {
    const outcome = newRowOutcome({ mySession, drained, issueNumber, instance, body, repo, adoptedBranch, blockedBy, preWrite });
    if ("refusal" in outcome) return outcome;
    blockedByNote = outcome.blockedByNote;
  }
  return { refusal: null, blockedByNote, scope: body === null ? null : scopeHash(body) };
}

/**
 * Decides whether a claim may take a row, for a session that does not already hold it. A drained role and a spare holding another row are refused a new row, since resuming one is not a new row.
 * A row whose `Waiting-for:` is not yet true is refused, since taking it would hold the slot for the length of the wait; a resume is not refused, because the holder is there.
 * A priority row that B4 let past holders says so on the row, in the note a `--blocked-by` exception already leaves. A refusal on a swept Region is the sweep-overrun failure, recorded only at the final verdict, so a chairman's yield lets it past.
 * @param given the claim's inputs
 * @param given.mySession the session claiming the row
 * @param given.drained the roles the drain holds back now
 * @param given.issueNumber the row
 * @param given.instance what the asking session's instance holds or has held
 * @param given.instance.spare whether the instance is a spare
 * @param given.instance.rows the rows the instance holds or has held
 * @param given.body the row's body, when it could be read
 * @param given.repo the tracker the row lives in
 * @param given.adoptedBranch the branch of the tree `--adopt` resumes
 * @param given.blockedBy the raw `--blocked-by` value
 * @param given.preWrite the claim's read-once run
 */
function newRowOutcome({ mySession, drained, issueNumber, instance, body, repo, adoptedBranch, blockedBy, preWrite }: { mySession: string; drained: readonly string[]; issueNumber: number; instance: { spare: boolean; rows: readonly number[]; }; body: string | null; repo: string; adoptedBranch: string | undefined; blockedBy: string | undefined; preWrite: RowsRun; }): { refusal: { claimed: false; reason: string; }; blockedByNote: null; scope: null; } | { blockedByNote: string | null; } {
  const drain = drainReason(mySession, drained); if (drain) return { refusal: { claimed: false, reason: drain }, blockedByNote: null, scope: null };
  const oneRow = oneRowReason(mySession, issueNumber, instance); if (oneRow) return { refusal: { claimed: false, reason: oneRow }, blockedByNote: null, scope: null };
  const unmet = unmetWaitingFor(body, repo, (ref) => readWaitRef(ref, preWrite)); if (unmet !== null) return { refusal: { claimed: false, reason: `\`Waiting-for: ${unmet}\` is not yet true: the row cannot be finished until it is, and a claim on it is released again. Claim it once the condition holds.` }, blockedByNote: null, scope: null };
  const { reason: ineligible, walked, emergency } = sessionEligibility(issueNumber, mySession, { ghRun: preWrite, adoptedBranch, repo });
  const note = walkedPastNote(issueNumber, walked, emergency);
  const eligibility = ineligible ? eligibilityWithBlockedBy({ issueNumber, mySession, ineligible, blockedBy }, { ghRun: preWrite, repo }) : null;
  if (eligibility?.proceed === false) { recordOverrunRefusal(eligibility.reason, { issueNumber, reads: { run: preWrite, repo } }); return { refusal: { claimed: false, reason: eligibility.reason }, blockedByNote: null, scope: null }; }
  return { blockedByNote: eligibility === null ? note : eligibility.blockedByNote };
}

/**
 * A row that says `Tests-first:` must name a test file, because the worker's first commit adds those tests unchanged, and a row that names none gives a small model a spec with no oracle. Unmarked rows are exempt by saying nothing.
 * @param body the row's body
 * @param issueNumber the row
 * @param given the check's switch
 * @param given.enabled whether the check runs, which `rows.testsFirst` turns on
 * @returns the refusal, or `null` when the row is claimable
 */
export function testsFirstClaimReason(body: string, issueNumber: number, { enabled }: { enabled: boolean; }): string | null {
  if (!enabled) return null;
  const { marked, paths } = testsFirstOf(body);
  if (!marked || paths.length > 0) return null;
  return `row #${issueNumber} says \`Tests-first:\` and names no test file. Write the path of the test file the worker must make pass `
    + "(`Tests-first: <path>.test.ts`), land it as the row's tests, then claim -- or remove the line if this row is a decomposition, "
    + "investigation or fleet row, which stay unmarked.";
}

/**
 * #741: does `--blocked-by=#N` change an otherwise-refusing `ineligible` verdict into a proceed? Pulled
 * out of `writeRowLabels` to keep that function's own complexity below the lint gate, matching this
 * file's own established pattern (`declineOwnershipReason`, `declineRemoveLabels`) for exactly this
 * reason.
 *
 * This re-runs `lookupOwnPrHealth`/`ownPrHealthReason` itself, rather than reading `sessionEligibilityReason`'s
 * `ineligible` string apart -- that function returns one string for B2, B4 and #1886's `blockedBy`-edge
 * check alike, and the override must never apply to the other two (a file-overlap refusal, or a refusal
 * from the ROW'S OWN `blockedBy` edge, has nothing to do with the claimant's own PR being unhealthy -- see
 * `blocked-by-edge-rule.ts`'s own header for why that one gets no override at all). The `blockedBy`
 * PARAMETER here is the raw `--blocked-by=#N` FLAG VALUE, unrelated to the row's own GitHub `blockedBy`
 * edge despite the shared name -- one is an override argument a session types, the other is state GitHub
 * records on the issue. A flag value present while the refusal is NOT a B2 one, or absent entirely, is a
 * plain pass-through of `ineligible`.
 *
 * A row in build has no open pull request to carry its measurement comment, so the override cannot fire on it; moving the comment onto the row would change what #741 asks for.
 * @param given the refusal's inputs
 * @param given.issueNumber the row
 * @param given.mySession the session asking
 * @param given.ineligible the refusal reason
 * @param given.blockedBy the raw `--blocked-by` flag value
 * @param deps the reads the override makes
 * @param deps.ghRun the run the reads are handed
 * @param deps.repo the tracker the row lives in
 */
function eligibilityWithBlockedBy({ issueNumber, mySession, ineligible, blockedBy }: { issueNumber: number; mySession: string; ineligible: string; blockedBy: string | undefined; }, deps: { ghRun: (args: string[]) => string; repo?: string; }): { proceed: true; blockedByNote: string | null; } | { proceed: false; reason: string; } {
  if (!blockedBy) return { proceed: false, reason: ineligible };
  const repo = deps.repo ?? REPO;
  const heldRows = lookupHeldRows(mySession, issueNumber, { run: deps.ghRun, repo });
  const inBuild = heldRows === null ? null : inBuildReason(heldRows, Date.now(), { repo });
  if (!inBuild) return { proceed: false, reason: ineligible };
  const override = resolveBlockedByOverride(null, blockedBy, { run: deps.ghRun, repo });
  if (!override.ok) {
    return { proceed: false,
      reason: `${ineligible} (--blocked-by=${blockedBy} did not apply: ${override.reason})` };
  }
  return { proceed: true, blockedByNote: blockedByExceptionNote(override) };
}

/**
 * The comment a claim that went ahead over holders leaves on the row, so the rebase order has something to read; `null` when it walked past nobody.
 * @param issueNumber the row
 * @param walked the holders the claim walked past
 * @param emergency the incident a `priority:emergency` yield was for, or `null`
 */
function walkedPastNote(issueNumber: number, walked: WalkedPast[], emergency: string | null = null): string | null {
  if (walked.length === 0) return null;
  if (emergency !== null) {
    return `**B4 yielded to an emergency row (agent-org#989).** #${issueNumber} carries \`${EMERGENCY_PRIORITY_LABEL}\`, which the gate honours for ${emergency}, and overlaps `
      + `${walkedNames(walked)}, none of which is itself a priority row. The claim went ahead; each of those REBASES ONTO THIS ROW when it lands. `
      + "Two priority rows still exclude each other, and every other check stood.";
  }
  return `**B4 yielded to the chairman's row (#4793).** #${issueNumber} carries \`${CHAIRMAN_PRIORITY_LABEL}\`, added by the chairman's own login, and overlaps `
    + `${walkedNames(walked)}, none of which is itself a chairman row. The claim went ahead; each of those REBASES ONTO THIS ROW when it lands. `
    + "Two chairman rows still exclude each other, and every other check stood.";
}

/**
 * Claims a row and creates its worktree: refuses if the path or branch exists, or if origin already holds a branch for this row; fetches; adds the worktree on a new branch from `origin/main`, or on the row's own existing branch when adopting it; stamps it; then claims.
 * A claim that is refused or loses its race removes what it created and keeps an adopted branch; a claim that would create a tree is refused at the worktree cap before any write.
 * `clone` is the checkout of the repository a row of another tracker's work is in, and every git call runs in it, since the working directory would otherwise decide which repository's `origin/main` the tree is made from.
 * For a claim given a tracker, a claim that throws after the tree was made is undone in the same call; the first tracker's claim leaves that for `decline`, as it always did.
 * The claim is given `ranIn`, not the `-C` wrapper, because it speaks `gh` alone and only the real run gets the real batch. The claim stands first, so an install that fails is a line in the report, never a reason to take the row back.
 * @param issueNumber the row
 * @param mySession the session claiming it
 * @param given the claim's options
 * @param given.branch the branch the worktree is created on
 * @param given.worktree the path of the worktree
 * @param given.adopt the session whose existing tree is claimed in place
 * @param given.run the function that runs commands
 * @param given.exists whether a path exists
 * @param given.owner the session that owns a worktree, when one is stamped
 * @param given.stamp stamps a worktree with its owning session
 * @param given.claim the claim to make once the tree exists
 * @param given.claimDeps the claim's own inputs
 * @param given.clone the checkout the row's git calls run in
 * @param given.release the decline that undoes a failed claim
 * @param given.exec runs `pnpm install` in the tree, which `run` cannot say since it names no directory
 */
export function claimWithWorktree(issueNumber: number, mySession: string, { branch, worktree, adopt, run: ranIn = defaultRun, exists = existsSync,
  owner = worktreeOwner, stamp = stampWorktree, claim = claimRow, claimDeps = {}, clone, release = declineRow, exec = defaultExec }: {
        branch: string; worktree: string; adopt?: string; run?: typeof defaultRun; exists?: (path: string) => boolean;
        owner?: (worktree: string) => string | null; stamp?: (worktree: string, session: string) => void;
        claim?: typeof claimRow; claimDeps?: Parameters<typeof claimRow>[2]; clone?: string; release?: typeof declineRow;
        exec?: typeof defaultExec;
    }): ReturnType<typeof claimRow> {
  const run: typeof defaultRun = clone === undefined ? ranIn : (cmd, args) => ranIn(cmd, cmd === "git" ? ["-C", clone, ...args] : args);
  const tree = clone === undefined ? worktree : resolve(clone, worktree);
  const refusal = worktreeTargetReason({ branch, worktree: tree, issueNumber, adopt, mySession }, { run, exists, owner });
  if (refusal) return { claimed: false, reason: refusal };
  if (adopt !== undefined) return adoptWorktree(issueNumber, mySession, { branch, worktree: tree, adopt, run: ranIn, stamp, claim, claimDeps });
  const live = liveWorktreeCount(run);
  if (live >= WORKTREE_CAP) return { claimed: false, reason: worktreeCapReason(live) };
  const landed: string[] = [];
  return withLandedWrites(issueNumber, landed, () => {
    run("git", ["fetch", "--quiet", "origin"]);
    const taken = branchTaking(branch, issueNumber, run);
    const adopted = taken.how === "adopted";
    run("git", adopted ? ["worktree", "add", tree, branch] : ["worktree", "add", taken.how === "replaced" ? "-B" : "-b", branch, tree, "origin/main"]);
    landed.push(adopted
      ? `created worktree ${tree} on the row's own existing branch ${branch}, adopted with its commits`
      : `created worktree ${tree} on ${taken.how === "replaced" ? "recreated" : "new"} branch ${branch} from origin/main`);
    stamp(tree, mySession);
    landed.push(`stamped ${tree} as ${mySession}'s`);
    let result: ReturnType<typeof claimRow>;
    try {
      result = claim(issueNumber, mySession, { run: ranIn, ...claimDeps, branch, worktree: tree });
    } catch (cause) {
      if (claimDeps.tracker === undefined) throw cause;
      throw takenBack(cause, { issueNumber, mySession, branch, worktree: tree, run, tracker: claimDeps.tracker, release, landed, keepBranch: adopted });
    }
    if (!result.claimed) return { claimed: false, reason: `${result.reason} -- and ${undoCreatedWorktree({ branch, worktree: tree, keepBranch: adopted }, run)}` };
    const install = installLockedDependencies(tree, { exec, exists });
    const made = taken.how === "replaced" ? { ...result, replacedTip: taken.tip } : result;
    return install === null ? made : { ...made, install };
  });
}

/**
 * Gives a row back. A row dispatched or claimed and then declined returns to genuinely unclaimed and says so, rather than sitting `in-progress` with nobody obligated to un-label it.
 * It refuses to release a row this session does not hold, and a row with more than one session label, since removing them all could take back the other session's legitimate claim.
 * It restores the label the row carried before the claim, not always `ready`, because a row that was not ready would otherwise become invisible to the Ready queue; `WAS_READY_LABEL` is the only place that fact survives.
 * A `blockedReason` makes the decline a finding: the row is blocked, not merely ready again, and the reason goes in an issue comment, since a label carries no free text.
 * The worktree is removed first: a dirty one refuses the whole decline, so the claim record cannot disappear while uncommitted work survives untracked. Only the releasing session owns the worktree it removes.
 * A closed row has no lane to go back to, so `isClosed` wins over every other reason to add a label, and labels only come off.
 * `keepWorktree` leaves the recorded worktree in place, since a dirty tree from a stalled session would otherwise destroy its unpushed commits or refuse the decline entirely; the caller decides what becomes of the tree.
 * The recorded objects come from the claim comment, with the old label read only as a migration, and are read after the ownership check so a refused decline costs no call.
 * @param issueNumber the row
 * @param mySession the session declining the row
 * @param deps the reads and writes it makes, all optional
 * @param deps.run the function that runs commands
 * @param deps.moveStatus moves the row's Status view
 * @param deps.blockedReason why the row is blocked, when the decline is a finding
 * @param deps.removeWorktree removes the recorded worktree
 * @param deps.keepWorktree whether the recorded worktree stays
 * @param deps.predecessorGone whether the caller asserts the predecessor is gone
 * @param deps.answer the session that owes an answer, which releases the row to `answer:<session>` instead of `ready`
 * @param deps.fetchComments reads the row's comments
 * @param deps.recordGone records the predecessor as gone
 * @param deps.tracker the tracker the row lives in, the first one when absent
 *
 * A row dispatched and then declined sits marked until someone releases it: a stale marker is visible and costs a question, while a double dispatch is invisible and costs a worker's evening.
 */
export function declineRow(issueNumber: number, mySession: string,
  { run = defaultRun, moveStatus = moveProjectStatus, blockedReason, removeWorktree = removeClaimedWorktree,
    fetchComments = fetchClaimComments, keepWorktree = false, predecessorGone = false, answer, recordGone = recordPredecessorGone, tracker }: {
          run?: typeof defaultRun; moveStatus?: typeof moveProjectStatus; blockedReason?: string;
          removeWorktree?: typeof removeClaimedWorktree; keepWorktree?: boolean; predecessorGone?: boolean; answer?: string;
          fetchComments?: typeof fetchClaimComments; recordGone?: typeof recordPredecessorGone; tracker?: Tracker;
      } = {}): { declined: true; restoredReady: boolean; blocked: boolean; closed: boolean; statusMoved: true; } |
{
    declined: true; restoredReady: true; blocked: false; closed: false; statusMoved: false;
    notOnBoard: boolean; statusReason: string;
} |
{ declined: false; reason: string; } {
  if (blockedReason && answer) {
    return { declined: false, reason: "--blocked and --answer are two different releases (a finding vs. a ruling owed); give one" };
  }
  const repo = tracker?.repo ?? REPO;
  const before = fetchLabels(issueNumber, { repo });
  const status = claimStatus(before.labels);
  const ownershipReason = declineOwnershipReason(status, mySession);
  if (ownershipReason) return { declined: false, reason: ownershipReason };
  const recorded = claimedObjects({ labels: before.labels, comments: fetchComments(issueNumber, { repo }) });
  const landed: string[] = [];
  return withLandedWrites(issueNumber, landed, () => releaseRow(issueNumber,
    { run, moveStatus, blockedReason, removeWorktree, keepWorktree, predecessorGone, answer, mySession, before, status, recorded, landed, recordGone, tracker }));
}

/**
 * Pure: may `mySession` decline this row at all, given its labels?
 * @param status the row's claim status
 * @param status.claimed whether the row is claimed
 * @param status.sessions the sessions holding it
 * @param mySession the session asking to decline
 * @returns a refusal reason, or `null` to proceed
 */
function declineOwnershipReason(status: { claimed: boolean; sessions: string[]; }, mySession: string): string | null {
  if (!status.claimed) return "row is not claimed -- nothing to decline";
  if (status.sessions.length > 1) {
    return `row carries multiple session labels (${status.sessions.join(", ")}) -- an unresolved race, `
      + "not a single decline; resolve it by hand";
  }
  if (!status.sessions.includes(mySession)) {
    const by = status.sessions.length > 0 ? status.sessions.join(", ") : "someone (no session label recorded yet)";
    return `row is held by ${by}, not ${mySession} -- refusing to release a claim that is not this session's`;
  }
  return null;
}

/**
 * Pure: the branch and worktree a row records, preferring the claim comment and falling back to a `branch:` or `worktree:` label written before the comment existed.
 * The label is only ever read, and the fallback can go once no open row carries one: until then, dropping it would leave a stale worktree label unread and skip removing the directory it names.
 * @param given the row's labels and comments
 * @param given.labels the row's labels
 * @param given.comments the row's comment bodies, oldest first
 */
function claimedObjects({ labels, comments }: { labels: string[]; comments: string[]; }): { branch: string | null; worktree: string | null; } {
  const fromComment = claimRecordFrom(comments);
  if (fromComment.recorded) {
    return { branch: fromComment.branch, worktree: fromComment.worktree, ...(fromComment.nothing ? { nothing: true } : {}) };
  }
  const labelled = claimStatus(labels);
  return { branch: labelled.branch, worktree: labelled.worktree };
}

/**
 * Pure: the branch and worktree the newest claim-record comment names, or nulls when none does.
 * Newest wins, and only comments carrying the marker are read: a row can be claimed, released and claimed again, and each of those appended its own record.
 * @param comments comment bodies, oldest first, as the REST comments list returns them
 * @returns the branch, the worktree and whether a record was found; `nothing` is present only for a nothing-claim, and `scope` is `null` for no record, a release, or a claim written before the line existed
 */
export function claimRecordFrom(comments: string[]): { branch: string | null; worktree: string | null; recorded: boolean; scope: string | null; nothing?: true; } {
  const records = comments.filter((c) => c.includes(CLAIM_RECORD_MARKER));
  const newest = records.at(-1);
  if (newest === undefined) return { branch: null, worktree: null, recorded: false, scope: null };
  const read = (key: string) => {
    const match = new RegExp(`^${key}\\s*(.+)$`, "m").exec(newest);
    return match ? match[1].trim() : null;
  };
  return { branch: read(CLAIM_RECORD_BRANCH), worktree: read(CLAIM_RECORD_WORKTREE), recorded: true, scope: claimedScopeOf(comments),
    ...(read(CLAIM_RECORD_NOTHING) === null ? {} : { nothing: true }) };
}

/**
 * The row's comment bodies, oldest first: the thread `claimRecordFrom` reads the recorded branch and worktree out of.
 * It throws rather than returning null on a failed read, because `declineRow` decides which directory to remove from this: a read that silently became "no worktree recorded" would skip the removal and report a clean decline.
 * REST rather than GraphQL, since an exhausted GraphQL pool refuses; the last 100 comments are kept, as GraphQL gave them.
 * @param issueNumber the row's number
 * @param deps the tracker to read
 * @param deps.repo the tracker the row lives in, the first one by default
 */
export function fetchClaimComments(issueNumber: number, { repo = REPO }: { repo?: string; } = {}): string[] {
  let read: ReturnType<CodeHostRows["readRestComments"]>;
  try {
    read = rows().readRestComments({ repo, number: issueNumber, run: claimGh });
  } catch (cause) {
    if (cause instanceof PluginActivationRefusal) throw cause;
    throw new Error(`row-claim: could not read issue #${issueNumber}'s comments from ${repo} -- refusing `
      + `to guess what branch or worktree its claim recorded${ghSaid(cause)}. ${(cause as Error).message}`,
    { cause });
  }
  if ("unreadable" in read) throw new Error(read.unreadable);
  return read.comments;
}

/**
 * Claims a tree that already holds work: it re-stamps the tree to the claimant and claims with the branch and worktree recorded, and creates nothing.
 * A claim that loses its race leaves the tree where it found it, re-stamped back to its previous owner, because the tree holds somebody's unpushed work and `undoCreatedWorktree` would destroy it. The adopted branch's own pull request is not a competitor for the row, even when it declares `Closes: none`.
 * @param issueNumber the row's number
 * @param mySession the session taking the tree
 * @param given the adoption's inputs
 * @param given.branch the branch the tree is on
 * @param given.worktree the tree being adopted
 * @param given.adopt the session that owned the tree
 * @param given.run the function that runs commands
 * @param given.stamp stamps a worktree with its owning session
 * @param given.claim the claim to make
 * @param given.claimDeps the claim's own inputs
 */
function adoptWorktree(issueNumber: number, mySession: string, { branch, worktree, adopt, run, stamp, claim, claimDeps }: {
        branch: string; worktree: string; adopt: string; run: typeof defaultRun;
        stamp: (worktree: string, session: string) => void; claim: typeof claimRow; claimDeps: Parameters<typeof claimRow>[2];
    }): ReturnType<typeof claimRow> {
  const landed: string[] = [];
  return withLandedWrites(issueNumber, landed, () => {
    stamp(worktree, mySession);
    landed.push(`re-stamped ${worktree} from ${adopt} to ${mySession}`);
    const result = claim(issueNumber, mySession, { run, ...claimDeps, branch, worktree, adoptedBranch: branch });
    if (result.claimed) return result;
    stamp(worktree, adopt);
    return { claimed: false, reason: `${result.reason} -- the adopted worktree ${worktree} was left in place, with its work, and re-stamped \`${adopt}\`` };
  });
}

/**
 * Provisions a new worktree from the committed pnpm lockfile, because `git worktree add` makes a tree with no `node_modules` and a fresh worker's first command would fail. It answers the word the claim's line carries.
 * It never throws: the claim is already made and the row is the worker's, so a failed install is reported, where the worker's first command would otherwise fail with no word of why. `--ignore-scripts` keeps a claim from running a package's lifecycle scripts as a side effect.
 * @param tree the worktree to provision
 * @param given the install's tools
 * @param given.exec runs a command in a directory
 * @param given.exists whether a path exists
 * @returns `installed`, `install failed: …`, `not ready: …`, or `null` when nothing was needed
 */
function installLockedDependencies(tree: string, { exec, exists }: { exec: typeof defaultExec; exists: (path: string) => boolean; }): string | null {
  if (!exists(join(tree, "pnpm-lock.yaml")) || exists(join(tree, "node_modules"))) return null;
  try {
    const { command, args } = pnpmCliInvocation(["install", "--frozen-lockfile", "--ignore-scripts"]);
    exec(command, args, { cwd: tree });
  } catch (cause) {
    return `install failed: ${firstErrorLine(cause)}`;
  }
  const reason = notReadyReason(tree, { exec, exists });
  return reason === null ? "installed" : `not ready: ${reason}`;
}

/**
 * The first line of a failure that says what went wrong: an error-looking line of stderr, stdout or the message, else the first line there is.
 * @param cause the error a failed command threw
 */
function firstErrorLine(cause: unknown): string {
  const failed = cause as { stderr?: unknown; stdout?: unknown; message?: unknown; };
  const lines = [failed.stderr, failed.stdout, failed.message].flatMap((text) => String(text ?? "").split("\n").map((line) => line.trim()).filter(Boolean));
  return (lines.find((line) => /\bERR(?:_|!|\b)|error/i.test(line)) ?? lines[0] ?? "no output").slice(0, 200);
}

/**
 * The readiness probe: what a worker's first command needs, which is `node_modules/.bin/rstest` and a trivial `node --test` file that runs in the tree. Node 24 strips types, so `tsx`, which is not a dependency, is not the probe.
 * The probe file lives in a scratch directory, never in the tree, so a claim leaves the worktree clean.
 * @param tree the worktree to probe
 * @param given the probe's tools
 * @param given.exec runs a command in a directory
 * @param given.exists whether a path exists
 * @returns what failed, or `null` when the tree is ready
 */
function notReadyReason(tree: string, { exec, exists }: { exec: typeof defaultExec; exists: (path: string) => boolean; }): string | null {
  if (!exists(join(tree, "node_modules", ".bin", "rstest"))) return "node_modules/.bin/rstest is missing";
  const scratch = mkdtempSync(join(tmpdir(), "row-claim-probe-"));
  try {
    const probe = join(scratch, "ready.test.mjs");
    writeFileSync(probe, "import { test } from \"node:test\";\ntest(\"ready\", () => {});\n");
    exec(process.execPath, ["--test", probe], { cwd: tree });
    return null;
  } catch (cause) {
    return `\`node --test\` did not run: ${firstErrorLine(cause)}`;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/**
 * How the claim takes its branch, asked again after the fetch because the fetch is what moves `origin/main`. `worktreeTargetReason` has already let the name through, and this says which of three ways it goes:
 *   - `new`: no such local branch, so `-b` makes it from `origin/main`;
 *   - `replaced`: a leftover that holds nothing (merged into `origin/main`, held by no tree), so `-B` recreates the name; the tip is returned, and it must be an ancestor of `origin/main`, or the recreate would be the loss the refusal exists to prevent;
 *   - `adopted`: this row's own unmerged work (see `isOwnRowBranch`), checked out as it is, its commits kept.
 * Anything else throws before any write: recreating or adopting a name nobody can account for is the loss the refusal exists to prevent.
 * @param branch the branch the claim names
 * @param issueNumber the row
 * @param run the function that runs commands
 */
function branchTaking(branch: string, issueNumber: number, run: typeof defaultRun): { how: "new"; } | { how: "replaced"; tip: string; } | { how: "adopted"; } {
  const tip = localBranchTip(branch, run);
  if (tip === null) return { how: "new" };
  const reading = localBranchReading(branch, run);
  if (reading.exists && reading.free) return { how: "replaced", tip };
  const isAdoptable = reading.exists && !reading.free && !reading.held && isOwnRowBranch(branch, issueNumber, run);
  if (isAdoptable) return { how: "adopted" };
  throw new Error(`row-claim: --branch=${branch} exists locally and is not free to recreate after the fetch: `
    + `${reading.exists ? reading.why : "it vanished"}. Nothing was written.`);
}

/**
 * Is the existing local `branch` this row's own work, to be adopted in place rather than refused? Yes when an earlier claim record of the row names it, or when its trailing number is this row's and origin holds it.
 * A claim record that cannot be read is "no": the owner is unknown, so the refusal stands.
 * @param branch the local branch
 * @param issueNumber the row
 * @param run the function that runs commands
 */
function isOwnRowBranch(branch: string, issueNumber: number, run: typeof defaultRun): boolean {
  try {
    if (claimedBranchesOf(fetchClaimComments(issueNumber)).includes(branch)) return true;
    return rowNumberOfBranch(branch) === issueNumber
      && gitRefExists(["ls-remote", "--exit-code", "--heads", "origin", branch], 2, `branch ${branch} on origin`, run);
  } catch {
    return false;
  }
}

/**
 * The row a branch name is for: its trailing `-<n>`, where the standard `agent/<slug>-<repo>-<n>` form ends.
 * @param branch the branch name
 * @returns the row number, or `null` when the name carries none
 */
function rowNumberOfBranch(branch: string): number | null {
  const match = /-(\d+)$/.exec(branch);
  return match ? Number(match[1]) : null;
}

/**
 * `git` answering "no such ref" (`absentStatus`) is false, and a zero exit is true. Any other failure throws, because "could not ask" is not "absent", and creating a branch on a guess is how the incident started.
 * @param args the git arguments
 * @param absentStatus the exit status that means the ref is absent
 * @param what what is being asked about, for the message
 * @param run the function that runs commands
 * @returns whether the ref exists
 */
function gitRefExists(args: string[], absentStatus: number, what: string, run: typeof defaultRun): boolean {
  try {
    run("git", args);
    return true;
  } catch (cause) {
    if (exitStatusOf(cause) === absentStatus) return false;
    throw new Error(`row-claim: could not ask git whether ${what} exists -- refusing to create it on a guess. `
      + `${(cause as Error).message}`, { cause });
  }
}

/**
 * The exit status a failed command carries, or `null` when it carries none.
 * @param error the thrown error
 */
function exitStatusOf(error: unknown): number | null {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === "number" ? status : null;
}

/**
 * Every branch a claim record names, oldest first. A release names none, so every record is read, not only the newest: a row claimed, released and claimed again names its first branch only in the first record.
 * @param comments comment bodies, oldest first
 * @returns the branch names, oldest first
 */
function claimedBranchesOf(comments: string[]): string[] {
  const key = new RegExp(`^${CLAIM_RECORD_BRANCH}\\s*(.+)$`, "m");
  return comments.filter((c) => c.includes(CLAIM_RECORD_MARKER)).flatMap((record) => {
    const match = key.exec(record);
    return match ? [match[1].trim()] : [];
  });
}

/**
 * The tip of `refs/heads/<branch>`, or `null` when there is no such branch. Any other failure throws: creating a branch on a guess is how the incident started.
 * @param branch the local branch
 * @param run the function that runs commands
 * @returns the tip commit, or `null`
 */
function localBranchTip(branch: string, run: typeof defaultRun): string | null {
  try {
    return String(run("git", ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`])).trim();
  } catch (cause) {
    if (exitStatusOf(cause) === 1) return null;
    throw new Error(`row-claim: could not ask git whether branch ${branch} locally exists -- refusing to create it on a guess. `
      + `${(cause as Error).message}`, { cause });
  }
}

/**
 * What a local branch of the claim's name holds, so that a leftover holding nothing is not a collision. A multi-slice row leaves its first slice's branch behind after its pull request merges, and the next claim for the row derives the same name.
 * The test is the loss the refusal guards against: the tip must be an ancestor of `origin/main`, so recreating the name loses no commit, and no worktree may hold the branch. Any reading that is not free refuses, and one git cannot answer is never free.
 * `origin/main` is the ref as this clone last fetched it, so a stale one refuses a branch that is in fact merged and never frees one that is not.
 * @param branch the local branch
 * @param run the function that runs commands
 */
function localBranchReading(branch: string, run: typeof defaultRun): { exists: false; } | { exists: true; free: true; tip: string; } | { exists: true; free: false; held: boolean; why: string; } {
  const tip = localBranchTip(branch, run);
  if (tip === null) return { exists: false };
  const holder = worktreeHolding(branch, run);
  const merged = mergedIntoMain(branch, run);
  const standing = merged.merged ? "merged into origin/main" : merged.why;
  if (holder.held) return { exists: true, free: false, held: true, why: `${standing}, and held by the worktree ${holder.path ?? holder.why}` };
  if (!merged.merged) return { exists: true, free: false, held: false, why: standing };
  return { exists: true, free: true, tip };
}

/**
 * Is the tip of the local `branch` an ancestor of `origin/main`? A "no" counts the commits it is ahead by; a git failure is its own answer, never a yes.
 * @param branch the local branch
 * @param run the function that runs commands
 */
function mergedIntoMain(branch: string, run: typeof defaultRun): { merged: true; } | { merged: false; why: string; } {
  try {
    run("git", ["merge-base", "--is-ancestor", `refs/heads/${branch}`, "origin/main"]);
    return { merged: true };
  } catch (cause) {
    if (exitStatusOf(cause) !== 1) {
      return { merged: false, why: `NOT known to be merged into origin/main (git could not say: ${(cause as Error).message.split("\n")[0]})` };
    }
  }
  try {
    const ahead = String(run("git", ["rev-list", "--count", `origin/main..refs/heads/${branch}`])).trim();
    return { merged: false, why: `NOT merged into origin/main, ${ahead} commit(s) ahead` };
  } catch {
    return { merged: false, why: "NOT merged into origin/main (the commits ahead could not be counted)" };
  }
}

/**
 * The worktree whose HEAD is `refs/heads/<branch>` (`git worktree list --porcelain`, the main one included). A listing git cannot give is `held` with no path, never "not held".
 * @param branch the local branch
 * @param run the function that runs commands
 */
function worktreeHolding(branch: string, run: typeof defaultRun): { held: false; } | { held: true; path?: string; why: string; } {
  let listing: string;
  try {
    listing = String(run("git", ["worktree", "list", "--porcelain"]));
  } catch (cause) {
    return { held: true, why: `(git could not list the worktrees: ${(cause as Error).message.split("\n")[0]})` };
  }
  for (const entry of listing.split(/\n\n+/)) {
    const lines = entry.split("\n");
    if (!lines.includes(`branch refs/heads/${branch}`)) continue;
    const path = lines.find((line) => line.startsWith("worktree "))?.slice("worktree ".length);
    return { held: true, path, why: "(a worktree)" };
  }
  return { held: false };
}

/**
 * A claim that did not win leaves nothing behind: the worktree and branch this call created a moment ago are removed. A removal that fails is said, never swallowed.
 * This is the one remover that does not ask the row's claim, because the claim was lost, so the row carries the winner's session label by construction; what makes it safe is that `worktreeTargetReason` refused an existing path before this call made the tree. It still writes its line, which is how a later reader tells this remover from a prune.
 * An adopted branch is the row's own work with commits no remote may hold, so removing the tree keeps the branch, which `-D` would lose.
 * @param given the tree this call created
 * @param given.branch the branch it was created on
 * @param given.worktree the path it was created at
 * @param given.keepBranch whether the branch stays, because it was adopted with its commits
 * @param run the function that runs commands
 * @param record writes the removal log line
 * @returns what happened, said in words
 */
function undoCreatedWorktree({ branch, worktree, keepBranch = false }: { branch: string; worktree: string; keepBranch?: boolean; }, run: typeof defaultRun, record = recordRemoval): string {
  const line = { path: worktree, branch, caller: CALLER, reason: "the claim did not win; removing the tree this call created" };
  try {
    record({ ...line, event: "removing" });
    run("git", ["worktree", "remove", "--force", worktree]);
    record({ ...line, event: "removed" });
    if (keepBranch) return `the worktree ${worktree} it had just checked out was removed, and branch ${branch} was KEPT: it is this row's own work`;
    run("git", ["branch", "-D", branch]);
    return `the worktree ${worktree} and branch ${branch} it had just created were removed`;
  } catch (cause) {
    return `the worktree ${worktree} and branch ${branch} it had just created could NOT be removed: `
      + `${(cause as Error).message}`;
  }
}

/**
 * A keyed claim that threw after its tree was made is undone in the same call: its labels are taken back by the tool's own release, keeping the tree, and the tree is removed with the remover that does not ask the row's claim.
 * The error says which of the two happened. A step that cannot be undone is said, never dropped, so the caller reads the row before it retries.
 * @param cause the error the claim threw
 * @param given the claim's inputs
 * @param given.issueNumber the row
 * @param given.mySession the session that claimed it
 * @param given.branch the branch the tree is on
 * @param given.worktree the tree this call made
 * @param given.run the function that runs commands
 * @param given.tracker the tracker the row lives in
 * @param given.release the decline that takes the labels back
 * @param given.landed the writes so far, appended as they succeed
 * @param given.keepBranch whether the branch stays, because it was adopted with its commits
 */
function takenBack(cause: unknown, { issueNumber, mySession, branch, worktree, run, tracker, release, landed, keepBranch }: {
        issueNumber: number; mySession: string; branch: string; worktree: string; run: typeof defaultRun; tracker: Tracker;
        release: typeof declineRow; landed: string[]; keepBranch: boolean;
    }): Error {
  const written = landedWritesOf(cause);
  landed.push(...(written ?? []));
  const notes: string[] = [];
  if (written !== null) {
    try {
      const released = release(issueNumber, mySession, { run, tracker, keepWorktree: true });
      notes.push(released.declined
        ? `the row's labels in ${tracker.repo} were taken back (released as ${mySession})`
        : `the row's labels in ${tracker.repo} could NOT be taken back: ${released.reason}`);
    } catch (releaseCause) {
      notes.push(`the row's labels in ${tracker.repo} could NOT be taken back: ${(releaseCause as Error).message}`);
    }
  }
  notes.push(undoCreatedWorktree({ branch, worktree, keepBranch }, run));
  landed.push(`UNDONE in the same call: ${notes.join("; ")}`);
  return new Error(`${(cause as Error).message} -- UNDONE IN THE SAME CALL: ${notes.join("; ")}`, { cause });
}

/**
 * The refusal, before any write, when the target path exists, or the target branch exists locally or on origin. Each of the three names its owner where one is recorded: the path's owner stamp and the branch's claim record.
 * The fourth check is asked of the row rather than of the name the claimer typed, and names no owner, so that it spends no GraphQL: an owner read here would spend the pool whose exhaustion is the case this guard exists for.
 * A row's own unmerged branch is adopted in place and returns before the origin checks would refuse it; a tree standing on the branch is still a refusal, since two trees would share one branch.
 * @param target the claim's target
 * @param target.branch the branch the claim names
 * @param target.worktree the path the claim names
 * @param target.issueNumber the row
 * @param target.adopt the session whose existing tree this claim takes in place, when one
 * @param target.mySession the claimant, so a refusal over its own tree can say which cleanliness reading failed
 * @param deps the reads it makes
 * @param deps.run the function that runs commands
 * @param deps.exists whether a path exists
 * @param deps.owner the session stamped on a worktree, when one is
 * @returns the refusal, or null to go ahead
 */
export function worktreeTargetReason({ branch, worktree, issueNumber, adopt, mySession }: { branch: string; worktree: string; issueNumber: number; adopt?: string; mySession?: string; }, { run = defaultRun, exists = existsSync, owner = worktreeOwner }: { run?: typeof defaultRun; exists?: (path: string) => boolean; owner?: (worktree: string) => string | null; } = {}): string | null {
  if (adopt !== undefined) return adoptionReason({ branch, worktree, adopt }, { run, exists, owner });
  if (exists(worktree)) {
    const who = owner(worktree);
    return `--worktree=${worktree} ALREADY EXISTS, ${who ? `stamped by \`${who}\`` : "UNSTAMPED (nobody recorded an owner, which is not the same as free)"}. `
      + "Refusing before any write: a claim that went on would act inside a tree it did not create."
      + ownTreeRemedy({ worktree, branch, who, mySession }, run);
  }
  const local = localBranchReading(branch, run);
  if (local.exists && !local.free) {
    if (!local.held && isOwnRowBranch(branch, issueNumber, run)) return null;
    return `--branch=${branch} ALREADY EXISTS locally (${branchOwnerText(branch)}), ${local.why}. Refusing before any write.`
      + (local.held ? "" : localBranchRemedy(branch, issueNumber));
  }
  if (gitRefExists(["ls-remote", "--exit-code", "--heads", "origin", branch], 2, `branch ${branch} on origin`, run)) {
    return `--branch=${branch} ALREADY EXISTS on origin (${branchOwnerText(branch)}). Refusing before any write.`;
  }
  const rowBranches = rowBranchesOnOrigin(issueNumber, run);
  if (rowBranches.length > 0) return rowBranchRefusal(issueNumber, rowBranches);
  return null;
}

/**
 * The refusal for a row whose work may already be on `origin` under a branch nobody here named. It must be followable, and "claim it again with `--branch=<that branch>`" is not, since the check would refuse that too; so it names the real exits, including one for a trailing number that is a coincidence.
 * It names no owner and reads no claim record, because reading one would spend the GraphQL pool in the outage this guard exists for: a stale row means that pool is gone. `git log origin/<branch>` says whose work it is without spending anything.
 * @param issueNumber the row
 * @param found the row's branches on origin, with their heads
 */
function rowBranchRefusal(issueNumber: number, found: { branch: string; head: string; }[]): string {
  const named = found.map(({ branch, head }) => `\`${branch}\` at ${head}`).join("; ");
  return `origin ALREADY HOLDS ${found.length === 1 ? "a branch" : `${found.length} branches`} for row #${issueNumber}: `
    + `${named}. Refusing before any write: this row's work may already be pushed, and the board cannot show it -- `
    + "opening the PR that would is the one act that spends GraphQL, so a row goes stale precisely when the pool is "
    + "gone (#2014). This refusal therefore reads no claim record and asks no API; what to do next, after reading the "
    + `work with \`git fetch origin && git log origin/${found[0].branch}\` and `
    + `\`git diff origin/main...origin/${found[0].branch}\`: `
    + "if it is YOUR OWN earlier work, finish it on that branch and open its PR -- you do not need a fresh claim; "
    + "if it is another session's, leave this row alone, say on the row that the branch exists, and take another row; "
    + `if its trailing -${issueNumber} is a coincidence rather than this row's work, delete that branch on origin and `
    + "claim again.";
}

/**
 * Every branch `origin` holds whose name ends `-<issueNumber>`, whatever the claimer chose to call theirs. `ls-remote` spends no GraphQL, which is the point: the board goes stale exactly when the pool is exhausted and no pull request could be opened, so a detector that spent the pool would be blind in that same outage.
 * The gate reads the same listing under a different failure policy, deliberately, so this function keeps its own: a listing that fails throws, since "could not ask origin" is not "the row has no branch".
 * @param issueNumber the row
 * @param run the function that runs commands
 */
function rowBranchesOnOrigin(issueNumber: number, run: typeof defaultRun): { branch: string; head: string; }[] {
  let listing: string;
  try {
    listing = run("git", [...LS_REMOTE_ARGS]);
  } catch (cause) {
    throw new Error(`row-claim: could not ask origin which branches it holds for row #${issueNumber} -- refusing to `
      + `claim on a guess. ${(cause as Error).message}`, { cause });
  }
  return branchesForRow(listing, issueNumber);
}

/**
 * Who a branch belongs to, as far as the tracker records: the claim record of the row its trailing number names.
 * A read that fails says so; it is never turned into an owner or into "nobody".
 * @param branch the branch whose owner is asked for
 */
function branchOwnerText(branch: string): string {
  const match = /-(\d+)$/.exec(branch);
  if (!match) return "its name carries no row number, so there is no claim record to name an owner";
  const row = Number(match[1]);
  try {
    const comments = fetchClaimComments(row);
    const session = claimRecordSession(comments);
    if (claimRecordFrom(comments).branch === branch && session) return `row #${row}'s claim record names \`${session}\``;
    return `row #${row}'s newest claim record does not name this branch`;
  } catch (cause) {
    return `row #${row}'s claim record could not be read: ${(cause as Error).message}`;
  }
}

/**
 * The session the newest claim-record comment was written by, or `null` for no record and for a release, which names who released it and claims nothing.
 * @param comments comment bodies, oldest first
 */
function claimRecordSession(comments: string[]): string | null {
  const newest = comments.filter((c) => c.includes(CLAIM_RECORD_MARKER)).at(-1);
  if (newest === undefined) return null;
  const match = /\*\*Claim record\*\* -- claimed by `([^`]+)`/.exec(newest);
  return match ? match[1] : null;
}

/**
 * The remedy that works for an existing local branch this row does not own. A branch carrying this row's number that origin does not hold is pushed, and a pushed one is adopted; any other is another row's work, which that row keeps or which is deleted if nothing on it is wanted.
 * @param branch the local branch
 * @param issueNumber the row
 * @returns the remedy line
 */
function localBranchRemedy(branch: string, issueNumber: number): string {
  if (rowNumberOfBranch(branch) === issueNumber) {
    return ` Its trailing -${issueNumber} is this row's and origin does not hold it: push it (\`git push origin ${branch}\`) and claim again, `
      + `and it is adopted as this row's own work. If the number is a coincidence, delete it (\`git branch -D ${branch}\`) and claim again.`;
  }
  return " Its name is not this row's and no claim record of this row names it: leave it to the row it belongs to, or, if nothing on it is "
    + `wanted, delete it (\`git branch -D ${branch}\`) and claim again.`;
}

/**
 * The one case in which a claim may go on inside a tree it did not create: `--adopt=<session>` names the session that made it, which a stalled holder's kept worktree requires, since the next instance for the row starts in it.
 * The exception is narrow: the named session must be the one the stamp names, so a tree stamped by anybody else, or by nobody, is still refused; and the tree must already be on the branch the claim records, so it cannot be pointed at a different one.
 * @param given the claim's flags
 * @param given.branch the branch the claim names
 * @param given.worktree the tree the claim names
 * @param given.adopt the session whose tree is adopted
 * @param deps the reads it makes
 * @param deps.run the function that runs commands
 * @param deps.exists whether a path exists
 * @param deps.owner the session stamped on a worktree, when one is
 * @returns the refusal, or null to go ahead
 */
function adoptionReason({ branch, worktree, adopt }: { branch: string; worktree: string; adopt: string; }, { run, exists, owner }: { run: typeof defaultRun; exists: (path: string) => boolean; owner: (worktree: string) => string | null; }): string | null {
  if (!exists(worktree)) {
    return `--adopt=${adopt} names ${worktree}, which does not exist -- there is nothing to adopt. Refusing before any write.`;
  }
  const who = owner(worktree);
  if (who !== adopt) {
    return `--worktree=${worktree} is ${who ? `stamped by \`${who}\`, not \`${adopt}\`` : "UNSTAMPED (nobody recorded an owner)"}. `
      + "Refusing before any write (#1432): only the tree of the session --adopt names may be claimed in place.";
  }
  const head = headBranchOf(worktree, run);
  if (head !== branch) {
    return `--worktree=${worktree} is on ${head === null ? "no branch (detached)" : `\`${head}\``}, not --branch=${branch}. `
      + "Refusing before any write: an adopted tree keeps the branch its work is on.";
  }
  return null;
}

/**
 * The branch checked out in a worktree, or `null` when it is detached or cannot be read.
 * @param worktree the directory to read
 * @param run the function that runs commands
 * @returns the branch checked out there, `null` when detached or unreadable
 */
function headBranchOf(worktree: string, run: typeof defaultRun): string | null {
  try {
    return String(run("git", ["-C", worktree, "symbolic-ref", "--short", "HEAD"])).trim() || null;
  } catch {
    return null;
  }
}

/**
 * The sentence a refusal over the claimant's own tree ends with: which cleanliness reading failed, and the two exits. It is empty for anyone else's tree, since the reading is the claimant's to act on only where the tree is theirs.
 * @param given the tree and the claimant
 * @param given.worktree the tree
 * @param given.branch the branch the claim names
 * @param given.who the session stamped on the tree, when one is
 * @param given.mySession the claimant
 * @param run the function that runs commands
 */
function ownTreeRemedy({ worktree, branch, who, mySession }: { worktree: string; branch: string; who: string | null; mySession?: string; }, run: typeof defaultRun): string {
  if (!mySession || who !== mySession) return "";
  const reading = worktreeCleanliness({ worktree, branch }, { run });
  if (reading.clean) return " The tree is the claimant's own and reads clean, so it is adopted without a flag; this refusal is for another reason.";
  return ` It is YOUR OWN tree and is not adopted automatically, because ${reading.why}. Push or discard that work, or re-run with `
    + `--adopt=${mySession} to take the tree and its work in place.`;
}

/**
 * Is this tree provably losing nothing if a claim goes on inside it? Four readings each name a way work could be lost: a tracked file modified or staged, an untracked file, HEAD ahead of `origin/main`, and the claim branch's tip not an ancestor of `origin/main`. The last differs from the third when HEAD is detached elsewhere while the branch holds commits, which a HEAD-only reading calls clean.
 * The first reading that fails is named. Gitignored files are not read, which is safe here only because an adoption deletes nothing; the owner stamp is not work, though a tree cut before it was gitignored would otherwise read dirty.
 * A reading git cannot answer is not clean: "could not ask" is never "clean".
 * @param given the tree and the branch it is judged on
 * @param given.worktree the tree
 * @param given.branch the claim branch, else the one checked out there
 * @param deps the reads it makes
 * @param deps.run the function that runs commands
 */
export function worktreeCleanliness({ worktree, branch }: { worktree: string; branch?: string; }, { run = defaultRun }: { run?: typeof defaultRun; } = {}): { clean: true; } | { clean: false; why: string; } {
  const git = (...args: string[]) => String(run("git", ["-C", worktree, ...args]));
  try {
    const lines = git("status", "--porcelain").split("\n").filter(Boolean);
    const untracked = lines.filter((line) => line.startsWith("??") && line !== `?? ${OWNER_FILE}`);
    const tracked = lines.filter((line) => !line.startsWith("??"));
    if (tracked.length > 0) return { clean: false, why: `it has uncommitted changes to tracked files (${tracked.slice(0, 5).join("; ")})` };
    if (untracked.length > 0) return { clean: false, why: `it has untracked files (${untracked.slice(0, 5).join("; ")})` };
    const ahead = Number(git("rev-list", "--count", "origin/main..HEAD").trim());
    if (ahead > 0) return { clean: false, why: `HEAD is ${ahead} commit(s) ahead of origin/main` };
    const tip = branch ?? headBranchOf(worktree, run);
    if (tip !== null && branchTipIsUnpushed(worktree, tip, run)) {
      return { clean: false, why: `branch \`${tip}\`'s tip is not an ancestor of origin/main (unpushed commits)` };
    }
    return { clean: true };
  } catch (cause) {
    return { clean: false, why: `git could not answer (${(cause as Error).message.split("\n")[0]}), and "could not ask" is not "clean"` };
  }
}

/**
 * True when the local branch exists and its tip is not an ancestor of `origin/main`. A branch that does not exist has no tip to lose, since exit 1 of both reads is "no"; any other failure throws, because "could not ask" is not "absent".
 * @param worktree the worktree the branch is read in
 * @param branch the local branch
 * @param run the function that runs commands
 */
function branchTipIsUnpushed(worktree: string, branch: string, run: typeof defaultRun): boolean {
  const ref = `refs/heads/${branch}`;
  if (!gitRefExists(["-C", worktree, "rev-parse", "--verify", "--quiet", ref], 1, `branch ${branch} in ${worktree}`, run)) return false;
  try {
    run("git", ["-C", worktree, "merge-base", "--is-ancestor", ref, "origin/main"]);
    return false;
  } catch (cause) {
    if (exitStatusOf(cause) === 1) return true;
    throw cause;
  }
}

/**
 * The live worktree count of the checkout `run` is in, the main one included: one `worktree` line per entry of `git worktree list --porcelain`. A listing git cannot give throws, since a count that cannot be read is not a count under the cap.
 * @param run the function that runs commands
 */
function liveWorktreeCount(run: typeof defaultRun): number {
  let listing: string;
  try {
    listing = String(run("git", ["worktree", "list", "--porcelain"]));
  } catch (cause) {
    throw new Error(`row-claim: could not count the live worktrees -- refusing to create one on a guess. ${(cause as Error).message}`, { cause });
  }
  return listing.split("\n").filter((line) => line.startsWith("worktree ")).length;
}

/**
 * The refusal at the cap, before any write. It names the count and the prune, since a claim creates a worktree and only the prune brings the count down.
 * @param live the live worktree count
 */
function worktreeCapReason(live: number): string {
  return `this checkout holds ${live} live worktrees, at or over the cap of ${WORKTREE_CAP} (agent-org#1036). Refusing before any write: `
    + "a claim creates a worktree, and the count falls only when the prune removes some. Run the prune "
    + "(`pnpm run worktrees:prune -- --apply`, the form the hourly unit runs), then claim again.";
}

/**
 * Marks a row taken the moment it is handed to a session, so a second dispatch in the same window sees it on the board rather than reading it unclaimed. It writes `in-progress` and the session label only: `started` is not set, so `check` can report "dispatched but not started".
 * @param issueNumber the row
 * @param mySession the session the row is handed to
 * @param deps the reads and writes it makes, all optional
 * @param deps.run the function that runs commands
 * @param deps.moveStatus moves the row's Status view
 * @param deps.tracker the tracker the row lives in
 */
export function dispatchRow(issueNumber: number, mySession: string, deps: { run?: typeof defaultRun; moveStatus?: typeof moveProjectStatus; tracker?: Tracker; } = {}) {
  return writeRowLabels(issueNumber, mySession, [], deps);
}

/**
 * The roles the drain holds back at the moment of this claim, the same `activeDrain` the router reads, so the offer and the refusal cannot disagree. It is read at the CLI and not inside the library functions, so a caller handing `claimRow` a session gets the claim's other rules and not a fact about this host's ledger.
 * It fails open and says so: a claim guard that stops every claim when a file is unreadable gets bypassed and then never consulted, and a lifted drain costs one avoidable claim while a stuck one strands the row.
 * @returns the roles held back, `[]` when none or when the drain cannot be read
 */
function drainedNow(): string[] {
  try {
    return activeDrain({ cycles: sparePathsFrom(ledgerPathFrom([])).cycles });
  } catch (error) {
    process.stderr.write(`row-claim: could not read the drain (${String((error as any)?.message ?? error)
      .split("\n")[0]}) -- claiming as though it were lifted (#2324).\n`);
    return [];
  }
}

/**
 * Whether the asking session is a persistent seat, read at the CLI as `drainedNow` is. It fails open and says so, like the drain: a claim guard that stops every claim when the roster is unreadable gets bypassed and then never consulted.
 * @param mySession the session asking
 * @returns whether the session is a persistent seat
 */
function persistentNow(mySession: string): boolean {
  try {
    return isPersistentRole(mySession);
  } catch (error) {
    process.stderr.write(`row-claim: could not read the roster's persistent seats (${String((error as any)?.message ?? error)
      .split("\n")[0]}) -- claiming as though ${mySession} were not one (#3415).\n`);
    return false;
  }
}

/**
 * What the asking session's instance holds or has held, read at the CLI as `drainedNow` is, so the rule takes a fact and not a host's files. Only a spare is asked about, since the mark is the roster's and a standing engineer is never refused.
 * The rows are the registry beside the wake ledger, which outlives a row's session label, plus the open rows labelled with the session now. It fails open and says so: a claim guard that stops every claim when a file or the API is unreadable gets bypassed and then never consulted.
 * @param mySession the session asking
 * @param issueNumber the row being claimed
 * @returns what the instance holds: whether it is a spare, and its rows
 */
function instanceNow(mySession: string, issueNumber: number): { spare: boolean; rows: number[]; } {
  try {
    if (!isSpareRole(mySession)) return { spare: false, rows: [] };
    const registry = readSpareRegistry(sparePathsFrom(ledgerPathFrom([])).registry);
    const labelled = lookupOtherHeldIssues(mySession, issueNumber);
    if (labelled === null) {
      process.stderr.write(`row-claim: could not read the rows ${mySession} holds -- using only the registry (#2407).\n`);
    }
    return { spare: true, rows: [...(registry[mySession]?.rows ?? []), ...(labelled ?? [])] };
  } catch (error) {
    process.stderr.write(`row-claim: could not read the instance's rows (${String((error as any)?.message ?? error)
      .split("\n")[0]}) -- claiming as though it held none (#2407).\n`);
    return { spare: false, rows: [] };
  }
}

/**
 * A spare's claim is recorded in the registry when it is made, not when a tick next looks: a row claimed and released before a tick would otherwise leave no trace. Resuming a row records nothing new.
 * It fails open and says so, like `instanceNow`: the claim has landed by now, and a guard that un-claims over a state file gets bypassed. The write is a rename, so the tick never reads half of one.
 * The teardown rewrites the whole file from what it read at the start of its pass, so a claim recorded inside that pass is lost to it; the labels cover a row still held.
 * @param mySession the session that claimed the row
 * @param issueNumber the row
 */
function recordHeldRow(mySession: string, issueNumber: number): void {
  try {
    if (!isSpareRole(mySession)) return;
    const path = sparePathsFrom(ledgerPathFrom([])).registry;
    const registry = readSpareRegistry(path);
    const before = registry[mySession] ?? { spawnedAt: Date.now(), rows: [] };
    registry[mySession] = { ...before, rows: [...new Set([...(before.rows ?? []), issueNumber])] };
    const staged = `${path}.${process.pid}.tmp`;
    writeFileSync(staged, `${JSON.stringify(registry)}\n`);
    renameSync(staged, path);
  } catch (error) {
    process.stderr.write(`row-claim: could not record #${issueNumber} as a row ${mySession} holds (${String((error as any)?.message ?? error)
      .split("\n")[0]}) -- the claim stands, but a release before the next tick will not count it (#4387).\n`);
  }
}

/**
 * Pure: is a claim in tracker `key` named the way decision 2 says? `null` for the empty key, and otherwise the first thing wrong, in the order a person fixes them.
 * A keyed tracker's claim, dispatch and decline write that tracker's repository and board, and `conflict` logs under its key, so no mode is refused for being in a second tracker; without that threading a `null` here would claim the first tracker's same-numbered issue.
 * Only the one colliding session shape is refused, `worker-<n>` for a row that is not the first tracker's: a standing seat is named by its seat and claims whatever row it is handed, so the row's number is never the only thing telling two trackers' workers apart.
 * @param given the claim's inputs
 * @param given.mode the command's mode, which needs no rule of its own today
 * @param given.key the tracker key the command named
 * @param given.number the row
 * @param given.session the session named, when one is
 * @param given.worktree the worktree named, when one is
 * @param declaration the project's declaration
 * @param declaration.tracker the trackers the project declares
 * @returns the first thing wrong, or `null`
 */
export function trackerClaimRefusal({ key, number, session, worktree }: { mode: "dispatch" | "claim" | "decline" | "conflict"; key: string; number: number; session?: string; worktree?: string; }, declaration: { tracker: readonly Tracker[]; } = homeProjectDeclaration()): string | null {
  if (key === "") return null;
  const found = trackerFor(key, declaration);
  if (!found.ok) return found.reason;
  const names = claimNames({ key, number });
  if (worktree !== undefined && basename(worktree.replace(/\/+$/, "")) !== names.worktree) {
    return `a claim in tracker \`${key}\` names its worktree \`${names.worktree}\`, not \`${worktree}\`: \`wt-${number}\` is the FIRST tracker's row ${number}'s directory, `
      + "and two trackers both have a row of that number (ADR 0040, decision 2)";
  }
  if (session === claimNames({ key: "", number }).session) {
    return `\`${session}\` is the name of the session that holds the FIRST tracker's row ${number}; a worker on tracker \`${key}\`'s row ${number} is `
      + `\`${names.session}\` (ADR 0040, decision 2), or its \`${SESSION_PREFIX}\` label would name two rows`;
  }
  return null;
}

/**
 * The worktree directory name and the spawned session name for row `number` of the tracker `key` (decision 2's grammar):
 * `wt-<n>` and `worker-<n>` for the empty key, byte for byte what the tool has always used, and `wt-<key>-<n>` and `worker-<key>-<n>` otherwise.
 * @returns
 */
export function claimNames({ key, number }: { key: string; number: number; }): { worktree: string; session: string; } {
  const qualified = key === "" ? "" : `${key}-`;
  return { worktree: `wt-${qualified}${number}`, session: `worker-${qualified}${number}` };
}

/**
 * The `NOT CLAIMED:` line of a refused claim or decline, the same line in the failure ledger, and exit 1.
 * @param refusal the reason the claim was refused
 */
function refuseClaim(refusal: string): void {
  process.stdout.write(`NOT CLAIMED: ${refusal}\n`);
  recordClaimRefusal(refusal);
  process.exitCode = 1;
}

/**
 * a11ign/a11ign#4737: WHERE A KEYED CLAIM'S WORKTREE IS MADE FROM -- `host.json`'s `clones.<key>` (#2969; the spawner's `cloneOf` reads the same), or why there
 * is none. `null` for the first tracker (the process's own checkout, as it always was) and for a claim that creates no tree. A key with no clone is a
 * REFUSAL BEFORE ANY WRITE and never the primary's checkout, whose `origin` is the first tracker's repository.
 * @param key @param {{ branch?: string, worktree?: string }} flags
 * @param [deps]
 * @param deps.branch the string
 * @param deps.worktree the string
 * @returns
 */
export function claimCloneFor(key: string, { branch, worktree }: { branch?: string; worktree?: string; }, { cloneOf = cloneOfKey }: { cloneOf?: typeof cloneOfKey; } = {}): { clone: string; } | { refusal: string; } | null {
  if (key === "" || !branch || !worktree) return null;
  const found = cloneOf(key);
  if ("refusal" in found) {
    return { refusal: `a claim in tracker \`${key}\` creates its worktree from that repository's clone, and ${found.refusal}; `
      + "the process's own checkout is not defaulted to, because its `origin` is another repository's. Nothing was written." };
  }
  return { clone: found.clone };
}

/**
 * The `--adopt=` value of the CLI, resolving the implicit case. Nobody types `--adopt=<name>` naming themselves: a same-session respawn just runs the ordinary claim command. Resolved once, here, so both the claim and the printed line (`claimLineFor`) agree on what actually happened.
 * @param mode the CLI's mode: `dispatch` or `claim`
 * @param mySession the session the adoption is for
 * @param given the flags the command was given
 * @param given.adoptFlag the value of `--adopt=`, when one was given
 * @param given.branch the branch flag, when one was given
 * @param given.worktree the worktree flag, when one was given
 * @returns the session that adopts the row, or `undefined`
 */
export function adoptFor(mode: "dispatch" | "claim", mySession: string, { adoptFlag, branch, worktree }: { adoptFlag?: string; branch?: string; worktree?: string; }): string | undefined {
  if (adoptFlag !== undefined) return adoptFlag;
  if (mode !== "claim" || !branch || !worktree) return undefined;
  return implicitAdoptSession({ worktree, mySession, exists: existsSync, owner: worktreeOwner, predecessorGone: predecessorGoneReading,
    clean: (tree) => worktreeCleanliness({ worktree: tree, branch }).clean });
}

/**
 * The adoption a claim may make inside a tree it did not create, in the implicit case with no `--adopt` flag: the tree must be stamped to this session, and that session's predecessor must be independently confirmed gone, or the tree must be demonstrably clean ({@link worktreeCleanliness}). Otherwise this answers `undefined`, and `worktreeTargetReason` refuses as it always has.
 * A reading that says the predecessor is alive outranks "the tree looks clean". A demonstrably clean tree holds nothing an adoption could lose, so it needs no record that the predecessor is gone: that record proves that nothing is still working in it. Adopting removes nothing, so it cannot lose a gitignored file either.
 * @param given the claim's inputs
 * @param given.worktree the tree
 * @param given.mySession the session asking
 * @param given.exists whether a path exists
 * @param given.owner the session stamped on a worktree, when one is
 * @param given.predecessorGone whether the predecessor is confirmed gone, or `null` when that cannot be told
 * @param given.clean whether the tree is demonstrably clean; defaults to "not clean", so a caller that supplies none behaves as before
 * @returns the session that adopts the tree, or `undefined`
 */
export function implicitAdoptSession({ worktree, mySession, exists, owner, predecessorGone, clean = () => false }: {
        worktree: string; mySession: string; exists: (path: string) => boolean;
        owner: (worktree: string) => string | null; predecessorGone: (session: string) => boolean | null;
        clean?: (worktree: string) => boolean;
    }): string | undefined {
  if (!exists(worktree)) return undefined;
  if (owner(worktree) !== mySession) return undefined;
  const gone = predecessorGone(mySession);
  if (gone === true) return mySession;
  if (gone === false) return undefined;
  return clean(worktree) ? mySession : undefined;
}

/**
 * The real answer `adoptFor` gives `implicitAdoptSession` in production. `true` only when a decline carrying an explicit `--predecessor-gone` assertion recorded this exact session as gone ({@link recordPredecessorGone}). `null` ("cannot tell") for everything else: the ledger can attest "declared gone" or "nothing recorded", never "still alive", so it cannot manufacture the `false` a live predecessor would need.
 * @param session the session whose predecessor is asked about
 * @param given the ledger to read
 * @param given.ledgerPath the ledger file, found from the command line by default
 * @returns whether the predecessor is gone, or `null` when that cannot be told
 */
export function predecessorGoneReading(session: string, { ledgerPath = ledgerPathFrom(process.argv) }: { ledgerPath?: string; } = {}): boolean | null {
  return readJsonObject(predecessorGonePath(ledgerPath))[session] ? true : null;
}

/**
 * `decline` and `conflict`, before either reads anything: a second tracker's row of this number must never be acted on as the first's.
 * @param mode the command
 * @param issueNumber the row
 * @param rest the arguments after the command
 */
function runDeclineOrConflict(mode: "decline" | "conflict", issueNumber: number, rest: string[]) {
  const refusal = trackerClaimRefusal({ mode, key: trackerKeyOf(rest), number: issueNumber });
  if (refusal) {
    refuseClaim(refusal);
    return;
  }
  if (mode === "decline") runDecline(issueNumber, rest);
  else runConflict(issueNumber, rest, trackerKeyOf(rest));
}

/**
 * A worker recording that reality differed from `check`'s last-recorded verdict for this issue, CLOSED when it read startable, already built, a held region that turned out to matter, or the inverse. Nothing can look the real outcome up automatically, so the worker who found it is the reconciliation.
 * @param issueNumber the row
 * @param rest the arguments after the command
 * @param key the tracker the row is in, the first one when empty
 */
function runConflict(issueNumber: number, rest: string[], key: string = "") {
  const foundFlag = rest.find((a) => a.startsWith("--found="));
  const found = foundFlag?.slice("--found=".length);
  if (!found) {
    process.stderr.write(`row-claim conflict: --found=<what you found instead> is required\n${usage()}`);
    process.exitCode = 2;
    return;
  }
  try {
    const recordedVerdict = latestCheckFor(checkLogPath(), issueNumber, key);
    recordConflict(checkLogPath(), { issueNumber, ...(key === "" ? {} : { tracker: key }), recordedVerdict, found });
    const against = recordedVerdict
      ? `against the check recorded at ${recordedVerdict.at}`
      : "-- no prior `check` was ever recorded for this issue, so there is nothing to pair it against, "
        + "and that absence is itself recorded";
    process.stdout.write(`RECORDED -- ${key}#${issueNumber} conflict logged ${against}\n`);
    process.exitCode = 0;
  } catch (error) {
    process.stderr.write(`COULD NOT RECORD: ${(error as Error).message}\n`);
    process.exitCode = 2;
  }
}

/**
 * Appends ONE `conflict`: a worker's own finding, paired with the tool's most recently recorded verdict for the same issue. This is the log's numerator. `recordedVerdict` is `null` when nobody ran `check` on this issue first, which is itself worth keeping rather than inventing a verdict that was never given.
 * A conflict found on another tracker's row cannot be counted against the first tracker's `check`, so `tracker` is present only for a non-empty key, as in {@link recordCheck}.
 * @param logPath the check log
 * @param entry the conflict
 * @param entry.issueNumber the row
 * @param entry.tracker the tracker key, present only when one is named
 * @param entry.recordedVerdict the verdict `check` last recorded, or `null`
 * @param entry.found what the worker found
 */
export function recordConflict(logPath: string, entry: { issueNumber: number; tracker?: string; recordedVerdict: object | null; found: string; }) {
  appendJsonl(logPath, { kind: "conflict", at: new Date().toISOString(), ...entry });
}

/**
 * The most recently recorded `check` entry for an issue, or `null` if `check` was never run against it --
 * mirrors `merge-guard.ts`'s `latestVerdictFor` exactly, one field renamed.
 *
 * A check of another tracker's row of this number is not this row's verdict; `key` says which tracker the row is in.
 *
 * @param logPath the check log
 * @param issueNumber the row
 * @param key the tracker the row is in, the first one when empty
 * @returns the row's latest check, or `null` when none was logged
 */
export function latestCheckFor(logPath: string, issueNumber: number, key: string = ""): Record<string, any> | null {
  let text: string;
  try {
    text = readFileSync(logPath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  const entries = text.split("\n").filter(Boolean).map((line) => JSON.parse(line))
    .filter((entry) => entry.kind === "check" && entry.issueNumber === issueNumber && (entry.tracker ?? "") === key);
  return entries.length > 0 ? entries[entries.length - 1] : null;
}

/** @returns the check/conflict log's path -- shared across every worktree, per `gitCommonDir`. */
function checkLogPath(): string {
  return `${gitCommonDir()}/row-claim-check-log.jsonl`;
}

function runDecline(issueNumber: number, rest: string[]) {
  const sessionFlag = rest.find((a) => a.startsWith("--session="));
  const mySession = sessionFlag?.slice("--session=".length);
  if (!mySession) {
    process.stderr.write(`row-claim decline: --session=<name> is required\n${usage()}`);
    process.exitCode = 2;
    return;
  }
  const blockedFlag = rest.find((a) => a.startsWith("--blocked="));
  const blockedReason = blockedFlag?.slice("--blocked=".length);
  if (blockedFlag && !blockedReason) {
    process.stderr.write(`row-claim decline: --blocked=<reason> needs a reason, not an empty string\n`);
    process.exitCode = 2;
    return;
  }
  const release = releaseFlags(rest);
  if ("refusal" in release) {
    process.stderr.write(`row-claim decline: ${release.refusal}\n`);
    process.exitCode = 2;
    return;
  }
  const { keepWorktree, predecessorGone, answer } = release;
  const key = trackerKeyOf(rest);
  const tracker = trackerOfKey(key);
  const name = `${key}#${issueNumber}`;
  try {
    const result = declineRow(issueNumber, mySession, { blockedReason, keepWorktree, predecessorGone, answer, ...(tracker ? { tracker } : {}) });
    if (result.declined) {
      declineOutcome({ result, name, answer });
    } else {
      process.stdout.write(`NOT DECLINED: ${result.reason}\n`);
      process.exitCode = 1;
    }
  } catch (error) {
    process.exitCode = reportFailure(error);
  }
}

/**
 * What came back from a decline, not just that something did: restored (pickable again), blocked (a finding, not to be picked again yet), closed (done, so "restored to ready" would be false), or neither (it was never `ready`, so unclaimed is all it implies).
 * @param given the decline's result and its inputs
 * @param given.result the decline's result
 * @param given.name the row's name in the report
 * @param given.answer the session that owes an answer, when there is one
 */
function declineOutcome({ result, name, answer }: { result: Extract<ReturnType<typeof declineRow>, { declined: true; }>; name: string; answer?: string; }): void {
  const outcome = result.closed ? `; the row is CLOSED, so it is NOT returned to \`${READY_LABEL}\``
    : answer ? `and labelled \`${ANSWER_PREFIX}${answer}\` (NOT returned to \`${READY_LABEL}\`)`
    : result.blocked ? `and marked \`${BLOCKED_LABEL}\``
    : result.restoredReady ? `and restored to \`${READY_LABEL}\``
    : `(was not \`${READY_LABEL}\` before the claim -- not restored)`;
  if (result.statusMoved) { process.stdout.write(`DECLINED -- ${name} is unclaimed again ${outcome}\n`); process.exitCode = 0; }
  else if (result.notOnBoard) { process.stdout.write(`DECLINED -- ${name} is unclaimed again ${outcome} (not on the Project board -- Status view not applicable)\n`); process.exitCode = 0; }
  else { process.stdout.write(`DECLINED -- ${name} is unclaimed again ${outcome}, BUT the Project Status could not be moved to match: ${result.statusReason}\n`); process.exitCode = 3; }
}

/**
 * `--keep-worktree` leaves the recorded tree in place. `--answer=<session>` releases to that session's `answer:` label. `--predecessor-gone` is a separate, explicit assertion, never implied by `--keep-worktree` alone, that the session named by `--session=` is independently confirmed gone.
 * @param rest the arguments after the command
 * @returns the flags, or a refusal when they are malformed
 */
function releaseFlags(rest: string[]): { keepWorktree: boolean; predecessorGone: boolean; answer: string | undefined; } | { refusal: string; } {
  const answer = rest.find((a) => a.startsWith("--answer="))?.slice("--answer=".length);
  if (rest.some((a) => a.startsWith("--answer=")) && !answer) return { refusal: "--answer=<session> needs a session, not an empty string" };
  return { keepWorktree: rest.includes("--keep-worktree"), predecessorGone: rest.includes("--predecessor-gone"), answer };
}

/**
 * The row is read in the tracker `trackerKey` names, the first one by default. It is its own function for a second tracker, because the unclaimed branch of `renderStatus` is pinned to read the first tracker's B4 literally.
 * The recorded branch and worktree come from the claim comment, the same resolution `declineRow` uses, so the two cannot disagree about which directory a claim is holding open.
 * @param issueNumber the row
 * @param trackerKey the tracker key the command named
 */
function runStatus(issueNumber: number, trackerKey: string = "") {
  const found = trackerFor(trackerKey);
  if (!found.ok) {
    process.stderr.write(`COULD NOT DETERMINE: ${found.reason}\n`);
    recordClaimRefusal(found.reason);
    process.exitCode = 2;
    return;
  }
  const { repo } = found.tracker;
  try {
    const { labels, title } = fetchLabels(issueNumber, { repo });
    const body = lookupIssueBody(issueNumber, { run: claimGh, repo });
    const recorded = claimedObjects({ labels, comments: fetchClaimComments(issueNumber, { repo }) });
    if (trackerKey !== "") {
      renderTrackerStatus(found.tracker, { issueNumber, title, status: claimStatus(labels), body, recorded });
      return;
    }
    renderStatus(issueNumber, title, claimStatus(labels), { body, recorded });
  } catch (error) {
    process.stderr.write(`COULD NOT DETERMINE: ${(error as Error).message}\n`);
    recordClaimRefusal((error as Error).message);
    process.exitCode = 2;
  }
}

/**
 * `renderStatus` for a row of a tracker that is not the first: the same three-state answer and the same B4, named `<key>#<n>` so two trackers' row 7 read as two rows. The reachability read is left out and said to be, since `row-reachability.ts` reads the first tracker's rows and would answer about the wrong one. The log entry carries the key, so it is never taken for the first tracker's `check`.
 * @param tracker the tracker the row is in
 * @param given the row's facts
 * @param given.issueNumber the row
 * @param given.title the row's title
 * @param given.status the row's claim status
 * @param given.body the row's raw body, `null` on a failed lookup
 * @param given.recorded the branch and worktree the claim recorded
 * @param given.recorded.branch the branch, when one is recorded
 * @param given.recorded.worktree the worktree, when one is recorded
 */
function renderTrackerStatus(tracker: Tracker, { issueNumber, title, status, body, recorded }: {
        issueNumber: number; title: string; status: ReturnType<typeof claimStatus>; body: string | null;
        recorded: { branch: string | null; worktree: string | null; };
    }) {
  const name = `${tracker.key}#${issueNumber}`;
  const filedBy = body === null ? "(could not read body)" : filedByLine(body) ?? "unrecorded";
  if (!status.claimed) {
    process.stdout.write(`UNCLAIMED -- ${name} "${title}" -- Filed-by: ${filedBy}\n`);
    process.stdout.write(`REACHABILITY: not run for ${name} -- \`row-reachability.ts\` reads the first tracker's rows only, so its answer would be about another row (#2617).\n`);
    reportB4(issueNumber, { repo: tracker.repo });
    process.exitCode = 0;
    recordCheckSafely({ issueNumber, tracker: tracker.key, claimed: false, started: false, sessions: [], reachability: null });
    return;
  }
  printClaimedRow({ subject: name, title, filedBy, status, recorded });
  recordCheckSafely({ issueNumber, tracker: tracker.key, claimed: true, started: status.started, sessions: status.sessions, reachability: null });
}

/**
 * #1063: the lookup, the verdict and the printing, in one exported unit -- because MUTATION FOUND THE
 * WIRING UNHELD. `b4Lines` was covered four ways and `if (b4.length > 0) process.stdout.write(...)` at the
 * call site was **0 red**: the function could be perfect and never reached.
 *
 * That is the shape this session has now hit three times in its own work -- the seam driven, the call site
 * not -- so the printing moved in here where a spy can hold it. **What remains unheld is one line**:
 * `renderStatus`'s call to this function. Each extraction moves the unheld surface up one level rather
 * than removing it, and saying which line is left is the honest end of that regress.
 *
 * #2617: `repo` is the TRACKER the row lives in. It reaches the Region read and tells B4 whose rows a `Closes` names; the pull requests it
 * compares against are every declared code repository's regardless.
 *
 * @param issueNumber the number
 * @param [deps]
 * @param deps.write the function
 * @param deps.repo #2617: `repo` is the TRACKER the row lives in.
 * @param deps.mine the function
 * @param deps.others the function
 * @param deps.claimed the function
 * @param deps.sweeps the function
 * @param deps.chairmanRows the function
 * @param deps.emergencyRows the function
 * There is no emptiness guard, because the lines are never empty: a dead guard reads as a live one.
 * The claimed-row half is asked only when the first half could be asked; a failed read there has already said inconclusive.
 * A yield replaces the verdict, not the notes: `lines[0]` is the verdict, and what follows it is true either way.
 */
export function reportB4(issueNumber: number, deps: {
    write?: (s: string) => void;
    repo?: string;
    mine?: (n: number, where?: { repo?: string; }) => string[] | null;
    others?: (where?: { trackerRepo?: string; }) => { number: number; files: string[]; changedFiles: number; closes?: number[]; }[] | null;
    claimed?: (where?: { repo?: string; }) => { number: number; files: string[]; blockedBy: number[]; }[] | null;
    sweeps?: (where?: { repo?: string; }) => SweepRow[] | null;
    chairmanRows?: (where?: { repo?: string; }) => ReadonlySet<number> | null;
    emergencyRows?: (where?: { repo?: string; }) => ReadonlyMap<number, string> | null;
} = {}) {
  const write = deps.write ?? ((text: string) => process.stdout.write(text));
  const mine = deps.mine ?? lookupMyRegionFiles;
  const others = deps.others ?? lookupOpenPrFiles;
  const myFiles = mine(issueNumber, { repo: deps.repo });
  const otherPrs = others({ trackerRepo: deps.repo });
  const lines = b4Lines(myFiles, otherPrs, issueNumber);
  if (myFiles !== null && otherPrs !== null) {
    const reads = readClaimedHalf(deps);
    const yielded = chairmanYieldLine({ myFiles, issueNumber, openPrs: otherPrs, reads, repo: deps.repo, chairmanRows: chairmanRowsOf(deps), emergencyRows: emergencyRowsOf(deps) });
    if (yielded === null) lines.push(claimedB4Line(myFiles, issueNumber, otherPrs, reads));
    else lines.splice(0, 1, yielded);
  }
  write(`${lines.join("\n")}\n`);
}

/**
 * #3475: `check`'s sentence for the claimed-row half of B4: refused, could-not-ask, or clear -- the claim's own verdict, read-only.
 * The asking row's own `blockedBy` edge is not read: the claim refuses on an open one before it gets to B4, so it never reaches here.
 * @param myFiles this row's changed files, as `check` sees them
 * @param issueNumber the row's number
 * @param openPrs the open pull requests B4's Region verdict reads
 * @param reads made once by {@link readClaimedHalf} (#4799)
 * @param reads.claimed the ClaimedRows or literal
 * @param reads.sweeps the list of SweepRow or literal
 * @returns
 */
function claimedB4Line(myFiles: string[], issueNumber: number, openPrs: { closes?: number[] | number | null; }[], reads: { claimed: ClaimedRows | null; sweeps: SweepRow[] | null; }): string {
  if (reads.claimed === null) return claimedRowsUnread("`row-claim claim` refuses on it.");
  const { claimed, sweeps } = reads;
  const reason = myFiles.length === 0 ? null : sweepFreezeOf({ myFiles, issueNumber, sweeps }) ?? claimedRegionsVerdict(myFiles, claimed, { issueNumber, openPrs });
  return reason ? `B4 REFUSES THIS CLAIM: ${reason}` : "B4: no row already claimed holds any file in this row's Region.";
}

/**
 * #4799: `check`'s sentence for a PRIORITY row that B4 would refuse and the claim now lets past (a11ign#4793, or #989 for an emergency row), or `null` when the claim
 * would refuse it too, or there is nothing to refuse. It is the claim's own decision ({@link chairmanYieldVerdict}) over the reads `check` made, so what is printed is
 * what the claim does: a label somebody else added, an unreadable history and a second priority row all come back as `null`, and the lines are then exactly what they were.
 * An unread claimed list refuses the claim before a yield is asked, since the priority history is not worth a round trip to learn nothing.
 * @param given the reads `check` made
 * @param given.myFiles this row's Region files
 * @param given.issueNumber the row
 * @param given.openPrs the other open pull requests
 * @param given.reads the claimed rows and the sweeps read for them
 * @param given.reads.claimed the claimed rows, or `null` when they cannot be read
 * @param given.reads.sweeps the sweep windows read for them, or `null`
 * @param given.repo the tracker the row lives in
 * @param given.chairmanRows the rows the chairman labelled
 * @param given.emergencyRows the rows whose emergency the gate honours
 */
function chairmanYieldLine({ myFiles, issueNumber, openPrs, reads, repo, chairmanRows, emergencyRows }: { myFiles: string[]; issueNumber: number; openPrs: NonNullable<B4Ask["otherPrFiles"]>; reads: { claimed: ClaimedRows | null; sweeps: SweepRow[] | null; }; repo?: string; chairmanRows: () => ReadonlySet<number> | null; emergencyRows: () => ReadonlyMap<number, string> | null; }): string | null {
  if (reads.claimed === null) return null;
  const made = { claimed: reads.claimed, chairmanRows, emergencyRows, sweepFreeze: (files: string[]) => sweepFreezeOf({ myFiles: files, issueNumber, sweeps: reads.sweeps }) };
  const ask: B4Ask = { myFiles, otherPrFiles: openPrs, issueNumber, run: claimGh, repo: repo ?? REPO, made };
  const refusal = b4Refusal(ask);
  if (refusal === null) return null;
  const { reason, walked, emergency } = chairmanYieldVerdict(ask, refusal);
  if (reason !== null) return null;
  const by = emergency === null ? "the chairman's row (a11ign#4793)" : `the emergency row for ${emergency} (agent-org#989)`;
  return `B4: yields to ${by}; would walk past ${walkedNames(walked)}`;
}

/**
 * Whose `priority:emergency` rows the gate honours, as `check` asks it: lazily, and only after a refusal, as {@link chairmanRowsOf} does for chairman rows. A caller that injects any other read supplies this one too, or gets none.
 * @param deps the reads, each optional
 * @param deps.repo the tracker the row lives in
 * @param deps.mine injected read of this row's Region files
 * @param deps.others injected read of the other open pull requests
 * @param deps.claimed injected read of the claimed rows
 * @param deps.chairmanRows injected read of the chairman's rows
 * @param deps.emergencyRows injected read of the emergency rows
 * @returns the emergency rows, or `null` when they cannot be read
 */
function emergencyRowsOf(deps: { repo?: string; mine?: unknown; others?: unknown; claimed?: unknown; chairmanRows?: unknown; emergencyRows?: (where?: { repo?: string; }) => ReadonlyMap<number, string> | null; }): () => ReadonlyMap<number, string> | null {
  const { repo, emergencyRows } = deps;
  if (emergencyRows !== undefined) return () => emergencyRows({ repo });
  const readsLive = deps.mine === undefined && deps.others === undefined && deps.claimed === undefined && deps.chairmanRows === undefined;
  return readsLive ? () => lookupEmergencyRows({ run: claimGh, repo: repo ?? REPO }) : () => null;
}

/**
 * Whose rows are the chairman's, as `check` asks it: lazily, and only after a refusal. A caller that injects any other read supplies them all, and one that injects nothing here has declared no history to read, which is today's refusal.
 * @param deps the reads, each optional
 * @param deps.repo the tracker the row lives in
 * @param deps.mine injected read of this row's Region files
 * @param deps.others injected read of the other open pull requests
 * @param deps.claimed injected read of the claimed rows
 * @param deps.chairmanRows injected read of the chairman's rows
 * @returns the chairman's rows, or `null` when they cannot be read
 */
function chairmanRowsOf(deps: { repo?: string; mine?: unknown; others?: unknown; claimed?: unknown; chairmanRows?: (where?: { repo?: string; }) => ReadonlySet<number> | null; }): () => ReadonlySet<number> | null {
  const { repo, chairmanRows } = deps;
  if (chairmanRows !== undefined) return () => chairmanRows({ repo });
  const readsLive = deps.mine === undefined && deps.others === undefined && deps.claimed === undefined;
  return readsLive ? () => lookupChairmanRows({ run: claimGh, repo: repo ?? REPO }) : () => null;
}

/**
 * #4799: the reads of B4's claimed-row half, made once and handed to both the sentence and the yield, so `check` asks the tracker one question and the two
 * agree on its answer. `sweeps` is read only for a list that was readable: an unread one has already said INCONCLUSIVE before a freeze is asked.
 * A caller that injects `claimed` supplies every read, so it reads no sweep unless it injects `sweeps` too.
 * @param deps the reads, each optional
 * @param deps.repo the tracker the row lives in
 * @param deps.claimed reads the claimed rows
 * @param deps.sweeps reads the sweep windows
 * @returns the claimed rows, and the sweeps read for them
 */
function readClaimedHalf(deps: { repo?: string; claimed?: (where?: { repo?: string; }) => ClaimedRows | null; sweeps?: (where?: { repo?: string; }) => SweepRow[] | null; }): { claimed: ClaimedRows | null; sweeps: SweepRow[] | null; } {
  const claimed = (deps.claimed ?? lookupClaimedRegions)({ repo: deps.repo });
  if (claimed === null) return { claimed, sweeps: null };
  const sweeps = (deps.sweeps ?? (deps.claimed === undefined ? readSweepWindows : () => []))({ repo: deps.repo });
  return { claimed, sweeps };
}

/**
 * #1063: B4'S OWN VERDICT, ON THE READ PATH -- pure, so both outcomes are drivable.
 *
 * `check` used to say "IT DOES NOT RUN B4" and mean it: the overlap rule lived only on the claim path, so
 * the command an agent runs to DECIDE whether to claim did not run the rule that decides whether the
 * claim is allowed. #1054 closed the half that could be closed honestly -- `check` reads the same declared
 * Region B4 reads, and its verdict NAMED the rule it was not running. This runs it.
 *
 * WHY THE PREDICTION WAS NOT ENOUGH. #1056's line inferred the refusal from "an OPEN PR holds a file".
 * B4 itself excludes `.changeset/` on both sides, surfaces an OPEN PR whose file list reads empty as a
 * diagnostic rather than folding it into "no conflict", and names the PR and the exact files. A reader got
 * a weaker, hand-derived answer from the command they run FIRST and the real one only by attempting the
 * write.
 *
 * READ-ONLY IS THE WHOLE CONSTRAINT, AND IT IS HELD BY CONSTRUCTION RATHER THAN BY ASSERTION -- said here
 * so the next reader does not go looking for the test. `fileOverlapReason` is pure over two lists;
 * `lookupOpenPrFiles` is one `gh pr list --json number,changedFiles,files`, paging REST only for a PR whose list
 * is short of its count (#1419). Neither writes, and neither can: there is
 * no write path in this function's import closure to assert the absence of. This is the READ standing in for the write, which
 * is the thing #1054 exists because it was not.
 *
 * A FAILED LOOKUP IS INCONCLUSIVE, NEVER "NO OVERLAP" -- `lookupOpenPrFiles` and `lookupMyRegionFiles`
 * both return `null` when they could not ask, and a null read here would otherwise print the same silence
 * as a clean one. That conflation is the defect this file's own `startability` refuses one level up.
 *
 * @param myFiles this row's declared Region, or null when it could not be read
 * @param otherPrFiles every
 *   other open PR, its files, its count (#1419), and the rows it declares it closes (#2101), or null. (#2617) `repo` and `repoKey` name a pull
 *   request of a repository other than the first
 * @param [rowNumber] the row this is being asked about (#2101), so its own pull request is
 *   excluded. `check` knows it and passes it; omitting it is the unconditional B4 of before.
 * The lines are never empty: a refusal, a could-not-ask and a clear each get their own sentence, so a clear reading is never printed as silence.
 * @returns the lines to print
 */
export function b4Lines(myFiles: string[] | null, otherPrFiles: { number: number; files: string[]; changedFiles: number; closes?: number[]; repo?: string; repoKey?: string; }[] | null, rowNumber: number | null = null): string[] {
  if (myFiles === null || otherPrFiles === null) {
    return ["B4 COULD NOT BE ASKED: the open pull requests or this row's Region could not be read. "
      + "INCONCLUSIVE, not clear -- `row-claim claim` asks again and may refuse."];
  }
  const { reason, emptyOtherPrs } = fileOverlapReason(myFiles, otherPrFiles, { rowNumber });
  const lines = [];
  lines.push(reason
    ? `B4 REFUSES THIS CLAIM: ${reason}`
    : "B4: no open pull request holds any file in this row's Region.");
  if (emptyOtherPrs.length > 0) {
    lines.push(`  NOTE: ${emptyOtherPrs.map(prLabel).join(", ")} read as touching NO files. An open PR with an empty `
      + "file list is a stale reading, not a clean one -- B4's own #462 finding.");
  }
  return lines;
}

/**
 * Prints a claimed row's state, its session, and the branch and worktree the claim recorded, so a session weighing whether to escalate can tell a portable claim from a held one before it tries `git worktree add` on the branch name, and can see from the board whether a local directory is holding the row open.
 * @param line the row's printed fields
 * @param line.subject what the line names
 * @param line.title the row's title
 * @param line.filedBy who filed the row
 * @param line.status the row's claim status
 * @param line.status.started whether work has started
 * @param line.status.sessions the sessions holding the row
 * @param line.recorded the branch and worktree the claim recorded
 * @param line.recorded.branch the branch, when one is recorded
 * @param line.recorded.worktree the worktree, when one is recorded
 */
function printClaimedRow({ subject, title, filedBy, status, recorded }: {
  subject: string; title: string; filedBy: string;
  status: { started: boolean; sessions: string[]; };
  recorded: { branch: string | null; worktree: string | null; };
}): void {
  const by = status.sessions.length > 0 ? status.sessions.join(", ") : "someone (no session label yet)";
  const state = status.started ? "STARTED" : "DISPATCHED (not started)";
  const branchSuffix = recorded.branch ? `, branch ${recorded.branch}` : "";
  const worktreeSuffix = recorded.worktree ? `, worktree ${recorded.worktree}` : "";
  process.stdout.write(`${state} by ${by}${branchSuffix}${worktreeSuffix} -- ${subject} "${title}" `
    + `-- Filed-by: ${filedBy}\n`);
  process.exitCode = 1;
}
/**
 * The `Filed-by: <session>` line `row-file.ts` writes, a literal line match only. Older prose ("Filed by `orchestrator`") is never inferred as this: such a row reads `unrecorded`.
 * @param body the row's raw body
 * @returns the session named, or `null` when absent
 */
export function filedByLine(body: string): string | null {
  const match = /^Filed-by:\s*(.+)$/m.exec(body);
  return match ? match[1].trim() : null;
}

/**
 * Records the `check` verdict without letting a logging failure read as a claim-determination failure, the same distinction {@link reportReachability} draws. A full disk should not turn a correctly-answered `check` into `COULD NOT DETERMINE`.
 * @param entry the verdict to log
 * It never sets the exit code.
 */
function recordCheckSafely(entry: Parameters<typeof recordCheck>[1]) {
  try {
    recordCheck(checkLogPath(), entry);
  } catch (error) {
    process.stderr.write(`row-claim: could not record this check to the log -- the answer above is still `
      + `correct. ${(error as Error).message}\n`);
  }
}

/**
 * Appends ONE `check` verdict, called on every `check` whatever it found. This is the log's denominator: without an entry for every ask, a reader cannot tell "asked N times and wrong M of them" from "only asked when someone suspected it".
 * A second tracker's `check 7` cannot be read as the first's, so `tracker` is present only for a non-empty key, and a first-tracker entry is the line it always was.
 * @param logPath the check log
 * @param entry the verdict
 * @param entry.claimed whether the row is claimed
 * @param entry.started whether work has started
 * @param entry.sessions the sessions holding the row
 * @param entry.reachability the reachability verdict, when it was asked
 * @param entry.issueNumber the row
 * @param entry.tracker the tracker key, present only when one is named
 */
export function recordCheck(logPath: string, entry: {
        issueNumber: number; tracker?: string; claimed: boolean; started: boolean; sessions: string[];
        reachability: { code: number | null; output: string; } | null;
    }) {
  appendJsonl(logPath, { kind: "check", at: new Date().toISOString(), ...entry });
}

/**
 * Renders the three-state read `claimStatus` makes possible, shared by `--row=` and `check`. A boolean
 * "claimed" cannot express the state #176 is about -- see the file header.
 *
 * UNCLAIMED IS NOT THE SAME AS STARTABLE (#177), and the labels cannot tell you which. Three rows on
 * 2026-09-07 were `ready`, not `fleet-gated`, correctly classified, and unstartable: one held by an
 * unmerged branch, one whose step 1 could not reproduce on `main`, and one whose SUBJECT existed on a
 * single open PR and nowhere else. A worker should learn that here rather than at step 1, which is where
 * the evening goes -- so an unclaimed row also gets `reportReachability`'s answer, REPORTED, NEVER
 * ENFORCED: the exit code below is untouched, because the inference is coarse (the blocking PR may land
 * in ten minutes, or the worker may mean to build on that branch) and a check that refuses a claim on it
 * would be bypassed and then not consulted at all.
 *
 * @param issueNumber the number
 * @param title the string
 * @param status the object with `claimed`, `started`, `sessions`, and 2 more
 * @param status.claimed the boolean
 * @param status.started the boolean
 * @param status.sessions the list of string
 * @param status.branch the string or literal
 * @param status.worktree the string or literal
 * @param read
 *   `body` is the row's raw body, for #771's `Filed-by:` line -- `null` on a failed lookup, printed
 *   distinctly from a genuinely absent line (CANNOT_ASK is not "unrecorded"). `recorded` is #987's
 *   branch/worktree, resolved from the claim comment rather than from `status`'s labels; bundled with
 *   `body` rather than added as a fifth parameter, per this repo's own argument-object convention.
 * @param read.body `body` is the row's raw body, for #771's `Filed-by:` line -- `null` on a failed lookup, printed distinctly from a genuinely absent line (CANNOT_ASK is not "unrecorded").
 * @param read.recorded `recorded` is #987's branch/worktree, resolved from the claim comment rather than from `status`'s labels
 * @param read.recorded.branch the string or literal
 * @param read.recorded.worktree the string or literal
 * B4, read-only, is printed after reachability, since reachability says whether the work can start at all and B4 whether the claim will be allowed.
 * Filed-by is printed for both branches, since who filed a row is a fact about the row, whether or not it is claimed.
 */
function renderStatus(issueNumber: number, title: string, status: { claimed: boolean; started: boolean; sessions: string[]; branch: string | null; worktree: string | null; }, { body, recorded }: { body: string | null; recorded: { branch: string | null; worktree: string | null; }; }) {
  const filedBy = body === null ? "(could not read body)" : filedByLine(body) ?? "unrecorded";
  if (!status.claimed) {
    process.stdout.write(`UNCLAIMED -- #${issueNumber} "${title}" -- Filed-by: ${filedBy}\n`);
    process.exitCode = 0;
    const reachability = reportReachability(issueNumber);
    reportB4(issueNumber);
    recordCheckSafely({ issueNumber, claimed: false, started: false, sessions: [], reachability });
    return;
  }
  printClaimedRow({ subject: `#${issueNumber}`, title, filedBy, status, recorded });
  recordCheckSafely({ issueNumber, claimed: true, started: status.started, sessions: status.sessions,
    reachability: null });
}

/**
 * Runs the reachability report as a separate process. It is not imported, since it walks every remote ref and shells `git` dozens of times, and a slow claim tool is one people stop running before claiming.
 * Its failure is not this command's failure: swallowing the reachability error keeps "could not tell whether it is startable" from reading as "could not tell whether it is claimed". The exit code is never touched here.
 * @param issueNumber the row
 * @returns the verdict's exit code (`null` when the spawn itself failed) and its output
 */
function reportReachability(issueNumber: number): { code: number | null; output: string; } {
  try {
    const out = execFileSync("node",
      [fileURLToPath(new URL("row-reachability.ts", import.meta.url)), String(issueNumber)],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    process.stdout.write(out);
    return { code: 0, output: out };
  } catch (error) {
    const spawned = (error as {stdout?: string, stderr?: string, status?: number});
    const output = `${spawned.stdout ?? ""}${spawned.stderr ?? ""}`;
    process.stdout.write(output);
    return { code: typeof spawned.status === "number" ? spawned.status : null, output };
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  main();
}
