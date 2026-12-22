/**
 * Split out of `src/close-rows-for-merged-pr.ts` so every part stays within 500 lines (max-lines burndown, module 26 declarations).,Moved: ClosesNoneFacts, ClosesNonePlan, ClosesNoneReading, EXIT, LIVE_SETTLE_DEPS, ROW_REFERENCE, VERIFY_ROW_WINDOW, closeRowsExit, closesNoneOwnRow, declinedClause, exitAfterSweep, fileVerifyRowsFor, liveClosureEffects, liveIsPullRequest, liveReadBuildRow, liveVerifyEffects, logRateLimit, main, planClosesNone, rateLimitLine, readClosesNonePlan, readClosingReferences, reportOrphanedRow, rowNumberFromBranch, verifyOutcomeLine, verifyRowsExit. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { execFileSync } from "node:child_process";
import { settleClosedStatus, unsettledVerdict } from "./settle-closed-status.ts";
import { moveProjectStatus } from "./row-claim.ts";
import { scopedStatus } from "./board-snapshot.ts";
import { fileURLToPath } from "node:url";
import { refuseUnknownFlags } from "./lib/cli-flags.ts";
import { CLAIM_LABEL } from "./claim-labels.ts";
import { REPO } from "./project-identity.ts";
import { readRowsSince } from "./ticket-port/rows-since.ts";
import { rows } from "./plugins/rows.ts";
import {
  fileLeftoverVerifyRow, fileVerifyRow, verifyMarker, type BuildRow, type DeclinedItem,
  type VerifyEffects, type VerifyOutcome,
} from "./verify-row.ts";
import { attempt } from "./lib/attempt.ts";
import {
  announceBodyPlan, applyClosurePlan, closeOneRow, closurePlan, declarationLine, gh,
  liveLookupDeclaredRow, liveOrphanEffects, orphanedRowReport, planForMergedPr, prName,
  pullRequestNotRowLine, rateLimitHeaders, stripClaimLabels,
} from "./close-rows-for-merged-pr-m1.ts";
import type { ClosureBasis, ClosureEffects } from "./close-rows-for-merged-pr-m1.ts";

export const EXIT = { DONE: 0, COULD_NOT_CLOSE: 1, CANNOT_ASK: 2, STATUS_NOT_MOVED: 3 };

/** `owner/repo#7` or a bare `#7` in a reason; a bare one is the pull request's own repository's. NOT `a11ign#7`: an owner alone is no repository. */
const ROW_REFERENCE = /(?<![A-Za-z0-9_./-])(?:([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+))?#(\d+)\b/g;

export type ClosesNonePlan =
  | { kind: "none" }
  | { kind: "unclaimed"; number: number; reason: string }
  | { kind: "pull-request"; number: number; reason: string }
  | { kind: "plan"; plan: ReturnType<typeof closurePlan> & { unreadable?: number[]; }; leftover: { number: number; reason: string; }; unreadable: number[]; };

/** The merged PR's facts a `Closes: none` reading is made on: when it merged, its body and branch, its repository and its number. */
type ClosesNoneFacts = { prMergedAt: string | null; prBody: string | null | undefined; headRefName: string | null | undefined; repo: string; number: string; };

/** What a `Closes: none` that names the PR's own row leaves to close: the plan, its leftover row, and the rows it could not read. */
type ClosesNoneReading = { plan: Extract<ClosesNonePlan, { kind: "plan"; }>["plan"]; leftover: { number: number; reason: string; }; unreadable: number[]; };

/**
 * #1360: THE LIVE SETTLE DEPENDENCIES, DEFINED ONCE. The per-merge path (`liveClosureEffects` below) and the sweep
 * (`close-rows-sweep.ts`'s `closeOnePr`) both settle with these. Measured before this existed: each built its own
 * inline, and dropping `currentStatus` from the sweep's copy left close-rows-sweep, trunk-sweep and close-rows-on-merge
 * at 49 / 0 -- a caller could lose the whole saving silently. `close-rows-on-merge.test.ts` holds both uses.
 */
export const LIVE_SETTLE_DEPS = Object.freeze({ moveStatus: moveProjectStatus, currentStatus: scopedStatus });

/** How many of the newest rows (open and closed) the verify-row lookup reads: two pages of a hundred. */
const VERIFY_ROW_WINDOW = 200;

export function main() {
  refuseUnknownFlags([], {
    entry: import.meta.url,
    command: "node packages/agent-org/src/close-rows-for-merged-pr.ts <pr-number>",
  });

  const repo = process.env.GITHUB_REPOSITORY;
  const number = process.argv.slice(2).find((a) => /^\d+$/.test(a));
  if (!repo || !number) {
    console.error("CANNOT ASK: need GITHUB_REPOSITORY and a PR number.\n"
      + "  node packages/agent-org/src/close-rows-for-merged-pr.ts <pr-number>");
    process.exit(EXIT.CANNOT_ASK);
  }

  // #1443: bracketing the whole dispatch, not just the closing calls -- #1360's saving is a property of
  // this row's TOTAL cost, and a reading taken only around part of it would miss whatever the excluded
  // part spent.
  logRateLimit("before sweep (dispatch)");

  const { issues, sha, prMergedAt, headRefName, prBody } = readClosingReferences(repo, number);

  // #2995: from another repository a bare `Closes #N` is not a tracker row, so the body fallback is not asked.
  const prRef = repo === REPO ? number : `${repo}#${number}`;
  const planned = planForMergedPr({ issues, prMergedAt, prBody: repo === REPO ? prBody : "" },
    (n) => liveLookupDeclaredRow(n, REPO));
  let { plan, declared, unreadable } = planned;
  let basis: ClosureBasis = planned.basis;
  // agent-org#750: GitHub resolved nothing and the body lists no `Closes #N`; a `Closes: none` that names the PR's own row is the last reading.
  let leftover: { number: number; reason: string; } | undefined;
  if (plan.none && declared.length === 0) {
    const own = readClosesNonePlan({ prMergedAt, prBody, headRefName, repo, number });
    if (own !== undefined) {
      plan = own.plan;
      unreadable = own.unreadable;
      basis = "closes-none";
      declared = [own.leftover.number];
      leftover = own.leftover;
    }
  }

  if (plan.none && declared.length === 0) {
    // NOT a failure, and not silence either. Most PRs declare nothing.
    console.log(`CLOSE-ROWS: #${number} declared NO closing references. Nothing to close.`);
    // #2036: ...but if the BRANCH names a row that is still open and still claimed, say so on it. This is
    // the one place that can: everything else in the pipeline reads this PR as healthy, correctly.
    reportOrphanedRow({ branch: headRefName, prNumber: prRef, sha,
      declaration: declarationLine(prBody) }, liveOrphanEffects(REPO));
    exitAfterSweep(EXIT.DONE);
  }
  announceBodyPlan(number, { basis, declared, unreadable });

  const result = applyClosurePlan(plan, { prNumber: prRef, sha, repo: REPO, basis }, liveClosureEffects());
  const { code, lines } = closeRowsExit(result, "CLOSE-ROWS");
  for (const line of lines) console.error(line);
  // #4641: the verify row of each build row that left the open population at this merge, filed in the same turn.
  const closedHere = [...plan.close, ...plan.already].map((row) => row.number).filter((n) => !result.failed.includes(n));
  exitAfterSweep(verifyRowsExit({ closed: closedHere, prRef, mergedAt: prMergedAt, leftover, code }));
}

/**
 * #4641: THE EXIT THE RUN TAKES AFTER A CLOSE: the verify rows of the rows this merge closed are filed, and
 * a lost verify row turns a clean close into a named failure -- the job is idempotent, so a re-run files it.
 * @param tail the close's tail: the rows closed, the PR's reference and merge instant, the leftover a `Closes: none` named, and the earned exit
 * @param tail.closed the rows this merge closed
 * @param tail.prRef the PR named as its repository sees it
 * @param tail.mergedAt the PR's merge instant, `null` when it could not be read
 * @param tail.leftover the row a `Closes: none` named as its own, when there was one
 * @param tail.code the exit the closure outcome earned
 * @returns the exit the run takes
 */
function verifyRowsExit(tail: { closed: number[]; prRef: string; mergedAt: string | null; leftover: { number: number; reason: string; } | undefined; code: number; }): number {
  const lost = tail.mergedAt === null ? [] : fileVerifyRowsFor(tail.closed, { prNumber: tail.prRef, mergedAt: tail.mergedAt, ...(tail.leftover ? { leftover: tail.leftover } : {}) },
    { read: (n) => liveReadBuildRow(n, REPO), effects: liveVerifyEffects(REPO), say: (line) => console.log(`CLOSE-ROWS: ${line}`) });
  if (lost.length) console.error(`CLOSE-ROWS: no verify row for ${lost.length} closed build row(s): ${lost.map((n) => `#${n}`).join(" ")} -- the job is idempotent, so a re-run files it.`);
  return tail.code === EXIT.DONE && lost.length ? EXIT.COULD_NOT_CLOSE : tail.code;
}

/**
 * agent-org#750: GitHub resolved nothing and the body lists no `Closes #N`; a `Closes: none` that names the
 * PR's own row is the last reading. Prints and exits when the reason names a pull request (its number is not
 * a row), says the line for a row that is open and unclaimed (nobody holds it, so it is left), and returns
 * the plan the `Closes: none` names -- the row closes as built, and what the reason left is its leftover.
 * @param pr the merged PR's facts: when it merged, its body and branch, its repository and its number
 * @returns the plan to carry on with, or `undefined` when the run keeps the plan it has
 */
function readClosesNonePlan(pr: ClosesNoneFacts): ClosesNoneReading | undefined {
  const own = planClosesNone({ prMergedAt: pr.prMergedAt, prBody: pr.prBody, headRefName: pr.headRefName, prRepo: pr.repo, rowsRepo: REPO }, (n) => liveLookupDeclaredRow(n, REPO), (n) => liveIsPullRequest(n, REPO));
  if (own.kind === "pull-request") {
    console.log(pullRequestNotRowLine("CLOSE-ROWS", own.number));
    exitAfterSweep(EXIT.DONE);
  }
  if (own.kind === "unclaimed") {
    console.log(`CLOSE-ROWS: #${pr.number}'s \`Closes: none\` names #${own.number}, which is open and not claimed -- nobody holds it, so it is left (agent-org#750).`);
    return undefined;
  }
  return own.kind === "plan" ? { plan: own.plan, leftover: own.leftover, unreadable: own.unreadable } : undefined;
}

/**
 * The merge facts of pull request `number` and the rows its closing references name, read in one GraphQL lookup. Exits CANNOT_ASK when the pull request is not merged into `main`,
 * or when the lookup fails.
 */
function readClosingReferences(repo: string, number: string) {
  try {
    // The one lookup that resolves WHICH rows to close also carries WHAT each one is still labelled (#754), when each was last reopened (#1877) and, for the path where nothing was closed, the branch and body (#2036):
    // the code host reads them in one call, so stripping the claim needs no second round trip and reads the row's state at the same instant the close decision was made.
    const pr = rows().mergedPullClosingOf({ repo, number, run: gh });
    // Enforced HERE, not only in the workflow's `if:` -- `workflow_dispatch` (#394) takes an arbitrary
    // PR number with no event to gate on, so a manual run against an unmerged PR, or one merged into a
    // branch other than `main`, must refuse the same way the `pull_request` path's own `if:` already
    // does. `close-merged-rows.mjs`'s own header names the risk this closes: "a tool that closed rows
    // automatically would eventually close one whose work did not actually land."
    if (!pr.merged) {
      console.error(`CANNOT ASK: #${number} is not merged -- refusing to close rows for a PR whose work `
        + "may not have landed.");
      exitAfterSweep(EXIT.CANNOT_ASK);
    }
    if (pr.baseRefName !== "main") {
      console.error(`CANNOT ASK: #${number} merged into \`${pr.baseRefName}\`, not \`main\` -- refusing.`);
      exitAfterSweep(EXIT.CANNOT_ASK);
    }
    // #2995: only the tracker's rows are ours to close; a pull request of another repository names one in the full form.
    const issues = pr.closing.filter((i) => (i.repo ?? repo) === REPO).map(({ number: row, state, labels, reopenedAt }) => ({ number: row, state, labels, reopenedAt }));
    return {
      issues,
      sha: pr.mergeSha ?? "unknown",
      prMergedAt: pr.mergedAt,
      headRefName: pr.headRefName,
      prBody: pr.body,
    };
  } catch (cause) {
    console.error(`CANNOT ASK: resolving #${number}'s closing references failed -- `
      + `${cause instanceof Error ? cause.message : cause}`);
    exitAfterSweep(EXIT.CANNOT_ASK);
  }
}

/**
 * #1443: every exit AFTER "before sweep" has printed pairs with an "after sweep" reading first, so the
 * job log always carries a before/after PAIR rather than a "before" with no matching "after" on whichever
 * path this run happened to take.
 * @returns
 */
function exitAfterSweep(code: number): never {
  logRateLimit("after sweep (dispatch)");
  process.exit(code);
}

/**
 * A MINIMAL real GraphQL call, made only to read the headers a real call carries. `rateLimit { cost }` is
 * the field GitHub's own docs name for exactly this, at effectively no cost against the real budget.
 * Never throws -- a rate-limit reading that fails to print must not take the sweep down with it.
 */
export function logRateLimit(label: string) {
  const printed = attempt(() => console.log(rateLimitLine(label, rows().rateLimitDumpOf({ run: gh }))));
  if (!printed.ok) console.error(`RATE-LIMIT ${label}: could not read -- ${printed.error instanceof Error ? printed.error.message : printed.error}`);
}

/**
 * The one line this row's done-when asks the job log to print, once before and once after the sweep.
 * `null` (no header found) is stated as its own reading, never silently omitted -- a job log missing this
 * line entirely and a job log that asked and got nothing back are different facts.
 * @returns
 */
export function rateLimitLine(label: string, httpDump: string): string {
  const { used, reset } = rateLimitHeaders(httpDump);
  if (used === null) {
    return `RATE-LIMIT ${label}: COULD NOT READ -- no X-Ratelimit-Used header in the response.`;
  }
  return `RATE-LIMIT ${label}: X-Ratelimit-Used=${used} X-Ratelimit-Reset=${reset ?? "?"}`;
}

/**
 * #4641: FILES THE VERIFY ROW OF EVERY ROW THIS RUN CLOSED (or found closed by this merge), and returns the rows with a live reading whose verify row could not be filed, so the exit says so --
 * a lost verify row is a build the epic never learns the reading of. A row that cannot be READ is named `NOT CHECKED` and does not fail the job: most rows name no reading, and a read
 * hiccup must not turn every merge red. The job is idempotent, so its re-run files what failed. BOTH closing paths call this (a11ign/agent-org#719): the sweep is the one a push takes.
 * @param closed @param {{ prNumber: string, mergedAt: string, leftover?: { number: number, reason: string } }} ctx `leftover` is the row a `Closes: none` named as its
 *   own (agent-org#750): its verify row carries what the reason left, through `fileLeftoverVerifyRow`, and not what the classifier reads off its Done-when.
 * @returns
 */
export function fileVerifyRowsFor(closed: number[], ctx: { prNumber: string; mergedAt: string; leftover?: { number: number; reason: string; }; }, deps: { read: (n: number) => BuildRow | null; effects: VerifyEffects; say: (line: string) => void; }): number[] {
  const lost: number[] = [];
  for (const rowNumber of closed) {
    const build = deps.read(rowNumber);
    if (build === null) { deps.say(`VERIFY-ROW: #${rowNumber} NOT CHECKED -- the row could not be read, so whether it names a live reading is unknown.`); continue; }
    const outcome = ctx.leftover?.number === rowNumber
      ? fileLeftoverVerifyRow(build, { pr: prName(ctx.prNumber), mergedAt: ctx.mergedAt, reason: ctx.leftover.reason }, deps.effects)
      : fileVerifyRow(build, { pr: prName(ctx.prNumber), mergedAt: ctx.mergedAt }, deps.effects);
    const line = verifyOutcomeLine(rowNumber, outcome);
    if (line !== null) deps.say(line);
    if (outcome.kind === "failed") lost.push(rowNumber);
  }
  return lost;
}

/**
 * #4641: THE LINE EACH OUTCOME PRINTS. `none` prints nothing for a row with no live reading AND no item a verify row declined (most rows), and says why when it declined one
 * (a11ign/agent-org#719: "none filed" is a statement the close makes, never a silence). A link that failed is named beside the row it was filed.
 */
export function verifyOutcomeLine(rowNumber: number, outcome: VerifyOutcome): string | null {
  if (outcome.kind === "none") return outcome.declined?.length ? `VERIFY-ROW: #${rowNumber} NONE FILED --${declinedClause(outcome.declined)}` : null;
  if (outcome.kind === "already") return `VERIFY-ROW: #${rowNumber} already has verify row #${outcome.number} -- none filed.`;
  if (outcome.kind === "failed") return `VERIFY-ROW: #${rowNumber} NOT FILED -- ${outcome.reason}.`;
  const problems = outcome.problems.length ? ` BUT ${outcome.problems.join("; ")}` : "";
  return `VERIFY-ROW: #${rowNumber} verify row #${outcome.number} FILED (${outcome.plan.notBefore === null ? "no Not-before" : `Not-before ${outcome.plan.notBefore}`})${problems}.${declinedClause(outcome.declined)}`;
}

/** The clause that names what a verify row did NOT take and why (a seat's act and another row's outcome are not a reading), so a close that filed none says it plainly. */
function declinedClause(declined: DeclinedItem[] | undefined): string {
  if (!declined?.length) return "";
  const named = declined.map((item) => `"${item.text}" (${item.kind === "seat-act" ? "a seat's act" : "another row's outcome"}: \`${item.evidence}\`)`);
  return ` Not taken: ${named.join("; ")} -- no engineer can finish it, so it is not a verify row's.`;
}

/** #4641: READS ONE CLOSED ROW AS A BUILD ROW -- title, Done-when body, labels, milestone and the epic above it. `null` when it cannot be read ("could not read" is not "no reading"). */
export function liveReadBuildRow(rowNumber: number, repo: string): BuildRow | null {
  try {
    return rows().buildRowOf({ repo, number: rowNumber, run: gh });
  } catch (cause) {
    console.log(`VERIFY-ROW: could not read #${rowNumber} -- ${cause instanceof Error ? cause.message : cause}`);
    return null;
  }
}

/**
 * #4641: THE LIVE EFFECTS OF THE VERIFY ROW, named in one place for the reason `liveClosureEffects` gives. Each is the platform's own act
 * (`gh issue create`, `--add-blocked-by`, the sub-issues API); boarding is `row-file --board=`, which refuses a row with no Region, and that refusal is returned, not hidden.
 * @returns
 */
export function liveVerifyEffects(repo: string): VerifyEffects {
  return {
    findExisting: (build) => {
      // #5076: the NEWEST rows, open and closed, matched by the build's marker. `--search "Verify <title>" in:title` was sent as a GitHub SEARCH, whose allowance the
      // installation spent. THE PRICE: a verify row older than the newest VERIFY_ROW_WINDOW rows is not seen; the lookup exists for the re-run of a close
      // that already filed one, and that row is as new as the merge. A read that fails THROWS, and `filePlan` files nothing on it.
      const found = readRowsSince({ run: gh, ask: { kind: "issues", states: ["OPEN", "CLOSED"], orderBy: "CREATED_AT", repo, select: "number body", newest: VERIFY_ROW_WINDOW } });
      return found.find((row) => String(row.body ?? "").includes(verifyMarker(build.number)))?.number ?? null;
    },
    create: (plan) => {
      return rows().fileRowInMilestone({ repo, title: plan.title, body: plan.body, labels: plan.labels, milestone: plan.milestone, run: gh });
    },
    blockBy: (child, build) => { rows().addBlockedByEdge({ repo, row: child, blocker: build, run: gh }); },
    addSubIssue: (child, parent) => { rows().addSubIssueTo({ repo, parent, child, run: gh }); },
    board: (child) => {
      try {
        execFileSync(process.execPath, [fileURLToPath(new URL("./row-file.ts", import.meta.url)), `--board=${child}`], { encoding: "utf8", stdio: "pipe" });
        return null;
      } catch (cause) {
        const said = (cause as { stderr?: string; stdout?: string; message: string; });
        return (said.stderr || said.stdout || said.message).trim().split("\n")[0];
      }
    },
  };
}

/** A11-539: whether `number` of `repo` is a pull request. A refused read, and a number that is neither an issue nor a pull request, are both "not known to be one": the caller then reads it as unreadable, as before. */
export function liveIsPullRequest(number: number, repo: string): boolean {
  try {
    return rows().isPullRequestNumber({ repo, number, run: gh });
  } catch {
    return false;
  }
}

/**
 * THE LIVE EFFECTS, NAMED IN ONE PLACE (#1400). `main()` passes these; a test passes its own. `closeOneRow` is
 * `gh issue close`, `stripClaimLabels` is `gh issue edit`, and `settle` moves a Project 2 Status.
 * @returns
 */
export function liveClosureEffects(): ClosureEffects {
  return {
    closeOne: closeOneRow, strip: stripClaimLabels,
    settle: (n: number) => settleClosedStatus(n, LIVE_SETTLE_DEPS),
  };
}

/**
 * #2036: the report's one lookup and its one comment, wired. Split from `main` for the same reason
 * `applyClosurePlan` is -- so the WIRING is unit-testable without a live `gh` -- and the effects are
 * injected for the same reason: a defaulted effect is a live GitHub call that a test reaches through the
 * one it omitted (#1400).
 *
 * IT NEVER FAILS THE RUN. The rows this job actually closes are the point; a report that could not be
 * posted must not turn a clean merge into a red job, so every outcome here is a log line and a return.
 * @returns the row reported on, or `null` when nothing was said
 */
export function reportOrphanedRow({ branch, prNumber, sha, declaration }: { branch: string | null; prNumber: string; sha: string; declaration: string; }, { lookupRow, comment }: {
        lookupRow: (n: number) => { number: number; state: string; labels: string[]; } | null;
        comment: (n: number, text: string) => void;
    }): number | null {
  const rowNumber = rowNumberFromBranch(branch);
  if (rowNumber === null) return null;
  const report = orphanedRowReport({ row: lookupRow(rowNumber), prNumber, sha,
    branch: (branch as string), declaration });
  if (report === null) {
    console.log(`CLOSE-ROWS: branch \`${branch}\` names #${rowNumber}, which is not an open claimed row `
      + "-- nothing to report (#2036).");
    return null;
  }
  comment(report.number, report.comment);
  return report.number;
}

/**
 * agent-org#750: WHAT A MERGED PR'S `Closes: none` OWN-ROW DECLARATION CLOSES. `none` when it names no row of its own (the control: docs and tests are untouched). The row is
 * then READ and weighed as every declared row is: a row nobody holds (open, no claim label) is `unclaimed` and left, a row that cannot be read is named `unreadable` and not
 * closed ("could not read" is never "closed"), a row reopened after this merge is `skip`, and a row already closed is `already` (its verify row is still owed, and idempotent).
 * A number that is no row because it is a PULL REQUEST (A11-539) is `pull-request`: named and skipped, never unreadable. `lookupRow` reads the row; `isPullRequest` is asked only after it found none, and a number that is
 * neither an issue nor a pull request stays unreadable.
 * Called only when GitHub resolved nothing and the body names no `Closes #N`: GitHub's answer and the body's own list both outrank it.
 */
export function planClosesNone({ prMergedAt, prBody, headRefName, prRepo, rowsRepo }: {
  prMergedAt: string | null; prBody: string | null | undefined; headRefName: string | null | undefined; prRepo: string; rowsRepo: string;
}, lookupRow: (n: number) => { number: number; state: string; labels: string[]; reopenedAt: string | null; } | null,
isPullRequest: (n: number) => boolean = () => false): ClosesNonePlan {
  const leftover = closesNoneOwnRow({ body: prBody, headRefName, prRepo, rowsRepo });
  if (leftover === null) return { kind: "none" };
  const row = lookupRow(leftover.number);
  if (row === null && isPullRequest(leftover.number)) return { kind: "pull-request", ...leftover };
  if (row === null) return { kind: "plan", plan: { ...closurePlan([], { prMergedAt }), none: false, unreadable: [leftover.number] }, leftover, unreadable: [leftover.number] };
  if (row.state === "OPEN" && !row.labels.includes(CLAIM_LABEL)) return { kind: "unclaimed", ...leftover };
  return { kind: "plan", plan: closurePlan([row], { prMergedAt }), leftover, unreadable: [] };
}

/**
 * agent-org#750: THE ROW A `Closes: none` NAMES AS ITS OWN. A LINE that starts with `Closes: none`, with a reason, that names (as `#N` or `owner/repo#N`) the row the PR's
 * branch ends in (`rowNumberFromBranch`): the two together, never either alone. The branch alone is #2036's hint and is common on a PR that finishes nothing; the reason alone
 * names a row in prose (`follows #99`) that this PR was not built for. Line-anchored like `declaredRowsFromBody`, for its reason (#549: a prose mention is not a declaration).
 * A reference counts only when it resolves to `rowsRepo`, the repository whose rows this run closes: a bare `#N` is `prRepo`'s (#2995).
 * @returns
 */
export function closesNoneOwnRow({ body, headRefName, prRepo, rowsRepo }: { body: string | null | undefined; headRefName: string | null | undefined; prRepo: string; rowsRepo: string; }): { number: number; reason: string; } | null {
  const own = rowNumberFromBranch(headRefName);
  if (own === null) return null;
  for (const line of (body ?? "").split(/\r?\n/)) {
    const match = /^\s*closes:\s*none\b(.*)$/i.exec(line);
    if (!match) continue;
    const reason = match[1].replace(/^[\s:\u2014\u2013-]+/, "").trim();
    if (reason === "") continue;
    const named = [...reason.matchAll(ROW_REFERENCE)].some((ref) => Number(ref[2]) === own && (ref[1] ?? prRepo).toLowerCase() === rowsRepo.toLowerCase());
    if (named) return { number: own, reason };
  }
  return null;
}

/**
 * #2036: THE ROW A MERGED PR WAS BUILT FOR, READ OFF ITS BRANCH NAME. `agent/worktree-prune-unit-2000`
 * names row #2000; `agent/rstest-spike` names none. A trailing `-<digits>` is this repo's own branch
 * convention (`row-claim.ts` writes it), and the number is a HINT, never a closing reference -- the
 * caller confirms the row is real, open and claimed before it says anything.
 * @returns
 */
export function rowNumberFromBranch(headRefName: string | null | undefined): number | null {
  const match = /-(\d+)$/.exec((headRefName ?? "").trim());
  return match ? Number(match[1]) : null;
}

/**
 * THE EXIT BOTH CLOSE-ROWS PATHS TAKE, PURE (#1299). A row that could not be closed outranks a closed row whose
 * Status did not move, and BOTH are named, never counted. `STATUS_NOT_MOVED` is its own code because "closed,
 * but the board still shows it live" is a different fact from "not closed", with a different repair.
 *
 * ONE DECISION FOR BOTH PATHS, and the dispatch path's `main()` calls it: `worker-capture`'s review of #1357
 * showed the dispatch path's exit 3 lived only in `main()`, where reverting it to `DONE` left the suite green.
 *
 * A BRIDGE UNTIL THE PROJECT IS READABLE (#546): CI's token cannot read the user-owned Project, so every move
 * in CI is refused with the same `NOT_FOUND`, and trunk.yml read FAILURE on every merge while the code was
 * green (run 34769927592, `02ae7420`). When EVERY refusal is `project-unreadable`, the run exits `DONE` with a
 * DEGRADED line naming the rows; ANY other refusal still exits `STATUS_NOT_MOVED`. The cause is classified
 * where the refusal is made (`refusalCause`), never matched in log text here.
 *
 * @param prefix the log prefix -- `CLOSE-ROWS` for the immediate path, `SWEEP` for the backstop
 * @param prefix.failed the list of number
 * @param prefix.unsettled the list
 * @returns
 */
export function closeRowsExit({ failed, unsettled }: { failed: number[]; unsettled: import("./settle-closed-status.ts").Refusal[]; }, prefix: string): { code: number; lines: string[]; } {
  const lines = [];
  if (failed.length) lines.push(`${prefix}: could not close ${failed.length}: ${failed.join(" ")}`);
  const { degraded, other } = unsettledVerdict(unsettled);
  const named = (refusals: { row: number; }[]) => refusals.map((r) => `#${r.row}`).join(" ");
  if (degraded) {
    lines.push(`${prefix}: DEGRADED -- closed, but Status NOT moved for ${unsettled.length}: ${named(unsettled)} `
      + "-- every refusal was project-unreadable (the token cannot read the Project, #546)");
  } else if (unsettled.length) {
    lines.push(`${prefix}: closed, but Status NOT moved for ${unsettled.length}: ${named(unsettled)} `
      + `-- the board still shows them at a live Status (not project-unreadable: ${named(other)})`);
  }
  if (failed.length) return { code: EXIT.COULD_NOT_CLOSE, lines };
  if (other.length) return { code: EXIT.STATUS_NOT_MOVED, lines };
  return { code: EXIT.DONE, lines };
}
