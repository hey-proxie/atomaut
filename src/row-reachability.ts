// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: compute whether a row is actually startable from the tree, never from a label alone
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { refuseUnknownFlags } from "./lib/cli-flags.ts";
import { REPO } from "./project/project-identity.ts";
import { sandboxGitEnv } from "./lib/git-env.ts";
import { rows } from "./plugins/rows.ts";
import type { BranchedPullState, PullState } from "./plugins/contracts/code-host-rows-facts.types.ts";
import { regionPathsFromBody, declaredRegionFiles, declaresNoCommit } from "./specs/region-paths.ts";
import { BLOCKED_LABEL } from "./project/project-vocabulary.ts";
import { EXIT, contendedVerdict, examinedNothing, finishedRowVerdict, lookupFailedVerdict, obstructionLines, startableLines } from "./row-reachability/verdict-lines.ts";

const git: (args: string[]) => string = (args): string => execFileSync("git", args,
  { encoding: "utf8", env: sandboxGitEnv(), stdio: ["ignore", "pipe", "pipe"] });


/**
 * IDENTIFIERS THE ROW IS ABOUT — the subject, as opposed to the region.
 *
 * A row names its subject in backticks: `dirOnOriginMain`, `RULE_CRITERIA`, `stalenessReason`. Only
 * multi-word-cased tokens are taken (camelCase or SCREAMING_SNAKE), because a lowercase backticked word
 * is far more often prose (`ready`, `main`, `git show`) than a symbol, and a check that treats every
 * quoted word as a subject reports every row blocked and is then ignored.
 */
const SYMBOL_IN_PROSE = /`([a-z][A-Za-z0-9]*[A-Z][A-Za-z0-9]*|[A-Z][A-Z0-9]+_[A-Z0-9_]+)`/g;

const unique: (values: string[]) => string[] = (values): string[] => [...new Set(values)];

/**
 * ONE LISTING, NOT ONE CALL PER REF — with a per-ref fallback so a truncated page cannot lie.
 *
 * The region half can name a dozen branches for one file (`ci.yml` currently has six), and a `gh` call
 * each would make the tool slow enough that people stop running it before dispatching, which is the
 * failure `row-claim` exists to prevent. So the map is built once.
 *
 * BUT A BOUNDED LISTING IS THE DEFECT THIS SESSION HAS CORRECTED MOST: a page that stops short would
 * report a real PR as `no PR`, which is the *worse* direction here — it turns "wait for it" into
 * "nobody is coming". So a ref MISSING from the map is not answered from the map; it falls through to
 * the authoritative per-ref query. Truncation then costs an extra call and never a wrong answer.
 */
let prMap: Map<string, string[]> | undefined;

/**
 * Whether path exists on origin/main. cat-file returns 128 for both a missing path and a missing revision, so the revision is proved readable first, and only then does a failure mean the path is absent. Without that, a checkout whose origin/main is missing reports every declared path as absent, which reads as "none of this row's Region has landed".
 *
 * @param path the repository path to look for
 * @param deps the git runner, injected by a test
 * @param deps.run the git runner, injected by a test
 */
export const onMain = (path: string, deps?: { run?: (args: string[]) => string; }): boolean => {
  assertOriginMainReadable(deps);
  return blobExistsOnMain(path, deps);
};

function blobExistsOnMain(path: string, deps?: { run?: (args: string[]) => string; }): boolean {
  try {
    (deps?.run ?? git)(["cat-file", "-e", `origin/main:${path}`]);
    return true;
  } catch {
    return false;
  }
}

/** Proved once per process: the ref either resolves here or nothing below can ask. */
let originMainProved: boolean | null = null;

/**
 * Throws so main()'s CANNOT_ASK path reports it, rather than every path reading as absent. The memo is only for the real git: an injected runner must neither read nor fill it, or the first real call would prove the ref for every later injected one, and a test of this could not fail.
 *
 * @param deps the git runner, injected by a test; without it the real git runs
 * @param deps.run the git runner a test injects
 */
function assertOriginMainReadable({ run }: { run?: (args: string[]) => string; } = ({} as { run?: (args: string[]) => string })) {
  if (run) { run(["rev-parse", "--verify", "--quiet", "origin/main^{commit}"]); return; }
  if (originMainProved) return;
  git(["rev-parse", "--verify", "--quiet", "origin/main^{commit}"]);
  originMainProved = true;
}

/**
 * Exported so a test can drive the failure: onMain is the production caller and holds the call site, while this holds the function.
 *
 * @param deps the git runner, injected by a test
 * @param deps.run the git runner a test injects, which throws to drive the failure
 */
export function proveOriginMainReadable(deps?: { run?: (args: string[]) => string; }): void {
  assertOriginMainReadable(deps);
}

/**
 * Refuses unknown flags here: the cli-flags census test cannot see top-level scripts/, so this file guards its own flags.
 */
function main() {
  refuseUnknownFlags(["--row"], { entry: import.meta.url, command: "node packages/agent-org/src/row-reachability.ts" });
  const row = rowFromArgv(process.argv.slice(2));
  if (!row) exitWithUsage();
  printVerdict(verdictOf(row));
}

function rowFromArgv(argv: string[]): number {
  return Number(argv.map((a) => a.replace(/^--row=/, "")).find((a) => /^\d+$/.test(a)));
}

function exitWithUsage(): void {
  console.error("Usage: node packages/agent-org/src/row-reachability.ts <issue-number>\n"
    + "Answers whether a row can be STARTED today, computed from the tree rather than from its labels.");
  process.exit(EXIT.CANNOT_ASK);
}

function printVerdict(verdict: { code: number; lines: string[]; }): void {
  const write = verdict.code === EXIT.STARTABLE ? console.log : console.error;
  for (const line of verdict.lines) write(line);
  process.exit(verdict.code);
}

function verdictOf(row: number): { code: number; lines: string[]; } {
  try {
    return startability(facts(row));
  } catch (error) {
    return unreadableVerdict(row, error);
  }
}

function unreadableVerdict(row: number, error: unknown): { code: number; lines: string[]; } {
  const verdict = startability({ row, subjectsMissing: null, heldRegions: null,
    examined: { paths: 0, symbols: 0 } });
  verdict.lines.push(`  ${String(error).slice(0, 200)}`);
  return verdict;
}

/**
 * Reads the row's body and its record. A row can be blocked by another row, which neither its region nor its symbols show, so the blocked label is read: it is the same record row-claim trusts for in-progress. The issue's state comes from the same query, and a finished row must not read as startable.
 *
 * @param row the issue number
 */
function facts(row: number) {
  const issue = rows().rowFactsIn({ repo: REPO, number: row });
  const body = issue.body ?? "";
  const blockedLabel = (issue.labels ?? []).some((label: any) => label?.name === BLOCKED_LABEL);
  const state = typeof issue.state === "string" ? issue.state : null;
  const closedAt = typeof issue.closedAt === "string" ? issue.closedAt : null;
  return { row, blockedLabel, state, closedAt, ...subjectAndRegionFacts(body) };
}

type SubjectReaders = {
  run?: (args: string[]) => string; refs?: () => string[]; state?: (ref: string) => string;
  regionFiles?: (body: string) => string[] | null;
};

/**
 * The git-side half of the facts, given the row's body so a test can pass a real body without a live fetch. The check asks whether the row's subject exists on main, not whether anyone else is editing its files: a subject missing from main scores clear to a naive check. A symbol absent from main but present on another ref means the subject has not landed. Prose paths (.md) are not searched for symbols, since a README has none, but they stay counted: dropping them silently told a docs row it named no source path. The declared region answers the contention question, since it is what the row intends to change, while the subject is searched tree-wide on purpose. The extraction lives in region-paths.ts, a leaf module, so row-claim/file-overlap-rule.ts reads the same one without importing this file, whose cli-flags import fails before pnpm install. The ref count travels with the verdict, since an empty ref list proves nothing. The PR state comes from the injected stateOf, so a test that passes it never spawns gh.
 *
 * @param body the row's body
 * @param deps injected so a test can drive the whole walk over a synthetic repository, not only the extraction
 * @param deps.run the git runner
 * @param deps.refs the unmerged remote refs
 * @param deps.state the PR state of a ref
 * @param deps.regionFiles the declared region files of the body
 */
export function subjectAndRegionFacts(body: string, deps: SubjectReaders = {}) {
  const { run = git, refs: refsOf = unmergedRefs, state: stateOf = prState, regionFiles = declaredRegionFiles } = deps;
  const named = regionPathsFromBody(body);
  const symbols = unique([...body.matchAll(SYMBOL_IN_PROSE)].map((m) => m[1]));
  const declared = regionFiles(body);
  const refs = refsOf();
  const present = (declared ?? []).filter((path) => onMain(path, { run }));
  const subjectsMissing = subjectsNotOnMain({ symbols, refs, run, stateOf });
  const heldRegions = heldRegionsFor({ present, refs, run, stateOf });
  return { subjectsMissing, heldRegions, examined: examinedOf({ body, named, symbols, declared, refs }) };
}

function examinedOf({ body, named, symbols, declared, refs }: {
  body: string; named: string[]; symbols: string[]; declared: string[] | null; refs: string[];
}) {
  const paths = named.filter((path) => !path.endsWith(".md"));
  const prose = named.filter((path) => path.endsWith(".md"));
  return { paths: paths.length, symbols: symbols.length, prose: prose.length, refs: refs.length,
    region: declared === null ? null : declared.length, declaredNoCommit: declaresNoCommit(body) };
}

function subjectsNotOnMain({ symbols, refs, run, stateOf }: {
  symbols: string[]; refs: string[]; run: (args: string[]) => string; stateOf: (ref: string) => string;
}) {
  const subjectsMissing = [];
  for (const name of symbols) {
    const missing = subjectNotOnMain(name, refs, { run, stateOf });
    if (missing) subjectsMissing.push(missing);
  }
  return subjectsMissing;
}

function subjectNotOnMain(name: string, refs: string[], { run, stateOf }: {
  run: (args: string[]) => string; stateOf: (ref: string) => string;
}) {
  if (symbolOnMain(name, { run })) return null;
  const carriers = unique(refsCarryingSymbol(name, refs, { run }));
  if (carriers.length === 0) return null;
  return { name, refs: carriers.map((ref) => `${ref} (${stateOf(ref)})`) };
}

/**
 * Which refs carry this symbol ANYWHERE in their tree — never bounded to the row's Region paths (#719).
 *
 * The old check asked `refsCarrying(path, symbol, refs)` for each of the Region's own files: a branch
 * "carried" a symbol only because it touched a Region file whose TEXT happened to contain the string,
 * which is a red herring the row's own issue names outright — nothing about that branch is where the
 * symbol lives, and a worker sent to "take the row with its branch" would take the wrong one. Searching
 * the ref's whole tree is the same fix as `symbolOnMain`, aimed at "wait for it" instead of "is it here".
 *
 * An exit of 1 is git grep's own no match; any other failure is rethrown, because a ref this checkout cannot read is not a ref that lacks the symbol. An empty ref list never enters the loop, and unsearchedPopulationNote reports that case.
 *
 * @param symbol the string
 * @param refs the list of string
 * @param [deps] (#1566) as `symbolOnMain`.
 * @param deps.run the function
 */
export function refsCarryingSymbol(symbol: string, refs: string[], { run = git }: { run?: (args: string[]) => string; } = {}) {
  const carrying: string[] = [];
  for (const ref of refs) {
    try {
      run(["grep", "-q", "-F", "-e", symbol, ref]);
      carrying.push(ref);
    } catch (error) {
      rethrowIfUnreadable(error);
    }
  }
  return carrying;
}

function rethrowIfUnreadable(error: unknown): void {
  if ((error as { status?: number }).status !== 1) throw error;
}

/**
 * IS THIS SYMBOL ON `main`, ANYWHERE — never bounded to the row's own Region (#719).
 *
 * The row's named files are the right scope for the REGION question and the wrong one for this: #687's
 * body named five files, `regionPathsFromBody` recovered three (a bare filename after a full path and a
 * glob both dropped a real symbol's home), and `environmentKey` lived in one of the two it missed. It had
 * been on `main` the whole time; searching only the Region's own files reported it absent. `git grep`
 * across the whole tree at `origin/main` is the actual question — "has this landed" — asked of the place
 * it would have landed, not of the row's own guess at where to look.
 *
 * `-F` for a literal substring (matching the old `mainText.includes(name)`, never a regex); `-e` so a
 * symbol cannot be misread as an option. Exit 1 is git grep's own "no match", a real no; anything else
 * (128 for an unreadable revision, say) is a genuine failure and must reach `main()`'s CANNOT_ASK path
 * rather than being read as "not on main".
 * @param name the string
 * @param [deps] (#1566) the same git runner `subjectAndRegionFacts` injects,
 *   so the subject half can be driven over a synthetic repository instead of this checkout's `origin/main`.
 * @param deps.run the function
 */
export function symbolOnMain(name: string, { run = git }: { run?: (args: string[]) => string; } = {}) {
  try {
    run(["grep", "-q", "-F", "-e", name, "origin/main"]);
    return true;
  } catch (error) {
    if ((error as { status?: number }).status === 1) return false;
    throw error;
  }
}

/**
 * Every remote branch except `main` — the population an unmerged claim is measured against.
 *
 * #772: IT IS PURELY LOCAL. `for-each-ref refs/remotes/origin` reads what this checkout has fetched, not
 * what the remote holds, so a checkout with no remote branches returns ZERO and every "is this symbol
 * carried elsewhere" loop below never runs. The answer is then an empty `carriers` list for every symbol
 * and a STARTABLE verdict — **from an empty population, not from a search.** "Zero unmerged refs" and "no
 * ref carries this" are different facts, and the caller reports the count so they cannot be read as one.
 */
function unmergedRefs() {
  return git(["for-each-ref", "--format=%(refname:short)", "refs/remotes/origin"]).split("\n")
    .map((r) => r.trim()).filter((r) => r && r !== "origin/main" && !r.startsWith("origin/HEAD"));
}

/**
 * The PR state of a ref. A closed PR means nobody is coming and an open one means wait, so the state is reported rather than a bare blocked. Nothing links a branch to the row that replaced it except prose, and inferring that link would be the coarse guess this tool avoids, so the reader draws the line. A ref with no PR is not an error, and an unreadable answer says so rather than implying none.
 *
 * @param ref the remote ref, as origin/<branch>
 */
function prState(ref: string) {
  const branch = ref.replace(/^origin\//, "");
  const known = prStateMap().get(branch);
  if (known) return known.join(", ");
  return branchPrState(branch);
}

function branchPrState(branch: string): string {
  try {
    return describePulls(rows().pullStatesOfBranchIn({ repo: REPO, branch }));
  } catch {
    return "PR state unreadable";
  }
}

function describePulls(found: PullState[]): string {
  if (found.length === 0) return "no PR";
  return found.map((pr) => `PR #${pr.number} ${pr.state}`).join(", ");
}

function prStateMap() {
  if (prMap) return prMap;
  prMap = loadPrStates();
  return prMap;
}

function loadPrStates(): Map<string, string[]> {
  const loaded = new Map<string, string[]>();
  try {
    addPrStates(loaded, rows().pullStatesOf({ repo: REPO, limit: 400 }));
    return loaded;
  } catch {
    // eslint-disable-next-line clean-code/ai-no-inline-comments -- an empty catch gives its reason (no-empty)
    // an unreadable listing leaves the map EMPTY, so every ref falls through to its own query rather than being reported as no PR on the strength of a failed call
    return loaded;
  }
}

function addPrStates(loaded: Map<string, string[]>, pulls: BranchedPullState[]): void {
  for (const pr of pulls) {
    const key = pr.headRefName;
    loaded.set(key, [...(loaded.get(key) ?? []), `PR #${pr.number} ${pr.state}`]);
  }
}

/**
 * The contention half on its own: which declared paths unmerged branches hold. It is kept apart because it asks a different question of a different population than the subject half.
 *
 * Both diffs are needed, and each alone gives a wrong answer. A three-dot diff (origin/main...ref) stays non-empty for work already on main under another sha, such as a squash, so a merged branch reads as holding a region. A two-dot diff is non-empty for any branch merely behind main. A ref holds a path when it changed that path since the merge base AND the result still differs from main: its own work, not yet landed.
 *
 * The PR state is decorated onto each holder, because a reader takes an undecorated REGION HELD as a wait even when the branch is dead. A merged branch cannot hold a region against you, and git cannot tell that on its own, since a squash leaves the branch's commits off main while main moves on. The accepted cost: a merged branch that was reused for new commits is dropped here, and it does hold. Listing every squash-merged branch would be the report nobody reads.
 *
 * @param given the paths that exist on main, the refs, the git runner and the state reader
 * @param given.present the declared paths that exist on main
 * @param given.refs the unmerged remote refs
 * @param given.run the git runner
 * @param given.stateOf the PR state of a ref
 */
function heldRegionsFor({ present, refs, run, stateOf }: {
        present: string[]; refs: string[]; run: (args: string[]) => string;
        stateOf: (ref: string) => string;
    }): { path: string; refs: string[]; openPrs: string[]; }[] {
  const heldRegions: { path: string; refs: string[]; openPrs: string[]; }[] = [];
  for (const path of present) {
    const held = heldRegionOf({ path, refs, run, stateOf });
    if (held) heldRegions.push(held);
  }
  return heldRegions;
}

function heldRegionOf({ path, refs, run, stateOf }: {
  path: string; refs: string[]; run: (args: string[]) => string; stateOf: (ref: string) => string;
}) {
  const holders = refs.filter((ref) => changedUnder(run, [`origin/main...${ref}`], path)
    && changedUnder(run, ["origin/main", ref], path));
  const live = holders.map((ref) => ({ ref, state: stateOf(ref) }))
    .filter(({ state }) => !/\bMERGED\b/.test(state));
  if (live.length === 0) return null;
  return { path, refs: heldRefsSummary(live),
    openPrs: live.filter(({ state }) => /\bOPEN\b/.test(state)).map(({ ref }) => ref) };
}

function changedUnder(run: (args: string[]) => string, range: string[], path: string): boolean {
  try {
    return run(["diff", "--numstat", ...range, "--", path]).trim().length > 0;
  } catch { return false; }
}

/**
 * Every open PR by name, the rest by count and state. An open PR is the one B4 refuses a claim over, so every one is named. A closed PR or an unproposed branch is a merge cost, which is a number. The count and the states behind it are always stated, since a list cut to fit reads as a complete list. The rest read as "and N more" only after named open PRs, since a dangling "and" reads as a list that was never printed.
 *
 * @param live the branches holding a region, each with its PR state
 */
export function heldRefsSummary(live: { ref: string; state: string; }[]): string[] {
  const open = live.filter(({ state }) => /\bOPEN\b/.test(state));
  const rest = live.filter(({ state }) => !/\bOPEN\b/.test(state));
  const named = open.map(({ ref, state }) => `${ref} (${state})`);
  if (rest.length === 0) return named;
  const tail = mergeCostSummary(rest);
  return named.length > 0 ? [...named, `and ${tail}`] : [tail];
}

function mergeCostSummary(rest: { state: string; }[]): string {
  const closed = rest.filter(({ state }) => /\bCLOSED\b/.test(state)).length;
  const unproposed = rest.length - closed;
  const parts = [];
  if (unproposed > 0) parts.push(`${unproposed} with no PR`);
  if (closed > 0) parts.push(`${closed} whose PR is CLOSED`);
  return `${rest.length} branch(es) (${parts.join(", ")}) -- a merge cost, nobody to wait for`;
}

type StartabilityFacts = {
  row: number;
  subjectsMissing: { name: string; refs: string[]; }[] | null;
  heldRegions: { path: string; refs: string[]; openPrs?: string[]; }[] | null;
  blockedLabel?: boolean;
  state?: string | null;
  closedAt?: string | null;
  examined: {
    paths: number; symbols: number; prose?: number; refs?: number;
    region?: number | null; declaredNoCommit?: boolean;
  };
};

/**
 * The verdict from the facts. A null lookup means it failed and is never read as an empty answer. It reports and never refuses a claim: a check that blocks on an inference this coarse gets bypassed and then is not consulted at all. A closed row gets no verdict at all, since a note beside a green light is still a green light. The answer is computed when it is asked and not recorded as a label, because a hand-applied label drifts once its branch merges and then reads as current.
 *
 * @param checked what the checks found
 * @param checked.row the issue number
 * @param checked.subjectsMissing the symbols not on main, with the refs that carry them, or null when a lookup failed
 * @param checked.heldRegions the declared paths that unmerged branches hold, or null when a lookup failed
 * @param checked.blockedLabel whether the row carries the blocked label
 * @param checked.examined how much was examined, as counts
 * @param checked.state the issue state
 * @param checked.closedAt when the issue closed
 */
export function startability({ row, subjectsMissing, heldRegions, examined, blockedLabel, state, closedAt }: StartabilityFacts): { code: number; lines: string[]; } {
  if (state && state !== "OPEN") return finishedRowVerdict(row, state, closedAt);
  if (subjectsMissing === null || heldRegions === null) return lookupFailedVerdict(row);
  const nothingToCheck = examinedNothing(row, examined);
  if (nothingToCheck) return nothingToCheck;
  const lines = obstructionLines({ blockedLabel, subjectsMissing, heldRegions });
  if (subjectsMissing.length > 0 || blockedLabel) return { code: EXIT.BLOCKED, lines };
  if (heldRegions.length > 0) return { code: EXIT.STARTABLE, lines: [...lines, ...contendedVerdict(row, heldRegions)] };
  return { code: EXIT.STARTABLE, lines: startableLines(row, examined) };
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) main();
