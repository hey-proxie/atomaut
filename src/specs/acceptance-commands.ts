#!/usr/bin/env node
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: run a PR's own stated Acceptance/Refutation command(s) and report RAN/REFUSED/MISSING NOTHING HAS EVER RUN A ROW'S ACCEPTANCE COMMAND -- pipeline unit 2, #353. Every PR body in this repo carries an `Acceptance:` line and its own PR argues its case; the only thing that has ever executed it is the author, reporting the result in prose. `capture-check` was mandatory after any `capture-core.mjs` change and had never run once; `scorer:verify` was a security check on the one artefact this project publishes and nothing invoked it; `release:gate` was broken from the day it was written. Every one of those was found the first time something actually ran it. This is the thing that actually runs it.
/**
 * Three outcomes, RAN, REFUSED and MISSING, must never collapse into two: a PR with no Acceptance line fails the job, because a check that finds nothing must not report green.
 * REFUSED never gates, since a GitHub-hosted runner has no fleet, lab or Windows worker, and `runs/` is gitignored, so a corpus-reading gate would examine nothing.
 * An `Acceptance: none` line must carry a reason, so "nobody wrote one" and "deliberately none" stay different states.
 * Only `Acceptance:` runs here: a mutation check edits real files and is slower, so it does not join this job.
 * `Closes:` is required on the same shape, and a row is never inferred from a branch name or title.
 * The job runs on `pull_request` in `ci.yml`, never `pull_request_target`, because it runs the author's own commands, so nothing in this file grants itself write access.
 * Every reader of the section parser must decide whether it takes the first match or all of them: `Closes` lines are all read, since GitHub closes for each, and a second `Acceptance:` header fails the job as a duplicate.
 * Read `headerIndices` before adding a fourth section reader.
 * The names re-exported at the foot of this file are the package's public interface, which public-interface.test.ts checks.
 */
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { pnpmCliInvocation } from "../lib/npm-cli-executable.ts";
import { existsSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { refuseUnknownFlags } from "../lib/cli-flags.ts";
import { sandboxGitEnv } from "../lib/git-env.ts";
import { ciInputOf, runCiBodyReports, thisPullRequestInput, type BodyReportInput } from "../acceptance-commands/acceptance-report-and-closure.ts";
import { runAcceptanceCommand } from "../acceptance-commands/suite-and-checkout-commands.ts";

/**
 * agent-org#1502 (ADR 0045 cut c, a11ign#5460): WHO MAY HAVE ITS ACCEPTANCE COMMAND RUN ON THE ORG SIDE, AND WHERE.
 *
 * WHERE: the HOST GATE, on a pull request it already reads (plan a11ign#928 section 2: what starts it is an event on a11ign, so the gate and not a
 * scheduled workflow). It runs the command in its own checkout of the pull request's merge ref, as the engineer's `pr:open` already ran the same
 * command in the engineer's worktree: the command's author and its runner are one trust domain, which is the whole of why it may run there.
 *
 * WHO: a pull request is eligible only when ALL FOUR hold, and every doubt is "not eligible", never "eligible":
 *   1. GitHub says it is not from a fork (`isCrossRepository === false`), read and never inferred from a name;
 *   2. when `headRepository` names a repository, it is the base repository (a second reading of 1, which can only refuse);
 *   3. its branch is `agent/*`, the branch family the org's sessions open;
 *   4. its author is an identity the host declares: `byDeclaredIdentity` is `review-trust.ts`'s `reviewTrustOf(pr, declared) === INSIDE`, the one trust
 *      decision the reviewer already uses, INJECTED and not imported -- that module reaches `gh`, and importing it here would charge a token to every
 *      acceptance command whose closure includes this file (`packaging/board-snapshot-scope.test.ts` and #621's self-reference pin say so).
 * An outside pull request meets NONE of this: no checkout, no process, no read of its body past the fields above.
 *
 * `reason` is the sentence a person reads, so each refusal names the first rule that failed.
 */
export type OrgSidePullRequest = {
  number?: unknown; headRefName?: unknown; headRefOid?: unknown; isCrossRepository?: unknown; body?: unknown;
  headRepository?: { name?: unknown; nameWithOwner?: unknown; } | null; author?: { login?: unknown; } | null;
};
export const ORG_SIDE_BRANCH_PREFIX = "agent/";

/** `pass` and `fail` are the command's own verdict at `head`; `not-run` is every other state, which ARMS NOTHING (an unread verdict is not a pass). */
export type OrgSideVerdict = { kind: "pass" | "fail" | "not-run"; head: string | null; lines: string[]; why: string; };

/**
 * agent-org#1579 (the epic "agent-org stands alone", a11ign#928): THE OUTSIDE HOME OF a11ign's `acceptance` JOB, SHIPPED OFF, AND SHADOW WHEN ON.
 *
 * The flag is `outside.acceptance` in the project's `.agent-org/decisions.json`; the caller reads it with `decision-provider.ts`'s `readSwitches` (absent = off) and hands
 * the record here, so this file imports no reader that reaches `gh` (the #1502 note on `byDeclaredIdentity` is the same reason). OFF: nothing is checked out, run or read.
 * ON: the verdict {@link orgSideAcceptanceVerdict} gives is RECORDED beside the job's, and `blocks` is the literal `false`: a shadow verdict arms nothing and holds nothing,
 * and the job stays in `gate`'s `needs`. Revert is the flag set `false`.
 *
 * THE FIRST READ (what the job does that the outside home did not, a11ign#928 section 3 named the commands and not their equivalence): the job's `class` report reads the labels of
 * the rows a pull request closes (`ACCEPTANCE_ROW_LABELS`), and the #1502 verdict handed it no reader, so it said NOT CHECKED where the job said pass or fail. `rowLabels` is now a seam of the verdict.
 * Not built here, said so: the job's Dependabot wait for a body is moot (only `agent/*` by a declared identity is eligible) and its `History: full` deepen is moot in the host's full clone.
 */
export const OUTSIDE_ACCEPTANCE_FLAG = "outside.acceptance";
export const outsideAcceptanceOn = (switches: Readonly<Record<string, unknown>> | null | undefined): boolean => switches?.[OUTSIDE_ACCEPTANCE_FLAG] === true;

/** `agree`: the same pass or fail as the job. `disagree`: the two differ, which the canary counts. `not-compared`: the home did not run, or the job's verdict was not read. */
export type ShadowAcceptance =
  | { on: false; }
  | { on: true; blocks: false; verdict: OrgSideVerdict; job: "pass" | "fail" | null; agreement: "agree" | "disagree" | "not-compared"; };

/**
 * A caller that remembers verdicts by head hands its own `verdictOf`, and then the seams are not used.
 * @param pr the pull request, or null or undefined when it was not read
 * @param given the switches, the job's verdict and the verdict seam
 * @param given.switches the project's switches, as the caller read them
 * @param given.job the job's own verdict, or null when it was not read
 * @param given.verdictOf the caller's verdict for a pull request, when it has one
 */
export function shadowAcceptanceVerdict(pr: OrgSidePullRequest | null | undefined, { switches, job = null, verdictOf, ...seams }: {
  switches: Readonly<Record<string, unknown>> | null | undefined; job?: "pass" | "fail" | null;
  verdictOf?: (pr: OrgSidePullRequest | null | undefined) => OrgSideVerdict;
} & Parameters<typeof orgSideAcceptanceVerdict>[1]): ShadowAcceptance {
  if (!outsideAcceptanceOn(switches)) return { on: false };
  const verdict = verdictOf === undefined ? orgSideAcceptanceVerdict(pr, seams) : verdictOf(pr);
  const agreement = verdict.kind === "not-run" || job === null ? "not-compared" : verdict.kind === job ? "agree" : "disagree";
  return { on: true, blocks: false, verdict, job, agreement };
}

/**
 * The org side's run of ONE pull request's acceptance family, behind {@link orgSideAcceptanceEligibility}. `checkout` and `report` are the seams, and the
 * test of "an outside pull request executes nothing" is that neither is called for it: `checkout` is the only thing that puts the pull request's files
 * on the host and `report` the only thing that runs its text. A checkout that throws, a body that is not text and a head the checkout does not hold are
 * `not-run`, never `pass`.
 *
 * @param pr the pull request whose acceptance family is run, or null or undefined when it was not read
 * @param seams the run's seams: what decides eligibility, how the head lands on the host, and what runs on it
 * @param seams.byDeclaredIdentity whether the pull request's author is an identity the host declares
 * @param seams.baseRepo the repository the pull request's head must belong to
 * @param seams.checkout the directory holding the merge of this head into the base, or a throw saying why not; given the head it must hold
 * @param seams.prepare makes that directory runnable (its dependencies installed). A throw is `not-run`, NEVER `fail`: a checkout that could not be prepared
 *   says nothing about the pull request, and a fresh worktree has no `node_modules` (the first real run, a11ign#5555, failed `rstest not found` for that reason)
 * @param seams.report runs the pull request body's acceptance report in that directory and gives its verdict
 * @param seams.release frees the checkout directory after the run, whatever the verdict
 * @param seams.rowLabels the labels of the rows the pull request closes, handed to the report input; absent, the input carries none
 */
export function orgSideAcceptanceVerdict(pr: OrgSidePullRequest | null | undefined, { byDeclaredIdentity, baseRepo, checkout, prepare = () => {}, report = defaultOrgSideReport, release = () => {}, rowLabels }: {
  byDeclaredIdentity: (pr: OrgSidePullRequest) => boolean; baseRepo: string; checkout: (head: string, number: number) => string; prepare?: (cwd: string) => void;
  report?: (input: BodyReportInput, cwd: string) => { ok: boolean; lines: string[]; }; release?: (cwd: string) => void; rowLabels?: BodyReportInput["rowLabels"];
}): OrgSideVerdict {
  const eligibility = orgSideAcceptanceEligibility(pr, { byDeclaredIdentity, baseRepo });
  if (!eligibility.eligible) return { kind: "not-run", head: null, lines: [], why: `not run on the org side: ${eligibility.reason}` };
  const head = headOf(pr);
  const number = Number(pr?.number);
  if (head === null || !Number.isInteger(number)) return { kind: "not-run", head, lines: [], why: "not run: the pull request's head or number was not read" };
  if (typeof pr?.body !== "string") return { kind: "not-run", head, lines: [], why: "not run: the pull request's body was not read" };
  return checkedOutVerdict({ checkout, number, head, body: pr.body, author: String(pr.author?.login), prepare, report, release, rowLabels });
}

interface ReportRun {
  body: string;
  author: string;
  head: string;
  cwd: string;
  prepare: (cwd: string) => void;
  report: (input: BodyReportInput, cwd: string) => { ok: boolean; lines: string[]; };
  release: (cwd: string) => void;
  rowLabels: BodyReportInput["rowLabels"];
}

interface CheckoutRun extends Omit<ReportRun, "cwd"> {
  checkout: (head: string, number: number) => string;
  number: number;
}

function checkedOutVerdict({ checkout, number, head, ...rest }: CheckoutRun): OrgSideVerdict {
  const dir = checkoutDir(checkout, head, number);
  if ("failure" in dir) return { kind: "not-run", head, lines: [], why: `not run: no checkout at ${head.slice(0, 8)} (${dir.failure})` };
  return reportInCheckout({ ...rest, head, cwd: dir.cwd });
}

function checkoutDir(checkout: CheckoutRun["checkout"], head: string, number: number): { cwd: string; } | { failure: string; } {
  try {
    return { cwd: checkout(head, number) };
  } catch (error) {
    return { failure: firstLine(error) };
  }
}

function reportInCheckout(run: ReportRun): OrgSideVerdict {
  try {
    return reportOrNotRun(run);
  } finally {
    run.release(run.cwd);
  }
}

function reportOrNotRun({ body, author, head, cwd, prepare, report, rowLabels }: ReportRun): OrgSideVerdict {
  const failure = preparationFailure(prepare, cwd);
  if (failure !== null) return { kind: "not-run", head, lines: [], why: `not run: the checkout at ${head.slice(0, 8)} could not be prepared (${failure})` };
  const result = report(thisPullRequestInput(body, cwd, { author, run: (command) => runAcceptanceCommand(command, { cwd }), ...rowLabelsPart(rowLabels) }), cwd);
  return runVerdict(result, head);
}

function preparationFailure(prepare: ReportRun["prepare"], cwd: string): string | null {
  try {
    prepare(cwd);
    return null;
  } catch (error) {
    return firstLine(error);
  }
}

/**
 * The pull request's head commit, or null when it was not read as a non-empty string.
 * @param pr the pull request, when it was read
 * @returns its head's oid
 */
function headOf(pr: OrgSidePullRequest | null | undefined): string | null {
  return typeof pr?.headRefOid === "string" && pr.headRefOid !== "" ? pr.headRefOid : null;
}

/**
 * A thrown value's message's first line, cut to 160 characters, as the run's not-run reasons name it.
 * @param error what was thrown
 * @returns the first line of its message
 */
function firstLine(error: unknown): string {
  return String((error as Error).message ?? error).split("\n")[0].slice(0, 160);
}

/**
 * The verdict a finished run's report gives: pass or fail, with the head it ran at and the report's lines.
 * @param result the report's outcome
 * @param result.ok whether the report passed
 * @param result.lines the report's lines
 * @param head the head the run was made at
 * @returns the verdict
 */
function runVerdict(result: { ok: boolean; lines: string[]; }, head: string): OrgSideVerdict {
  return { kind: result.ok ? "pass" : "fail", head, lines: result.lines, why: result.ok ? `acceptance passed at ${head.slice(0, 8)}` : `acceptance FAILED at ${head.slice(0, 8)}` };
}

/**
 * The row labels the report input carries: the pull request's rows' labels when there are any, and nothing when there are not.
 * @param rowLabels the labels of the rows the pull request closes, when it names any
 * @returns the input's `rowLabels` field, or an empty object
 */
function rowLabelsPart(rowLabels: BodyReportInput["rowLabels"]): { rowLabels?: BodyReportInput["rowLabels"] } {
  return rowLabels === undefined ? {} : { rowLabels };
}

export function orgSideAcceptanceEligibility(pr: OrgSidePullRequest | null | undefined, { byDeclaredIdentity, baseRepo }: { byDeclaredIdentity: (pr: OrgSidePullRequest) => boolean; baseRepo: string; }):
  { eligible: true; } | { eligible: false; reason: string; } {
  const no = (reason: string) => ({ eligible: false as const, reason });
  if (pr === null || pr === undefined) return no("no pull request was read");
  const fork = forkRefusal(pr);
  if (fork !== null) return no(fork);
  const headMismatch = headRepositoryRefusal(pr, baseRepo);
  if (headMismatch !== null) return no(headMismatch);
  if (typeof pr.headRefName !== "string" || !pr.headRefName.startsWith(ORG_SIDE_BRANCH_PREFIX)) return no(`its branch is not \`${ORG_SIDE_BRANCH_PREFIX}*\``);
  if (!byDeclaredIdentity(pr)) return no(`its author \`${String(pr.author?.login ?? "")}\` is not an identity the host declares`);
  return { eligible: true };
}

/**
 * Why `pr` is refused as from a fork, or null when GitHub said it is the base repository's own: the cross-repository flag, and the unreadable case that
 * is outside with it.
 * @param pr the pull request that was read
 * @returns the refusal's words, or `null`
 */
function forkRefusal(pr: OrgSidePullRequest): string | null {
  if (pr.isCrossRepository !== false) return pr.isCrossRepository === true ? "it is from a fork" : "GitHub did not say whether it is from a fork, and unreadable is outside";
  return null;
}

/**
 * Why `pr`'s head repository is not `baseRepo`'s, or null when it is that repository or the head names none: the head's name, compared case-insensitively
 * against the base and its repository half.
 * @param pr the pull request that was read
 * @param baseRepo the repository the head must belong to
 * @returns the refusal's words, or `null`
 */
function headRepositoryRefusal(pr: OrgSidePullRequest, baseRepo: string): string | null {
  const head = pr.headRepository;
  const named = typeof head?.nameWithOwner === "string" ? head.nameWithOwner : typeof head?.name === "string" ? head.name : null;
  if (named !== null && named.toLowerCase() !== baseRepo.toLowerCase() && named.toLowerCase() !== baseRepo.split("/").at(-1)?.toLowerCase()) {
    return `its head repository is \`${named}\`, not \`${baseRepo}\``;
  }
  return null;
}

const defaultOrgSideReport = (input: BodyReportInput) => runCiBodyReports(input);

/**
 * THE DEFAULT CHECKOUT: `refs/pull/<n>/merge` fetched into a detached worktree under `scratch`, which is what CI's `pull_request` checkout is and what
 * `changedFilesOfThisPullRequest` reads (HEAD a merge commit, first parent the base). The merge ref is GitHub's and may be stale, so its second parent
 * must BE the head the gate asked about; a stale one throws. `git` is the seam so a test needs no remote.
 * @param given the repository the merge ref is fetched from, the directory checkouts go under, and the git seam
 * @param given.repoRoot the repository the merge ref is fetched from
 * @param given.scratch the directory the checkouts are created under
 * @param given.git runs `git` with the arguments and directory it is given
 */
export function checkoutPullRequestMerge({ repoRoot, scratch, git = (args, cwd) => execFileSync("git", args, { cwd, encoding: "utf8", env: sandboxGitEnv() }) }: {
  repoRoot: string; scratch: string; git?: (args: string[], cwd: string) => string;
}): (head: string, number: number) => string {
  return (head, number) => checkoutMergeOf({ repoRoot, scratch, git, head, number });
}

function checkoutMergeOf({ repoRoot, scratch, git, head, number }: { repoRoot: string; scratch: string; git: (args: string[], cwd: string) => string; head: string; number: number; }): string {
  git(["fetch", "--quiet", "origin", `refs/pull/${number}/merge`], repoRoot);
  const merged = git(["rev-parse", "FETCH_HEAD"], repoRoot).trim();
  const parents = git(["rev-list", "--parents", "-n", "1", merged], repoRoot).trim().split(/\s+/).slice(1);
  if (parents[1] !== head) throw new Error(`the merge ref's head is ${String(parents[1]).slice(0, 8)}, not ${head.slice(0, 8)}`);
  const dir = join(scratch, `pr-${number}-${head.slice(0, 12)}`);
  git(["worktree", "add", "--detach", "--force", dir, merged], repoRoot);
  return dir;
}

/**
 * The `prepare` of {@link checkoutPullRequestMerge}: the checkout's own lockfile, installed from the host's store with NO network and NO lifecycle scripts,
 * so what runs next is the pull request's command and nothing an install pulled in. A tree that is not a pnpm workspace has no lockfile and needs none.
 * A bare `pnpm` does not spawn on Windows, where it is `pnpm.cmd`, so the install goes through the helper.
 * @param given the install and the lockfile check, both optional
 * @param given.run runs the install in the directory it is given
 * @param given.exists tells whether a path exists
 */
export function installPullRequestCheckout({ run = (cwd: string) => {
  const pnpm = pnpmCliInvocation(["install", "--frozen-lockfile", "--offline", "--ignore-scripts"]);
  execFileSync(pnpm.command, pnpm.args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}, exists = existsSync }: {
  run?: (cwd: string) => void; exists?: (path: string) => boolean;
} = {}): (cwd: string) => void {
  return (cwd) => { if (exists(join(cwd, "pnpm-lock.yaml"))) run(cwd); };
}

/**
 * The `release` of {@link checkoutPullRequestMerge}: the worktree it added is removed, so a tick leaves no checkout of a pull request's files behind.
 * @param given the repository the worktree was added to, and the git seam
 * @param given.repoRoot the repository the worktree was added to
 * @param given.git runs `git` with the arguments and directory it is given
 */
export function releasePullRequestCheckout({ repoRoot, git = (args, cwd) => execFileSync("git", args, { cwd, encoding: "utf8", env: sandboxGitEnv() }) }: {
  repoRoot: string; git?: (args: string[], cwd: string) => string;
}): (cwd: string) => void {
  return (cwd) => { git(["worktree", "remove", "--force", cwd], repoRoot); };
}

/**
 * The PR body comes from an environment variable, never argv: a body is adversarial input, and a shell argument would put it on a command line for something else to misinterpret.
 * GitHub Actions' own `env:` mapping keeps it one opaque string, never re-parsed as shell.
 */
function main() {
  refuseUnknownFlags([], { entry: import.meta.url, command: "node packages/agent-org/src/specs/acceptance-commands.ts" });
  const result = runCiBodyReports(ciInputOf(process.env));
  for (const line of result.lines) console.log(line);
  process.exit(result.ok ? 0 : 1);
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) main();

export { extractClosesDeclaration, closesReferences, acceptanceSourceOfThisPullRequest, prAuthorFromEnv } from "../acceptance-commands/acceptance-report-and-closure.ts";
export { hasFullHistoryDeclaration } from "../acceptance-commands/command-classes-and-declarations.ts";
