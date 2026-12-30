// @ts-check
/**
 * A ticket-mode check never arms a pull request: arming is a merge, and a ticket worker never merges. Nothing here imports `pr-open.ts`, which imports this file.
 * `ticketClosesReport` is re-exported from here for the callers that took it from this file; it lives in the leaf `ticket-references.ts`, which CI's own `closes` report reads too.
 */
import { existsSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";

import type { BodyReport, DiffReading } from "../../acceptance-commands/acceptance-report-and-closure.ts";
import { CI_BODY_REPORTS } from "../../acceptance-commands/acceptance-report-and-closure.ts";
import { activatePlugins, realPluginDependencies } from "../../plugins/active.ts";
import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import { DEFAULT_KEYWORDS } from "../../plugins/contracts/tracker-records.ts";
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { defaultCatalog } from "../../plugins/registry.ts";
import { gateHelpers } from "../../plugins/reviewing-gate.ts";
import { regionPassLine, regionRefusalText, regionScopeOf, standingAgainstRegion } from "../../pulls/pr-open-region.ts";
import { readTreeRoot } from "../../region-paths/tree-root.ts";
import { declaredRegionFiles } from "../../specs/region-paths.ts";
import { afterMergeRunsOf } from "../after-merge/body-part.ts";
import type { TicketFacts } from "../paperwork/misses.types.ts";
import { pathsAsRegion } from "../plan-claims/overlap.ts";
import { stepPathsOf } from "../plan-claims/plan-step-sections.ts";
import { stepRegionName, stepRegionOf } from "../plan-claims/step-region.ts";
import { currentPlanOf, readPlanFile } from "../pool-ticket-text/plan-file-reading.ts";
import type { TicketSettings } from "../settings/index.types.ts";
import { readStackBase, stackBaseFile } from "../stacked-pulls/stack-rebase.ts";
import { ticketDirectory, ticketFolder } from "../ticket-source/ticket-paths.ts";
import { refuse, ticketClosesReport } from "../ticket-source/ticket-references.ts";
import { READY_FILE } from "../worker-files/worker-files.ts";
import { hostSettingsOf, TICKET_ENV } from "../worktree-command.ts";
import type { GitSync } from "./index.types.ts";
import { LOCAL_REVIEW_FILE, LOCAL_REVIEW_RECORD_FILE, localReviewCheck, readLocalReviews } from "./local-review-record.ts";
import { baseRefusal, defaultBranchOf, namedBaseOf } from "./pr-base-rule.ts";
import type { BodyReportsOptions, ChangesetOptions, ContextInputs, DiffNames, LocalReviewStepInputs, PreReviewReport, RegionCheckInputs, RegionFilesInputs, RegionVerdictInputs, StepCheck, StepVerdict, TicketChecks, TicketChecksInputs, TicketContext, TicketEnvironment, TicketPlaceInputs, TicketReadDependencies, TicketRegion, TrackerOpener } from "./pr-open-ticket.types.ts";
import { stackedBaseCheck } from "./stacked-base-check.ts";
import type { StackedBaseField, StackedBaseReaders } from "./stacked-base-check.types.ts";
export { ticketClosesReport } from "../ticket-source/ticket-references.ts";

/**
 * THE TICKET, READ: the run's key and branch from the environment, the ticket and its files from the tracker, and the tree from `git`. Throws when
 * the ticket cannot be read or the run's branch is unset, and the caller refuses the create with the reason, as it does for an unreadable row.
 * The tracker's key is read only to make the two reads; nothing is written to the tracker and the key is never printed. Absence is not proof that the diff is inside its Region, so an unreadable ticket refuses the create.
 * @param environment the environment the run was started with
 * @param dependencies the seams the reads go through, each replaced by a test
 * @param dependencies.settings the host settings
 * @param dependencies.source the tracker, built from the settings
 * @param dependencies.git runs `git` in the tree `pr:open` runs in
 * @param dependencies.exists whether a file exists
 * @param dependencies.read reads the local review's record
 * @param dependencies.pulls reads a branch's pull requests, for a tree built on another branch
 * @param dependencies.head reads a pull request's head, for the same tree
 */
export async function readTicketContext(environment: TicketEnvironment, { settings = () => hostSettingsOf(environment), source = trackerOf, git, exists = existsSync, read, pulls, head }: TicketReadDependencies): Promise<TicketContext> {
  const key = environment[TICKET_ENV.key] ?? "";
  const branch = environment[TICKET_ENV.branch] ?? "";
  if (branch === "") throw new Error(`${TICKET_ENV.branch} is unset, so the branch the ticket's worktrees are made on is not known`);
  const host = settings();
  const tracker = await source(host);
  const ticket = await tracker.read(key);
  if (ticket === null) throw new Error(`the tracker has no ticket ${key}`);
  const region = await regionOf(tracker, ticket, host.plan);
  const tree = gitOrNull(git, ["rev-parse", "--show-toplevel"]);
  return withStackedBase(contextOf({ key, branch, host, tracker, region, tree, exists, read }), host, { pulls, head });
}

/** `context` with the base `stack-base.json` under `host` records for this tree's repository, read by `readers` (HEY-567). */
async function withStackedBase(context: TicketContext, host: TicketSettings, readers: Partial<StackedBaseReaders>): Promise<TicketContext> {
  return { ...context, ...(await stackedBaseIn(context, host, readers)) };
}

/** The recorded base, or nothing: `host` and the `key` locate the record, and one of another repository than `treeKey` says nothing of this tree. `pulls` and `head` are the code host's unless given. */
async function stackedBaseIn({ key, treeKey }: TicketContext, host: TicketSettings, { pulls, head }: Partial<StackedBaseReaders>): Promise<StackedBaseField> {
  const record = await readStackBase(stackBaseFile(host, key));
  if (record === null || record.repo !== treeKey) return {};
  const codeHost = await codeHostReaders();
  return { stackBase: { branch: record.branch, sha: record.sha, pulls: pulls ?? codeHost.pulls, head: head ?? codeHost.head } };
}

/** Imported only when a tree has a recorded base: the module reads the project's identity as it loads, which `ticket:paperwork`, a reader of this file, does not need. */
async function codeHostReaders(): Promise<StackedBaseReaders> {
  const { defaultBranchPulls, defaultPrHead } = await import("../../pr-open/git-and-row-reads.ts");
  return { pulls: defaultBranchPulls, head: defaultPrHead };
}

/**
 * What a run's pull request is read against, as `pr:open` reads it: the Region (the current plan's `## Paths`, then the ticket's description, then that plan), the After-merge lines and the tracker's words. Throws when the ticket cannot be read.
 * @param key the ticket's key
 * @param host the host settings
 * @param source the tracker, built from the settings
 */
export async function ticketPaperworkOf(key: string, host: TicketSettings, source: TrackerOpener = trackerOf): Promise<TicketFacts> {
  const tracker = await source(host);
  const ticket = await tracker.read(key);
  if (ticket === null) throw new Error(`the tracker has no ticket ${key}`);
  const { regionText, stepPaths, afterMerge = [] } = await regionOf(tracker, ticket, host.plan);
  return { regionText, stepPaths, afterMerge, keywords: tracker.keywords ?? DEFAULT_KEYWORDS };
}

async function regionOf(tracker: TicketSource, ticket: Ticket, plan: string | null): Promise<TicketRegion> {
  const directory = mkdtempSync(join(tmpdir(), "pr-open-ticket-"));
  try {
    return await regionFilesOf({ tracker, ticket, plan, directory });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

async function regionFilesOf({ tracker, ticket, plan, directory }: RegionFilesInputs): Promise<TicketRegion> {
  const files = await tracker.download(ticket, directory);
  const text = currentTextOf(files, plan);
  const texts = text === null ? [] : [text];
  const derived = texts.map(pathsAsRegion).filter((region) => region !== null);
  return {
    regionText: [...derived, ticket.description, ...texts].join("\n\n"),
    regionFrom: derived.length > 0 ? "the plan's `## Paths`" : "the ticket's `## Region`",
    stepPaths: text === null ? {} : stepPathsOf(text),
    afterMerge: afterMergeRunsOf(ticket.description, texts),
  };
}

/** The text of the current plan among `files`, or null when this machine names no plan (`plan`) or none is there. */
function currentTextOf(files: readonly string[], plan: string | null): string | null {
  const current = plan === null ? null : currentPlanOf(files, plan);
  return current === null ? null : readPlanFile(current);
}

function contextOf({ key, branch, host, tracker, region, tree, exists, read }: ContextInputs): TicketContext {
  const runDirectory = ticketDirectory(host, key);
  const localReview = exists(join(runDirectory, LOCAL_REVIEW_FILE)) ? { localReview: { record: tree === null ? null : readLocalReviews(join(runDirectory, LOCAL_REVIEW_RECORD_FILE), read)[tree] ?? null } } : {};
  return {
    ...ticketPlaceOf({ key, branch, host, tree, region }),
    readyRun: exists(join(runDirectory, READY_FILE)),
    hasChangesets: tree !== null && exists(join(tree, ".changeset", "config.json")),
    keywords: tracker.keywords ?? DEFAULT_KEYWORDS,
    ...localReview,
    afterMerge: region.afterMerge,
  };
}

function ticketPlaceOf({ key, branch, host, tree, region }: TicketPlaceInputs) {
  return {
    key,
    branch,
    folder: ticketFolder(host, key), runDirectory: ticketDirectory(host, key),
    treeKey: tree === null ? null : treeKeyUnder(ticketFolder(host, key), tree),
    regionText: region.regionText,
    regionFrom: region.regionFrom,
    stepPaths: region.stepPaths,
    prReview: host.prReview,
  };
}

/**
 * The tracker the host file names: the enabled tracker plugin's source, built with the key its block names. It alone is built: a command that reads one ticket needs no publisher or reviewer, whose plugin a broken package must not refuse it for. The ticket is read through ticket mode's tracker, not the port of ADR 0046, which belongs to the gate and is synchronous.
 * @param host the host settings the run reads
 */
export const trackerOf = async (host: TicketSettings): Promise<TicketSource> => {
  const active = await activatePlugins(host.providers, defaultCatalog(), { deps: realPluginDependencies({ reviewing: gateHelpers(), env: process.env, stateDir: host.stateDir, pick: host.pick }), blocks: ["tracker"] });
  return active.tracker();
};



/**
 * The clone name a tree is, when it is a repository's worktree directly under the ticket's folder (`<folder>/<repo>`), or null. The tree is
 * `git rev-parse --show-toplevel`, so a checkout's subfolder is not a tree of its own and reads as null, as does a tree elsewhere.
 * @param folder the ticket's folder, which holds the trees
 * @param tree the tree's path, as git names it
 */
export function treeKeyUnder(folder: string, tree: string): string | null {
  const relativePath = relative(realpathOf(folder), realpathOf(tree));
  const isInsideRoot = relativePath !== "" && relativePath !== ".." && !relativePath.includes(sep) && !isAbsolute(relativePath);
  return isInsideRoot ? relativePath : null;
}

const realpathOf = (path: string): string => {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
};

/**
 * `git`'s answer, or null when git cannot give one: an unreadable answer is "cannot say", never a value.
 * @param git runs `git` with the given args and returns its output
 * @param commandArguments the arguments to `git`
 */
const gitOrNull = (git: GitSync, commandArguments: string[]): string | null => {
  try {
    return git(commandArguments).trim() || null;
  } catch {
    return null;
  }
};

/**
 * The first line of an error, as the refusals print it.
 * @param error the thrown value
 */
const firstLine = (error: unknown): string => (Error.isError(error) ? error.message : String(error)).split("\n", 1)[0];

/**
 * THE CHECKS OF A TICKET'S PULL REQUEST, in the order a row's are made: the owner, the draft policy, the base, the stacked base (HEY-567), the review of the local diff (A11-440), the Region, and the changeset. The first refusal
 * stops the create, and the notes say what each check found. `base` is the `origin/<base>` the diff is read against, and `diff` the local tree's
 * changed files, read the way the body's checks read them.
 * @param mode the `gh pr` subcommand the create runs
 * @param rest the args handed to `gh pr <mode>`
 * @param given the ticket run's body and context, and the git reads and the diff the checks use
 * @param given.body the ticket run's body, the checks read
 * @param given.ticket the ticket run's context: its key, tree and Region text
 * @param given.git runs `git` in the tree `pr:open` runs in
 * @param given.base the `origin/<base>` the diff is read against
 * @param given.diff the local tree's changed files, read the way the body's checks read them
 * @param given.rootFiles the files at the root of the tree, when the caller has listed them
 * @param given.isSettled the pull request is merged or closed, so no check that reads its diff is made (HEY-543)
 */
export function ticketChecks(mode: string, rest: string[], given: TicketChecksInputs): TicketChecks {
  const { body, ticket, git, base, diff, rootFiles } = given;
  const early = ownerRefusal(ticket, git) ?? ticketDraftRefusal(mode, rest, ticket) ?? ticketBaseRefusal(mode, rest, git);
  if (early !== null) return { refusal: early, notes: [] };
  if (given.isSettled) return { refusal: null, notes: [] };
  return firstRefusal([
    () => stackedBaseCheck({ mode, rest, base: ticket.stackBase, git }),
    () => localReviewStep({ mode, body, ticket, git, base }),
    () => regionCheck(body, ticket, { git, base, rootFiles }),
    () => changesetCheck(body, diff, { hasChangesets: ticket.hasChangesets }),
  ]);
}

/**
 * Run the checks in order, each only when the ones before it passed: the first refusal stops them, and the notes of every check run so far are kept.
 * @param steps the checks, each made when its turn comes
 */
function firstRefusal(steps: readonly StepCheck[]): TicketChecks {
  const notes: string[] = [];
  for (const step of steps) {
    const verdict = noteOf(notes, step());
    if (verdict.refusal !== null) return { refusal: verdict.refusal, notes };
  }
  return { refusal: null, notes };
}

/**
 * Add a check's note to `notes`, when it has one, and give the check's verdict back.
 * @param notes the notes said so far
 * @param verdict the check's verdict
 */
function noteOf(notes: string[], verdict: StepVerdict): StepVerdict {
  if (verdict.note !== null) notes.push(verdict.note);
  return verdict;
}

/**
 * THE OWNER: the run's own tree, on the run's own branch. A tree outside the ticket's folder, or one on another branch, is not the run's, and a
 * pull request sent from it would name the wrong owner. `null` is "go on". The owner is the run itself, so no `session:*` label is made.
 * @param ticket the ticket run's context: its key, folder and branch
 * @param git runs `git` in the tree `pr:open` runs in
 */
function ownerRefusal(ticket: TicketContext, git: GitSync): string | null {
  if (ticket.treeKey === null) {
    return `pr-open: REFUSED -- this working tree is not a repository's worktree under ${ticket.folder}, so it is not ${ticket.key}'s, and the pull request `
      + `would name no owner (A11-74). Run pr:open from the worktree ticket:worktree made for ${ticket.key}. Nothing was sent to GitHub.`;
  }
  const branch = gitOrNull(git, ["rev-parse", "--abbrev-ref", "HEAD"]);
  if (branch === ticket.branch) return null;
  const where = branch === null ? "a checkout git could not read" : (branch === "HEAD" ? "a detached HEAD" : `\`${branch}\``);
  return `pr-open: REFUSED -- ${ticket.key}'s branch is \`${ticket.branch}\`, but this working tree is on ${where}. Run pr:open from that branch's worktree. `
    + "Nothing was sent to GitHub (A11-74).";
}

/**
 * THE BASE (HEY-184): a ticket run's pull request is based on the repository's default branch, read in the tree `git` runs in. A `--base` among the `rest` of the args handed to `gh pr <mode>` (`mode` is `create` or `edit`) that names another branch makes GitHub treat the pull request as a stack, which it will not
 * auto-merge, so a create or an edit of one is refused and says to rebase onto the default branch. `null` is "go on".
 */
export function ticketBaseRefusal(mode: string, rest: string[], git: GitSync): string | null {
  const named = mode === "create" || mode === "edit" ? namedBaseOf(rest) : null;
  const why = named === null ? null : baseRefusal(named, defaultBranchOf(git));
  return why === null ? null : `pr-open: REFUSED -- ${why} Nothing was sent to GitHub (HEY-184).`;
}

/**
 * THE REVIEW OF THE LOCAL DIFF (A11-440), on a run the pool marked with `tickets.localReview` on: a create needs a review of this tree at its current commit (`localReviewCheck`). Only
 * `create` is asked: an `edit` opens nothing, and the board's own review reads each new head.
 * @param options the review's inputs
 * @param options.mode the `gh pr` subcommand the create runs
 * @param options.body the ticket run's body
 * @param options.ticket the ticket run's context
 * @param options.git runs `git` in the tree
 * @param options.base `base` is the `origin/<base>` the create's diff is read against
 */
function localReviewStep({ mode, body, ticket, git, base }: LocalReviewStepInputs): StepVerdict {
  if (mode !== "create" || ticket.localReview === undefined) return { refusal: null, note: null };
  return localReviewCheck({ record: ticket.localReview.record, head: gitOrNull(git, ["rev-parse", "HEAD"]), base, body, key: ticket.key });
}

/**
 * THE DRAFT POLICY, from the machine's `tickets.drafts`, which the pool marks beside the run's outcome file: `ready-run` is present when the machine
 * opens pull requests ready, and then `--draft` is refused; otherwise `--draft` is required, as the worker's hook requires it of `gh pr create`.
 * Neither adds the flag, and a create that holds (`--hold`, HEY-561) is a draft on either. `null` is "go on". Only `create` is asked: `edit` has no draft.
 * @param mode the `gh pr` subcommand the create runs
 * @param rest the args handed to `gh pr <mode>`
 * @param ticket the ticket run's context
 */
export function ticketDraftRefusal(mode: string, rest: string[], ticket: TicketContext): string | null {
  if (mode !== "create" || ticket.isHolding === true) return null;
  const isDraft = rest.includes("--draft");
  if (ticket.readyRun) {
    return isDraft ? "pr-open: REFUSED -- `--draft` on a run whose machine opens pull requests ready (`tickets.drafts: false`). Drop `--draft`; the "
      + "reviewer and the merge queue are the gate (A11-74). Nothing was sent to GitHub." : null;
  }
  return isDraft ? null : "pr-open: REFUSED -- open the pull request as a draft: this machine's runs open drafts (`tickets.drafts` is true), so pass "
    + "`--draft`. Nothing was sent to GitHub (A11-74).";
}

/**
 * THE REGION (#2417's rule, for a ticket): the Region the ticket's description and plan files declare, read through `declaredRegionFiles`, then each
 * changed path checked against it. A bare entry is this tree's, and a `<repo>:` entry is that repository's; an `Outside-Region:` line clears a path
 * for this tree only in the same way. A ticket with no Region section is not checked, and says so.
 * A plan step's pull request is checked against that step's paths (`stepRegionOf`, HEY-527).
 * The owner check refused a tree with no key before this runs, so the empty key is never read as a repository.
 * @param body the ticket run's body, whose `Outside-Region:` lines clear paths
 * @param ticket the ticket run whose description and plan files declare the Region
 * @param deps the git reads the check uses
 * @param deps.git runs `git` in the tree
 * @param deps.base the `origin/<base>` the diff is read against
 * @param deps.rootFiles the files at the root of the tree, when the caller has listed them
 */
function regionCheck(body: string, ticket: TicketContext, { git, base, rootFiles }: RegionCheckInputs): StepVerdict {
  const { regionText, step } = stepRegionOf(body, ticket.regionText, ticket.stepPaths);
  const declared = declaredRegionFiles(regionText, readTreeRoot(git, ["HEAD", base], rootFiles));
  if (declared === null) return { refusal: null, note: "REGION: not checked -- the ticket has no Region section" };
  const scope = regionScopeOf(ticket.treeKey ?? "", declared, body);
  const diff = readDiffNames(git, base);
  if (!diff.ok) return { refusal: `pr-open: REFUSED -- could not read the diff ${base}...HEAD (${diff.why}), so ${ticket.key}'s Region cannot be checked. `
      + "Nothing was sent to GitHub (A11-74).", note: null };
  const from = step === null ? ticket.regionFrom : stepRegionName(step);
  return regionVerdict({ ticket, from, base, declared, scope, changed: diff.files });
}

function readDiffNames(git: GitSync, base: string): DiffNames {
  try {
    return { ok: true, files: git(["diff", "--name-only", "--no-renames", "-z", `${base}...HEAD`]).split("\0").filter(Boolean) };
  } catch (error) {
    return { ok: false, why: firstLine(error) };
  }
}

function regionVerdict({ ticket, from, base, declared, scope, changed }: RegionVerdictInputs): StepVerdict {
  const standing = changed.map((file) => standingAgainstRegion(file, { region: scope.region, declared: scope.escaped, treeKey: scope.tree }));
  const outside = changed.filter((_file, index) => standing[index] === "outside");
  if (outside.length > 0) {
    return { refusal: `${regionRefusalText({ rows: ticket.key, outside, region: declared, base, malformed: scope.malformed })}\nThe Region is read from ${from}.`, note: null };
  }
  return { refusal: null, note: `${regionPassLine({ rows: ticket.key, changed, standing, base })} The Region is read from ${from}.` };
}

/** A `no-release:` line, which names why a pull request carries no changeset. The brief's own `<reason>` placeholder is not a reason. */
const NO_RELEASE_LINE = /^\s*no-release:[ \t]*(\S.*)$/m;

/**
 * THE CHANGESET (the worker rules require one): where the tree releases with changesets, the diff adds one (`.changeset/<name>.md`, not the README),
 * or the body says why none is due. A tree with no `.changeset/config.json` is not checked, and says so.
 * @param body the ticket run's body
 * @param diff the changed files of the local tree, as read
 * @param options the repository's changeset facts
 * @param options.hasChangesets whether the tree has a `.changeset/config.json`
 */
function changesetCheck(body: string, diff: DiffReading, { hasChangesets }: ChangesetOptions): StepVerdict {
  if (!hasChangesets) return { refusal: null, note: "CHANGESET: not checked -- this repository has no .changeset/config.json" };
  if (!diff.ok) {
    return { refusal: `pr-open: REFUSED -- could not read the diff to check for a changeset (${diff.why}). Nothing was sent to GitHub (A11-74).`, note: null };
  }
  const added = (diff.added ?? []).filter((file) => /^\.changeset\/[^/]+\.md$/.test(file) && file !== ".changeset/README.md");
  if (added.length > 0) return { refusal: null, note: `CHANGESET: ${added.join(", ")} added` };
  const release = NO_RELEASE_LINE.exec(body)?.[1].trim();
  if (release !== undefined && !/^<.*>$/.test(release)) return { refusal: null, note: `CHANGESET: no-release -- ${release}` };
  return { refusal: "pr-open: REFUSED -- this repository releases its packages with changesets, and this diff adds none. Add one under `.changeset/`, or "
    + "say why none is due with a `no-release: <reason>` line in the body. Nothing was sent to GitHub (A11-74).", note: null };
}

/** A `Pre-PR review:` line, at the start of a line or after a list marker, as a worker writes it: the skill's name and what it changed. */
const PRE_REVIEW_LINE = /^\s*(?:[-*]\s+)?(?:\*\*|__)?Pre-PR review:(?:\*\*|__)?\s*(\S.*)$/gm;

/**
 * The body reports `checkBody` runs for a ticket: CI's own list, with its `closes` report replaced by the ticket's. Every other report, the acceptance
 * one first, is CI's unchanged; `class` prints NOT CHECKED, since a ticket has no labels a row would. When the machine names a pre-PR review skill, the body
 * must record that it ran, last; with none, the list is exactly the one without it. `acceptance: false` leaves the acceptance report out: a host that
 * declares no project has no CI that reads an acceptance file, so a body is not refused for lacking one.
 * @param key the ticket's key
 * @param given the pre-PR review skill the machine names and the tracker's two words, and the report options
 * @param given.prReview the pre-PR review skill the machine names, or null
 * @param given.keywords the tracker's two words
 * @param given.acceptance whether the acceptance report is listed, true by default
 */
export function ticketBodyReports(key: string, given: BodyReportsOptions): BodyReport[] {
  const { prReview, keywords, acceptance = true } = given;
  const reports: BodyReport[] = CI_BODY_REPORTS.filter((report) => acceptance || report.name !== "acceptance").map((report) => (report.name === "closes" ? { name: report.name, report: ({ body }) => ticketClosesReport(body, key, keywords) } : report));
  return prReview === null ? reports : [...reports, { name: "pr-review", report: ({ body }) => preReviewReport(body, prReview) }];
}

/**
 * THE PRE-PR REVIEW, recorded: the body says the machine's pre-PR review skill ran on the whole diff, in a `Pre-PR review:` line that names it (A11-86).
 * A line that names another skill, or none, is no record of this one, so the create is refused and nothing is sent. A word, not a substring: `a11ign:clean-code-review-v2` is another skill, as the hook's exact match reads it. Backticks and bold marks around it are markdown.
 * @param body the ticket run's body
 * @param skill the skill the machine names
 */
export function preReviewReport(body: string, skill: string): PreReviewReport {
  const isNamed = body.matchAll(PRE_REVIEW_LINE).some(([, rest]) => rest.replaceAll(/[`*]/g, "").split(/[\s;,()]+/).some((word) => word.replace(/\.$/, "") === skill));
  if (isNamed) return { ok: true, lines: [`PR-REVIEW: ${skill} -- the body records that it ran`] };
  return refuse(`PR-REVIEW: MISSING -- the body needs a \`Pre-PR review: ${skill} ran on the whole diff; it changed: <what, or nothing>\` line, since this machine `
    + `requires that review before a pull request (A11-86). Nothing was sent to GitHub.`);
}
