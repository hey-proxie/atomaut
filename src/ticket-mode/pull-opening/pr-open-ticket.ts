// @ts-check
/**
 * A ticket-mode check never arms a pull request: arming is a merge, and a ticket worker never merges. Nothing here imports `pr-open.ts`, which imports this file.
 * `ticketClosesReport` is re-exported from here for the callers that took it from this file; it lives in the leaf `ticket-references.ts`, which CI's own `closes` report reads too.
 */
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";
import { CI_BODY_REPORTS } from "../../acceptance-commands/acceptance-report-and-closure.ts";
import type { BodyReport, DiffReading } from "../../acceptance-commands/acceptance-report-and-closure.ts";
import { regionPassLine, regionRefusalText, regionScopeOf, standingAgainstRegion } from "../../pulls/pr-open-region.ts";
import { readTreeRoot } from "../../region-paths/tree-root.ts";
import { declaredRegionFiles } from "../../specs/region-paths.ts";
import { activatePlugins, realPluginDeps } from "../../plugins/active.ts";
import { defaultCatalog } from "../../plugins/registry.ts";
import { pathsAsRegion } from "../plan-claims/overlap.ts";
import { refuse, ticketClosesReport } from "../ticket-source/ticket-references.ts";
import type { TicketSettings } from "../settings/settings.ts";
import { DEFAULT_KEYWORDS } from "../ticket-source/source.ts";
import type { Keywords, Ticket, TicketSource } from "../ticket-source/source.ts";
import { ticketDir, ticketFolder } from "../ticket-source/ticket-paths.ts";
import { READY_FILE } from "../worker-files/worker-files.ts";
import { LOCAL_REVIEW_FILE, LOCAL_REVIEW_RECORD_FILE, localReviewCheck, readLocalReviews } from "./local-review-record.ts";
import type { LocalReviewRecord } from "./local-review-record.ts";
import { hostSettingsOf, TICKET_ENV } from "../worktree-command.ts";
import { baseRefusal, defaultBranchOf, namedBaseOf } from "./pr-base-rule.ts";
import { gateHelpers } from "../../plugins/reviewing-gate.ts";
import { afterMergeRunsOf } from "../after-merge/body-part.ts";
import type { AfterMergeRun } from "../after-merge/body-part.types.ts";
import type { TicketFacts } from "../paperwork/misses.types.ts";

/**
 * A ticket-mode run's facts, read once before anything is checked: the ticket, the tree `pr:open` runs in, and the machine's drafts setting. Plain
 * data, so `main` stays synchronous and a test hands it in.
 */
export type TicketContext = Readonly<{
  /** The ticket's key, which is also the run's owner (`ATOMAUT_TICKET`). */
  key: string;
  /** The branch the ticket's worktrees are made on (`ATOMAUT_TICKET_BRANCH`). */
  branch: string;
  /** Where the ticket's worktrees are made: `<worktreeRoot>/<key>`. */
  folder: string;
  /** The clone name of the repository this tree is, as its folder under `folder` names it, or null when the tree is not one of them. */
  treeKey: string | null;
  /**
   * Where its Region is read: each plan's `## Paths` as a Region first (`pathsAsRegion`), then the ticket's description, then the text of each plan file
   * attached to it. The first Region in it is the one read, so a plan's paths win over a Region the description names (A11-125).
   */
  regionText: string;
  /** Which section the Region in `regionText` came from, as the pass line says: a plan's `## Paths`, or a `## Region`. */
  regionFrom: string;
  /** Whether the machine opens pull requests ready (`tickets.drafts: false`), which the pool marks beside the run's outcome file. */
  readyRun: boolean;
  /** The pre-PR review skill the machine names (`tickets.prReview`), which the body must say ran, or null for none. */
  prReview: string | null;
  /** Whether the tree is a repository that releases with changesets: it has `.changeset/config.json`. */
  hasChangesets: boolean;
  /** The two words the tracker reads a pull request's body by, which name the ticket and say whether it completes it (A11-92). */
  keywords: Keywords;
  /**
   * The review of the local diff a create needs (A11-440), present when the pool marked the run with `tickets.localReview` on: the last review recorded for this tree, or null for none.
   * Absent is off, and nothing is checked.
   */
  localReview?: Readonly<{ record: LocalReviewRecord | null }>;
  /** The ticket's After-merge lines and who runs each, which the body must name (HEY-343). Absent is none. */
  afterMerge?: readonly AfterMergeRun[];
}>;

/** The environment a ticket-mode run is started with, as the pool sets it. */
export type TicketEnv = Readonly<Record<string, string | undefined>>;

/** What `readTicketContext` reads, each a seam a test replaces. The defaults read the host file named by the run, and the Linear key it names. */
export type TicketReadDeps = Readonly<{
  settings?: () => TicketSettings;
  source?: (settings: TicketSettings) => TicketSource | Promise<TicketSource>;
  /** `git` in the tree `pr:open` runs in. */
  git: (args: string[]) => string;
  exists?: (path: string) => boolean;
  /** Reads the local review's record beside the outcome file. */
  read?: (path: string) => string;
}>;

/**
 * THE TICKET, READ: the run's key and branch from the environment, the ticket and its files from the tracker, and the tree from `git`. Throws when
 * the ticket cannot be read or the run's branch is unset, and the caller refuses the create with the reason, as it does for an unreadable row.
 * The tracker's key is read only to make the two reads; nothing is written to the tracker and the key is never printed. Absence is not proof that the diff is inside its Region, so an unreadable ticket refuses the create.
 * @param env the environment the run was started with
 * @param deps the seams the reads go through, each replaced by a test
 * @param deps.settings the host settings
 * @param deps.source the tracker, built from the settings
 * @param deps.git runs `git` in the tree `pr:open` runs in
 * @param deps.exists whether a file exists
 * @param deps.read reads the local review's record
 */
export async function readTicketContext(env: TicketEnv, { settings = () => hostSettingsOf(env), source = trackerOf, git, exists = existsSync, read }: TicketReadDeps): Promise<TicketContext> {
  const key = env[TICKET_ENV.key] ?? "";
  const branch = env[TICKET_ENV.branch] ?? "";
  if (branch === "") throw new Error(`${TICKET_ENV.branch} is unset, so the branch the ticket's worktrees are made on is not known`);
  const host = settings();
  const tracker = await source(host);
  const ticket = await tracker.read(key);
  if (ticket === null) throw new Error(`the tracker has no ticket ${key}`);
  const region = await regionOf(tracker, ticket, host.plan);
  const tree = gitOrNull(git, ["rev-parse", "--show-toplevel"]);
  return contextOf({ key, branch, host, tracker, region, tree, exists, read });
}

/** What the ticket and its plan say of a run's Region, and the After-merge lines they name. */
type TicketRegion = Pick<TicketContext, "regionText" | "regionFrom" | "afterMerge">;

/**
 * What a run's pull request is read against, as `pr:open` reads it: the Region (the plans' `## Paths`, then the ticket's description, then each plan), the After-merge lines and the tracker's words. Throws when the ticket cannot be read.
 * @param key the ticket's key
 * @param host the host settings
 * @param source the tracker, built from the settings
 */
export async function ticketPaperworkOf(key: string, host: TicketSettings, source: (settings: TicketSettings) => TicketSource | Promise<TicketSource> = trackerOf): Promise<TicketFacts> {
  const tracker = await source(host);
  const ticket = await tracker.read(key);
  if (ticket === null) throw new Error(`the tracker has no ticket ${key}`);
  const { regionText, afterMerge } = await regionOf(tracker, ticket, host.plan);
  return { regionText, afterMerge: afterMerge ?? [], keywords: tracker.keywords ?? DEFAULT_KEYWORDS };
}

async function regionOf(tracker: TicketSource, ticket: Ticket, plan: string | null): Promise<TicketRegion> {
  const dir = mkdtempSync(join(tmpdir(), "pr-open-ticket-"));
  try {
    return await regionFilesOf({ tracker, ticket, plan, dir });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function regionFilesOf({ tracker, ticket, plan, dir }: { tracker: TicketSource; ticket: Ticket; plan: string | null; dir: string }): Promise<TicketRegion> {
  const files = await tracker.download(ticket, dir);
  const plans = files.filter((file) => plan !== null && new RegExp(plan).test(titleOf(file)));
  const texts = plans.map((file) => readFileSync(file, "utf8"));
  const derived = texts.map(pathsAsRegion).filter((region) => region !== null);
  return {
    regionText: [...derived, ticket.description, ...texts].join("\n\n"),
    regionFrom: derived.length > 0 ? "the plan's `## Paths`" : "the ticket's `## Region`",
    afterMerge: afterMergeRunsOf(ticket.description, texts),
  };
}

function contextOf({ key, branch, host, tracker, region, tree, exists, read }: { key: string; branch: string; host: TicketSettings; tracker: TicketSource; region: TicketRegion; tree: string | null; exists: (path: string) => boolean; read?: (path: string) => string }): TicketContext {
  const runDir = ticketDir(host, key);
  const localReview = exists(join(runDir, LOCAL_REVIEW_FILE)) ? { localReview: { record: tree === null ? null : readLocalReviews(join(runDir, LOCAL_REVIEW_RECORD_FILE), read)[tree] ?? null } } : {};
  return {
    ...ticketPlaceOf({ key, branch, host, tree, region }),
    readyRun: exists(join(runDir, READY_FILE)),
    hasChangesets: tree !== null && exists(join(tree, ".changeset", "config.json")),
    keywords: tracker.keywords ?? DEFAULT_KEYWORDS,
    ...localReview,
    afterMerge: region.afterMerge,
  };
}

function ticketPlaceOf({ key, branch, host, tree, region }: { key: string; branch: string; host: TicketSettings; tree: string | null; region: TicketRegion }) {
  return {
    key,
    branch,
    folder: ticketFolder(host, key),
    treeKey: tree === null ? null : treeKeyUnder(ticketFolder(host, key), tree),
    regionText: region.regionText,
    regionFrom: region.regionFrom,
    prReview: host.prReview,
  };
}

/**
 * The tracker the host file names: the enabled tracker plugin's source, built with the key its block names. It alone is built: a command that reads one ticket needs no publisher or reviewer, whose plugin a broken package must not refuse it for. The ticket is read through ticket mode's tracker, not the port of ADR 0046, which belongs to the gate and is synchronous.
 * @param host the host settings the run reads
 */
const trackerOf = async (host: TicketSettings): Promise<TicketSource> =>
  (await activatePlugins(host.providers, defaultCatalog(), { deps: realPluginDeps({ reviewing: gateHelpers(), env: process.env, stateDir: host.stateDir, pick: host.pick }), blocks: ["tracker"] })).tracker();

/**
 * A downloaded file's name without the `attachment-<n>-` the download puts before the title the file was uploaded under.
 * @param file the downloaded file's path
 */
const titleOf = (file: string): string => basename(file).replace(/^attachment-\d+-/, "");

/**
 * The clone name a tree is, when it is a repository's worktree directly under the ticket's folder (`<folder>/<repo>`), or null. The tree is
 * `git rev-parse --show-toplevel`, so a checkout's subfolder is not a tree of its own and reads as null, as does a tree elsewhere.
 * @param folder the ticket's folder, which holds the trees
 * @param tree the tree's path, as git names it
 */
export function treeKeyUnder(folder: string, tree: string): string | null {
  const rel = relative(realpathOf(folder), realpathOf(tree));
  const isInsideRoot = rel !== "" && rel !== ".." && !rel.includes(sep) && !isAbsolute(rel);
  return isInsideRoot ? rel : null;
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
 * @param args the arguments to `git`
 */
const gitOrNull = (git: (args: string[]) => string, args: string[]): string | null => {
  try {
    return git(args).trim() || null;
  } catch {
    return null;
  }
};

/**
 * The first line of an error, as the refusals print it.
 * @param error the thrown value
 */
const firstLine = (error: unknown): string => (error instanceof Error ? error.message : String(error)).split("\n")[0];

/** One check's verdict: the refusal that stops the create, or the line a passing check prints. */
type StepVerdict = { refusal: string | null; note: string | null };

/** What the ticket's checks say about one create: the refusal that stops it (the first one), and the lines the passing checks print. */
export type TicketChecks = { refusal: string | null; notes: string[] };

/**
 * THE CHECKS OF A TICKET'S PULL REQUEST, in the order a row's are made: the owner, the draft policy, the review of the local diff (A11-440), the Region, and the changeset. The first refusal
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
 */
export function ticketChecks(mode: string, rest: string[], given: { body: string; ticket: TicketContext; git: (args: string[]) => string; base: string; diff: DiffReading; rootFiles?: Set<string>; }): TicketChecks {
  const { body, ticket, git, base, diff, rootFiles } = given;
  const early = ownerRefusal(ticket, git) ?? ticketDraftRefusal(mode, rest, ticket) ?? ticketBaseRefusal(mode, rest, git);
  if (early !== null) return { refusal: early, notes: [] };
  return firstRefusal([
    () => localReviewStep({ mode, body, ticket, git, base }),
    () => regionCheck(body, ticket, { git, base, rootFiles }),
    () => changesetCheck(body, diff, { hasChangesets: ticket.hasChangesets }),
  ]);
}

/**
 * Run the checks in order, each only when the ones before it passed: the first refusal stops them, and the notes of every check run so far are kept.
 * @param steps the checks, each made when its turn comes
 */
function firstRefusal(steps: readonly (() => StepVerdict)[]): TicketChecks {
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
function ownerRefusal(ticket: TicketContext, git: (args: string[]) => string): string | null {
  if (ticket.treeKey === null) {
    return `pr-open: REFUSED -- this working tree is not a repository's worktree under ${ticket.folder}, so it is not ${ticket.key}'s, and the pull request `
      + `would name no owner (A11-74). Run pr:open from the worktree ticket:worktree made for ${ticket.key}. Nothing was sent to GitHub.`;
  }
  const branch = gitOrNull(git, ["rev-parse", "--abbrev-ref", "HEAD"]);
  if (branch === ticket.branch) return null;
  const where = branch === null ? "a checkout git could not read" : branch === "HEAD" ? "a detached HEAD" : `\`${branch}\``;
  return `pr-open: REFUSED -- ${ticket.key}'s branch is \`${ticket.branch}\`, but this working tree is on ${where}. Run pr:open from that branch's worktree. `
    + "Nothing was sent to GitHub (A11-74).";
}

/**
 * THE BASE (HEY-184): a ticket run's pull request is based on the repository's default branch, read in the tree `git` runs in. A `--base` among the `rest` of the args handed to `gh pr <mode>` (`mode` is `create` or `edit`) that names another branch makes GitHub treat the pull request as a stack, which it will not
 * auto-merge, so a create or an edit of one is refused and says to rebase onto the default branch. `null` is "go on".
 */
export function ticketBaseRefusal(mode: string, rest: string[], git: (args: string[]) => string): string | null {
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
function localReviewStep({ mode, body, ticket, git, base }: { mode: string; body: string; ticket: TicketContext; git: (args: string[]) => string; base: string }): StepVerdict {
  if (mode !== "create" || ticket.localReview === undefined) return { refusal: null, note: null };
  return localReviewCheck({ record: ticket.localReview.record, head: gitOrNull(git, ["rev-parse", "HEAD"]), base, body, key: ticket.key });
}

/**
 * THE DRAFT POLICY, from the machine's `tickets.drafts`, which the pool marks beside the run's outcome file: `ready-run` is present when the machine
 * opens pull requests ready, and then `--draft` is refused; otherwise `--draft` is required, as the worker's hook requires it of `gh pr create`.
 * Neither adds the flag. `null` is "go on". Only `create` is asked: `edit` has no draft.
 * @param mode the `gh pr` subcommand the create runs
 * @param rest the args handed to `gh pr <mode>`
 * @param ticket the ticket run's context
 */
export function ticketDraftRefusal(mode: string, rest: string[], ticket: TicketContext): string | null {
  if (mode !== "create") return null;
  const draft = rest.includes("--draft");
  if (ticket.readyRun) {
    return draft ? "pr-open: REFUSED -- `--draft` on a run whose machine opens pull requests ready (`tickets.drafts: false`). Drop `--draft`; the "
      + "reviewer and the merge queue are the gate (A11-74). Nothing was sent to GitHub." : null;
  }
  return draft ? null : "pr-open: REFUSED -- open the pull request as a draft: this machine's runs open drafts (`tickets.drafts` is true), so pass "
    + "`--draft`. Nothing was sent to GitHub (A11-74).";
}

/**
 * THE REGION (#2417's rule, for a ticket): the Region the ticket's description and plan files declare, read through `declaredRegionFiles`, then each
 * changed path checked against it. A bare entry is this tree's, and a `<repo>:` entry is that repository's; an `Outside-Region:` line clears a path
 * for this tree only in the same way. A ticket with no Region section is not checked, and says so.
 * The owner check refused a tree with no key before this runs, so the empty key is never read as a repository.
 * @param body the ticket run's body, whose `Outside-Region:` lines clear paths
 * @param ticket the ticket run whose description and plan files declare the Region
 * @param deps the git reads the check uses
 * @param deps.git runs `git` in the tree
 * @param deps.base the `origin/<base>` the diff is read against
 * @param deps.rootFiles the files at the root of the tree, when the caller has listed them
 */
function regionCheck(body: string, ticket: TicketContext, { git, base, rootFiles }: { git: (args: string[]) => string; base: string; rootFiles?: Set<string>; }): StepVerdict {
  const declared = declaredRegionFiles(ticket.regionText, readTreeRoot(git, ["HEAD", base], rootFiles));
  if (declared === null) return { refusal: null, note: "REGION: not checked -- the ticket has no Region section" };
  const scope = regionScopeOf(ticket.treeKey ?? "", declared, body);
  const diff = readDiffNames(git, base);
  if (!diff.ok) return { refusal: `pr-open: REFUSED -- could not read the diff ${base}...HEAD (${diff.why}), so ${ticket.key}'s Region cannot be checked. `
      + "Nothing was sent to GitHub (A11-74).", note: null };
  return regionVerdict({ ticket, base, declared, scope, changed: diff.files });
}


function readDiffNames(git: (args: string[]) => string, base: string): { ok: true; files: string[] } | { ok: false; why: string } {
  try {
    return { ok: true, files: git(["diff", "--name-only", "--no-renames", "-z", `${base}...HEAD`]).split("\0").filter(Boolean) };
  } catch (error) {
    return { ok: false, why: firstLine(error) };
  }
}

function regionVerdict({ ticket, base, declared, scope, changed }: { ticket: TicketContext; base: string; declared: string[]; scope: ReturnType<typeof regionScopeOf>; changed: string[] }): StepVerdict {
  const standing = changed.map((file) => standingAgainstRegion(file, { region: scope.region, declared: scope.escaped, treeKey: scope.tree }));
  const outside = changed.filter((_file, index) => standing[index] === "outside");
  if (outside.length > 0) {
    return { refusal: regionRefusalText({ rows: ticket.key, outside, region: declared, base, malformed: scope.malformed }), note: null };
  }
  return { refusal: null, note: `${regionPassLine({ rows: ticket.key, changed, standing, base })} The Region is read from ${ticket.regionFrom}.` };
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
function changesetCheck(body: string, diff: DiffReading, { hasChangesets }: { hasChangesets: boolean; }): StepVerdict {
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

export { ticketClosesReport };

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
export function ticketBodyReports(key: string, given: { prReview: string | null; keywords: Keywords; acceptance?: boolean }): BodyReport[] {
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
export function preReviewReport(body: string, skill: string): { ok: boolean; lines: string[]; } {
  const named = [...body.matchAll(PRE_REVIEW_LINE)].some(([, rest]) => rest.replace(/[`*]/g, "").split(/[\s;,()]+/).some((word) => word.replace(/\.$/, "") === skill));
  if (named) return { ok: true, lines: [`PR-REVIEW: ${skill} -- the body records that it ran`] };
  return refuse(`PR-REVIEW: MISSING -- the body needs a \`Pre-PR review: ${skill} ran on the whole diff; it changed: <what, or nothing>\` line, since this machine `
    + `requires that review before a pull request (A11-86). Nothing was sent to GitHub.`);
}
