#!/usr/bin/env node
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: find pushed branches with no open PR, which are otherwise invisible to CI and review
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { realpathSync } from "node:fs";
import { refuseUnknownFlags, flagValue } from "../lib/cli-flags.ts";
import { REPO } from "../project/project-identity.ts";
import { sandboxGitEnv } from "../lib/git-env.ts";
import { assertNoLeakInArgv } from "../lib/leak-patterns.ts";
import type { RowsRun } from "../plugins/contracts/code-host-rows.ts";
import { rows } from "../plugins/rows.ts";
import { BLOCKED_LABEL } from "../project/project-vocabulary.ts";

/**
 * The exit codes. Candidates are reported rather than blocked, as in this repo's other audits.
 *   0  pushed branches were examined and none is a candidate
 *   1  candidates, named one a line
 *   2  a lookup failed, which is inconclusive and never a clean sweep over an unreadable board. With `--close`, also a write that failed before any pull request was commented on or closed.
 *   3  `--close` only: a pull request had already been commented on or closed when a later call failed. The error names every one closed.
 */
export const EXIT = { OK: 0, CANDIDATES: 1, CANNOT_ASK: 2, LANDED_THEN_FAILED: 3 };

const defaultRun: (cmd: string, args: string[]) => string = (cmd, args): string => {
  assertNoLeakInArgv(cmd, args);
  return execFileSync(cmd, args,
    { encoding: "utf8", env: sandboxGitEnv(), stdio: ["ignore", "pipe", "pipe"] });
};
/** What `execFileSync` let a program print before it cut it off (1 MiB), which this tool's `gh` has always been held to. */
const EXEC_FILE_BUFFER = 1024 * 1024;

/**
 * The code host's program, run as this tool always ran `gh`: the git variables of a hook taken off (`sandboxGitEnv`), what it says on stderr kept to the failure, and the leak guard in the runner, so every call is covered.
 */
const codeHostRun = (): RowsRun => rows().runnerWith({ withoutGitEnv: true, echo: false, maxBuffer: EXEC_FILE_BUFFER, guard: (args) => assertNoLeakInArgv(rows().command, [...args]) });

const writeOut = (line: string) => { process.stdout.write(line); };
const writeErr = (line: string) => { process.stderr.write(line); };

/**
 * The OPEN-PR listing's cap, and a refusal boundary rather than a page size. `gh pr list` returns newest-first and exits 0 whether it is every PR or only the first of more, so arriving at the cap is CANNOT-ASK, never a setting to raise.
 */
export const PR_LIST_LIMIT = 400;

/** REST's maximum page size. Fewer, larger calls is the whole point of paginating over `gh pr list`. */
export const PR_PAGE_SIZE = 100;

/**
 * A runaway bound on the page walk, not a population bound. Reaching it throws, because a walk that stops at a limit cannot say whether it reached the end.
 */
export const MAX_PR_PAGES = 100;

/**
 * The CLI, returning the exit code (see `EXIT`). It reports candidates, never certainties: a rebase whose content landed under another branch's PR has the same shape, so a person reads each branch's own diff. The fetch's call count is printed whether or not anything is found, so its cost can be attributed.
 * @param argv the command-line arguments after the program and script names
 * @param deps the injected reads and output sinks, each defaulting to the real one
 * @param deps.run the function that runs git, so the reads can be driven without a repository
 * @param deps.gh the code host's runner; a `--close` that fails part-way can be driven end to end on a fake host without reaching GitHub
 * @param deps.out where normal output goes
 * @param deps.err where error output goes
 */
export function main(argv: string[] = process.argv.slice(2), { run = defaultRun, gh, out = writeOut, err = writeErr }: { run?: typeof defaultRun; gh?: RowsRun; out?: (line: string) => void; err?: (line: string) => void; } = {}): number {
  refuseUnknownFlags(["--dry-run", "--close", "--max-age-hours="],
    { entry: import.meta.url, argv, command: "node packages/agent-org/src/worktree/stranded-branches.ts" });
  if (argv.includes("--dry-run") || argv.includes("--close")) return sweepCommand(argv, { gh, err });
  const listed = listPushedAndPRs({ run, gh, err });
  if (listed === undefined) return EXIT.CANNOT_ASK;
  out(prListingLine(listed.prs));
  const noPR = branchesWithNoPR(listed.pushed, listed.prs.refs);
  const candidates = strandedOf(noPR, { run, err });
  if (candidates === undefined) return EXIT.CANNOT_ASK;
  return reportAudit({ candidates, pushedCount: listed.pushed.length, out, err });
}

function listPushedAndPRs({ run, gh, err }: { run: typeof defaultRun; gh?: RowsRun; err: (line: string) => void; }): { pushed: string[]; prs: { refs: Set<string>; calls: number; prs: number; } } | undefined {
  try {
    return { pushed: fetchPushedBranches({ run }), prs: fetchAllPRHeadRefs({ gh }) };
  } catch (error) {
    err(`COULD NOT AUDIT: ${(error as Error).message}\n`);
    return undefined;
  }
}

function prListingLine(prs: { refs: Set<string>; calls: number; prs: number; }): string {
  return `PR listing: ${prs.prs} PR(s), ${prs.refs.size} distinct head ref(s), `
    + `over ${prs.calls} REST call(s) `
    + `(core, ${PR_PAGE_SIZE}/page; \`gh pr list\` spent GraphQL and capped at ${PR_LIST_LIMIT})\n`;
}

function strandedOf(noPR: string[], { run, err }: { run: typeof defaultRun; err: (line: string) => void; }): { branch: string; aheadCount: number; }[] | undefined {
  const aheadCounts = new Map<string, number>();
  for (const branch of noPR) {
    if (!recordAheadCount({ counts: aheadCounts, branch, run, err })) return undefined;
  }
  return strandedCandidates(noPR, aheadCounts);
}

function recordAheadCount({ counts, branch, run, err }: { counts: Map<string, number>; branch: string; run: typeof defaultRun; err: (line: string) => void; }): boolean {
  try {
    counts.set(branch, aheadCount(branch, { run }));
    return true;
  } catch (error) {
    err(`COULD NOT AUDIT: ${(error as Error).message}\n`);
    return false;
  }
}

function reportAudit({ candidates, pushedCount, out, err }: { candidates: { branch: string; aheadCount: number; }[]; pushedCount: number; out: (line: string) => void; err: (line: string) => void; }): number {
  if (candidates.length === 0) {
    out(`OK  ${pushedCount} pushed branch(es) examined, none are stranded-branch `
      + `candidates (no PR of any state, and commits main does not have)\n`);
    return EXIT.OK;
  }
  for (const { branch, aheadCount: count } of candidates) out(`CANDIDATE  ${branch}  +${count} commit(s) ahead of main, no PR ever opened\n`);
  err(`\n${candidates.length} branch(es) are CANDIDATES for stranded work, out of `
    + `${pushedCount} pushed. NOT a finding: a rebase whose content landed under a DIFFERENT branch's PR `
    + `produces the identical shape. Read each branch's own diff against main before opening a PR for it.\n`);
  return EXIT.CANDIDATES;
}

/**
 * The `--dry-run`/`--close` half of `main`. A throw from the `gh pr list` lookup changed nothing, so it is CANNOT_ASK; a throw from `sweepFailure` carries its own exit code.
 * @param argv the command-line arguments after the program and script names
 * @param deps the code host's runner and where errors are written
 * @param deps.gh the code host's runner; the real one when absent
 * @param deps.err where error output goes
 */
function sweepCommand(argv: string[], { gh, err }: { gh?: RowsRun; err: (line: string) => void; }): number {
  const hours = flagValue(argv, "max-age-hours");
  const outcome = sweepOutcome({ close: argv.includes("--close"), maxAgeHours: hours ? Number(hours) : 4, gh });
  if (outcome === undefined) return EXIT.OK;
  const { exitCode, message } = (outcome.error as Error & { exitCode?: number });
  err(`${exitCode === undefined ? `COULD NOT SWEEP: ${message}` : message}\n`);
  return exitCode ?? EXIT.CANNOT_ASK;
}

function sweepOutcome(options: { close: boolean; maxAgeHours: number; gh?: RowsRun; }): { error: unknown; } | undefined {
  try {
    sweepPullRequests(options);
    return undefined;
  } catch (error) {
    return { error };
  }
}

/**
 * Closing a PR is the most destructive action here, so `--close` is typed, never a default a scheduled job runs. Without it this names what it would close and changes nothing. The count is printed even at zero, so a quiet exit cannot be mistaken for a sweep that examined nothing. Closing never deletes the PR's branch: keeping it is the safety property.
 * @param options the sweep's settings, all optional
 * @param options.now the moment the PR ages are measured from
 * @param options.maxAgeHours the age in hours past which an open PR is closed
 * @param options.close true to close the PRs decided on, false to only report them
 * @param options.gh the code host's runner; the real one when absent
 */
export function sweepPullRequests({ now = new Date(), maxAgeHours = 4, close = false, gh }: {
    now?: Date; maxAgeHours?: number; close?: boolean;
    gh?: RowsRun;
} = {}) {
  const run = gh ?? codeHostRun();
  const { decided, closing } = decideOpenPRs({ run, now, maxAgeHours });
  reportDecisions({ decided, closing, maxAgeHours, close });
  if (!close || closing.length === 0) return closing;
  closeDecided({ closing, run });
  return closing;
}

type DecidedPR = { pr: ReturnType<typeof prForDecision>; decision: ReturnType<typeof decideForPR> };

function decideOpenPRs({ run, now, maxAgeHours }: { run: RowsRun; now: Date; maxAgeHours: number; }): { decided: DecidedPR[]; closing: DecidedPR[]; } {
  const prs = fetchOpenPRs({ gh: run }).map((pr) => prForDecision(pr, now));
  const decided = prs.map((pr) => ({ pr, decision: decideForPR(pr, { maxAgeHours }) }));
  return { decided, closing: decided.filter((d) => d.decision.action === "close") };
}

function reportDecisions({ decided, closing, maxAgeHours, close }: { decided: DecidedPR[]; closing: DecidedPR[]; maxAgeHours: number; close: boolean; }): void {
  process.stdout.write(`lifetime sweep: ${decided.length} open PR(s) examined against a ${maxAgeHours}h line; `
    + `${closing.length} past it.\n`);
  for (const { pr, decision } of decided) {
    const verb = decision.action === "close" ? (close ? "CLOSING" : "WOULD CLOSE") : "keeping";
    process.stdout.write(`  ${verb.padEnd(11)} #${pr.number}  ${decision.why}\n`);
  }
}

function closeDecided({ closing, run }: { closing: DecidedPR[]; run: RowsRun; }): void {
  const closed: number[] = [];
  for (const { pr, decision } of closing) closeOne({ pr, decision, run, closed });
}

function closeOne({ pr, decision, run, closed }: DecidedPR & { run: RowsRun; closed: number[]; }): void {
  commentOnPR({ pr, decision, run, closed });
  closeCheckoutPR({ number: pr.number, run, closed });
  closed.push(pr.number);
  process.stdout.write(`  closed #${pr.number}, branch ${pr.headRefName} KEPT\n`);
}

function commentOnPR({ pr, decision, run, closed }: DecidedPR & { run: RowsRun; closed: number[]; }): void {
  try {
    rows().commentOnCheckoutPull({ number: pr.number, body: staleClosureComment(pr, decision.why), run });
  } catch (error) {
    throw sweepFailure({ closed, number: pr.number, commented: false, error });
  }
}

function closeCheckoutPR({ number, run, closed }: { number: number; run: RowsRun; closed: number[]; }): void {
  try {
    rows().closeCheckoutPull({ number, run });
  } catch (error) {
    throw sweepFailure({ closed, number, commented: true, error });
  }
}

/**
 * A failure names what had already landed, since a PR commented on or closed before it must not read as nothing done. A PR left commented but open needs only its close, because re-running `--close` would comment on it a second time.
 * @param options the write that failed
 * @param options.closed the numbers of the PRs already closed
 * @param options.number the PR whose write failed
 * @param options.commented true when its closure comment had already landed
 * @param options.error the thrown value
 */
function sweepFailure({ closed, number, commented, error }: { closed: number[]; number: number; commented: boolean; error: unknown; }): Error & { exitCode: number; } {
  const cause = error instanceof Error ? error.message.split("\n")[0] : String(error);
  if (!commented && closed.length === 0) return failedBeforeAnyWrite(number, cause, error);
  const done = closed.length > 0 ? closed.map((n) => `#${n}`).join(", ") : "none";
  const remedy = commented ? commentedRemedy(number) : uncommentedRemedy(number);
  return Object.assign(new Error(`LANDED, THEN FAILED: \`gh pr ${commented ? "close" : "comment"} ${number}\` failed `
    + `during --close. Closed with a comment, branch kept: ${done}. ${remedy}\n  ${cause}`, { cause: error }),
  { exitCode: EXIT.LANDED_THEN_FAILED });
}

function failedBeforeAnyWrite(number: number, cause: string, error: unknown): Error & { exitCode: number; } {
  return Object.assign(new Error(`COULD NOT SWEEP: \`gh pr comment ${number}\` failed before any PR was `
    + `commented on or closed -- nothing was changed.\n  ${cause}`, { cause: error }), { exitCode: EXIT.CANNOT_ASK });
}

function commentedRemedy(number: number): string {
  return `#${number} has its closure comment but is still OPEN. Run only \`gh pr close ${number}\` once the cause `
    + `below is gone -- re-running --close would post a second comment on #${number}.`;
}

function uncommentedRemedy(number: number): string {
  return `Nothing was written to #${number}. Re-running --close once the cause below is gone is safe: the PRs `
    + "already closed are no longer open.";
}

/**
 * A PR as the decision wants it. `checksGreen` is true for BEHIND and CLEAN only: BLOCKED and DIRTY are the PR's own problem, and the train will not touch them.
 * @param pr the open PR as the code host reports it
 * @param now the moment the age is measured from
 */
export function prForDecision(pr: any, now: Date) {
  return {
    number: pr.number,
    headRefName: pr.headRefName,
    ageHours: (now.getTime() - new Date(pr.createdAt).getTime()) / 3_600_000,
    isDraft: Boolean(pr.isDraft),
    labels: (pr.labels ?? []).map((label: any) => String(label.name)),
    checksGreen: pr.mergeStateStatus === "BEHIND" || pr.mergeStateStatus === "CLEAN",
    behind: pr.mergeStateStatus === "BEHIND" ? 1 : 0,
  };
}

/**
 * Open PRs with the four fields the decision needs, in one call. `statusCheckRollup` is not used for `checksGreen`: it unions superseded check runs, so a PR whose latest run passed reads as failing. The mergeable state is asked for instead, which is what the merge train acts on. Reaching the cap refuses, since the sweep would otherwise act on a truncated, newest-first slice.
 * @param options the sweep's options
 * @param options.gh the code host's runner; the real one when absent
 */
export function fetchOpenPRs({ gh }: { gh?: RowsRun; } = {}) {
  const parsed = rows().openPullsForSweep({ limit: PR_LIST_LIMIT, run: gh ?? codeHostRun() });
  if (parsed.length === PR_LIST_LIMIT) {
    throw new Error(`stranded-branches: gh returned exactly ${PR_LIST_LIMIT} OPEN PRs, the configured `
      + "--limit -- cannot tell whether that is every open PR or a truncated, newest-first slice. "
      + "Refusing to sweep a population that may be missing its oldest members, which are exactly the "
      + "ones a lifetime sweep acts on.");
  }
  return parsed;
}

/**
 * The comment a closed PR gets. The branch is kept and the comment says so, because a sweep that also deleted it would destroy work that may be sound. A PR left open this long costs more to resolve than to rebuild.
 * @param pr the PR being closed
 * @param pr.number the PR's number
 * @param pr.headRefName the branch the PR was opened from, which the closure keeps
 * @param why the reason the sweep gave for closing
 */
export function staleClosureComment(pr: { number: number; headRefName: string; }, why: string) {
  return `Closed as STALE by the lifetime sweep, not rejected — ${why}.\n\n`
    + `**The branch \`${pr.headRefName}\` is kept.** Nothing is lost: rebuild from today's \`main\` and open `
    + "a fresh PR. That is what happened to #172, whose branch was kept and whose content was re-derived "
    + "from it in an hour once the decision was made.\n\n"
    + "This is not a judgement on the work. A PR open this long is behind far enough that resolving it "
    + "costs more than rebuilding it, and every merge in this repository's record has happened well "
    + "inside the window.";
}

/**
 * Four hours sits above the 90th percentile time to merge (2.5 hours) and far below anything that has failed to merge. PRs no longer drift unattended, so an old PR is one that is abandoned rather than merely stale. A PR labelled `blocked` was refused by a person, and a clock does not overrule that. A green PR that is merely behind is the merge train's, waiting its turn, and closing it would punish it for the queue's latency. The age is shown in hours and minutes, since one decimal would render 3.98h and 4.02h alike and misstate a kept PR on the boundary.
 * @param pr the open PR, with the age and merge state the decision reads
 * @param pr.number the PR's number
 * @param pr.ageHours how long the PR has been open, in hours
 * @param pr.isDraft true when the PR is a draft
 * @param pr.labels the PR's label names
 * @param pr.checksGreen true when the merge state is BEHIND or CLEAN
 * @param pr.behind 1 when the PR is behind main, otherwise 0
 * @param options the sweep's options
 * @param options.maxAgeHours the age in hours past which a PR is closed
 */
export function decideForPR(pr: {
        number: number; ageHours: number; isDraft?: boolean; labels?: string[];
        checksGreen?: boolean; behind?: number;
    }, { maxAgeHours }: { maxAgeHours: number; }): { action: "close"; why: string; } | { action: "keep"; why: string; } {
  const age = `${Math.floor(pr.ageHours)}h${String(Math.round((pr.ageHours % 1) * 60)).padStart(2, "0")}m`;
  if (pr.ageHours < maxAgeHours) return { action: "keep", why: `${age} old, under the ${maxAgeHours}h line` };
  const kept = keepReasonOf(pr);
  if (kept !== undefined) return { action: "keep", why: kept };
  return { action: "close",
    why: `${age} old, past the ${maxAgeHours}h line, and not waiting on anything` };
}

function keepReasonOf(pr: { isDraft?: boolean; labels?: string[]; checksGreen?: boolean; behind?: number; }): string | undefined {
  if (pr.isDraft) return "a draft is not offered for merge, so its age says nothing";
  if ((pr.labels ?? []).includes(BLOCKED_LABEL)) return `labelled \`${BLOCKED_LABEL}\` -- a person refused this, and a clock does not overrule it`;
  if (pr.checksGreen === true && (pr.behind ?? 0) > 0) {
    return "green and behind, so it is the merge train's and is waiting its turn -- closing it would "
      + "punish a PR for the queue's latency rather than for its own staleness";
  }
  return undefined;
}

/**
 * A branch with no PR and no commits ahead of main is not a candidate: it is an empty push, or its tip equals main's, and neither is stranded work.
 * @param noPRBranches the pushed branches that never had a PR
 * @param aheadCounts how many commits each branch carries that main lacks
 */
export function strandedCandidates(noPRBranches: string[], aheadCounts: Map<string, number>): { branch: string; aheadCount: number; }[] {
  return noPRBranches
    .map((branch) => ({ branch, aheadCount: aheadCounts.get(branch) ?? 0 }))
    .filter((c) => c.aheadCount > 0);
}

/**
 * How many commits `branch` carries that `origin/main` lacks. Trustworthy only for a branch already known to have no PR: on a squash-merged branch it reproduces the false positive this tool exists to avoid.
 * @param branch the branch name, without the `origin/` prefix
 * @param deps the injected git runner; the real one when absent
 * @param deps.run the function that runs git
 */
export function aheadCount(branch: string, { run = defaultRun }: { run?: typeof defaultRun; } = {}): number {
  try {
    return Number(run("git", ["rev-list", "--count", `origin/main..origin/${branch}`]).trim());
  } catch (cause) {
    throw new Error(`stranded-branches: could not compute how far ${branch} is ahead of main -- `
      + `refusing to guess. ${(cause as Error).message}`, { cause });
  }
}

/**
 * Which pushed branches have never had a PR, of any state. A squash merge needs a PR, so a branch that never had one cannot have been squash-merged, which is what makes the commit count trustworthy. `worktrees:prune` and `merge-guard` cannot see such a branch by design, since one asks about merges and the other takes a PR number.
 * @param pushed the pushed branch names
 * @param prHeadRefs the head branch of every PR, in any state
 */
export function branchesWithNoPR(pushed: string[], prHeadRefs: Set<string>): string[] {
  return pushed.filter((branch) => !prHeadRefs.has(branch));
}

/**
 * Every branch name that has ever had a PR opened against it, in any state, paginated to the end. It throws on failure rather than returning an empty set, since a missing PR would make the tool report a branch as stranded when it is not. It uses REST, because `gh pr list` spends the scarce GraphQL budget. Pages are read in ascending creation order, so a PR opened mid-walk does not shift the pages. The walk ends at a short page, because a full page proves nothing and asking again costs one call. `prs` counts rows and `refs` counts distinct branches, since one branch can back two PRs.
 * @param deps the code host's runner; the real one when absent
 * @param deps.gh the code host's runner; the real one when absent
 */
export function fetchAllPRHeadRefs({ gh }: { gh?: RowsRun; } = {}): { refs: Set<string>; calls: number; prs: number; } {
  let walk: HeadWalk = { refs: new Set<string>(), calls: 0, prs: 0, last: false };
  for (let page = 1; page <= MAX_PR_PAGES; page += 1) {
    walk = readNextHeadPage(walk, { gh, page });
    if (walk.last) return { refs: walk.refs, calls: walk.calls, prs: walk.prs };
  }
  throw new Error(`stranded-branches: still receiving full pages after ${MAX_PR_PAGES} of `
    + `${PR_PAGE_SIZE} -- refusing to guess whether that is the end. Either this repo has more than `
    + `${MAX_PR_PAGES * PR_PAGE_SIZE} PRs, in which case raise MAX_PR_PAGES deliberately, or the walk `
    + "is not advancing.");
}

type HeadWalk = { refs: Set<string>; calls: number; prs: number; last: boolean; };

function readNextHeadPage(walk: HeadWalk, { gh, page }: { gh?: RowsRun; page: number; }): HeadWalk {
  const heads = fetchPRHeadRefPage({ gh, page });
  for (const ref of heads) walk.refs.add(ref);
  return { refs: walk.refs, calls: walk.calls + 1, prs: walk.prs + heads.length, last: heads.length < PR_PAGE_SIZE };
}

/**
 * A head ref that cannot be read is refused rather than read as the text `null`, which could pass for a real branch name.
 * @param options the page request
 * @param options.gh the code host's runner; the real one when absent
 * @param options.page the 1-based page to read
 */
function fetchPRHeadRefPage({ gh, page }: { gh?: RowsRun; page: number; }): string[] {
  const read = pullHeadRefsPage({ gh, page });
  if ("unreadable" in read) throw new Error(`stranded-branches: ${read.unreadable}`);
  return read.refs;
}

function pullHeadRefsPage({ gh, page }: { gh?: RowsRun; page: number; }) {
  try {
    return rows().pullHeadRefsPageOf({ repo: REPO, page, pageSize: PR_PAGE_SIZE, run: gh ?? codeHostRun() });
  } catch (cause) {
    throw new Error(`stranded-branches: could not list PRs from ${REPO} (page ${page}) -- refusing to `
      + `guess. ${(cause as Error).message}`, { cause });
  }
}

/**
 * Every branch pushed under `origin/agent/*` or `origin/lead/*`, the two prefixes this repo's own worktree and branch convention uses (see `prune-worktrees.ts`'s `isStandingBranch`), with the `origin/` prefix stripped so it matches a PR's `headRefName` verbatim.
 * @param deps the injected git runner; the real one when absent
 * @param deps.run the function that runs git
 */
export function fetchPushedBranches({ run = defaultRun }: { run?: typeof defaultRun; } = {}): string[] {
  const raw = readPushedRefs(run);
  return raw.split("\n").map((line) => line.trim()).filter(Boolean).map((r) => r.replace(/^origin\//, ""));
}

function readPushedRefs(run: typeof defaultRun): string {
  try {
    return run("git", ["for-each-ref", "--format=%(refname:short)",
      "refs/remotes/origin/agent", "refs/remotes/origin/lead"]);
  } catch (cause) {
    throw new Error(`stranded-branches: could not list pushed branches -- refusing to guess. `
      + `${(cause as Error).message}`, { cause });
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  process.exitCode = main();
}
