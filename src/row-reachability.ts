// @ts-check
// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: compute whether a row is actually startable from the tree, never from a label alone
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { refuseUnknownFlags } from "./lib/cli-flags.ts";
import { REPO } from "./project-identity.ts";
import { sandboxGitEnv } from "./lib/git-env.ts";
import { rows } from "./plugins/rows.ts";
import { regionPathsFromBody, declaredRegionFiles, declaresNoCommit } from "./region-paths.ts";
import { BLOCKED_LABEL } from "./project-vocabulary.ts";

/**
 * The exit codes. BLOCKED names what blocks the row, because "wait" and "wait for X" are different instructions. CANNOT_ASK is INCONCLUSIVE and never startable: reporting an unaskable question as clear is how a worker loses an evening at step 1.
 */
const EXIT = { STARTABLE: 0, BLOCKED: 1, CANNOT_ASK: 2 };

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
  try {
    (deps?.run ?? git)(["cat-file", "-e", `origin/main:${path}`]);
    return true;
  } catch {
    return false;
  }
};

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
  const argv = process.argv.slice(2);
  const row = Number(argv.map((a) => a.replace(/^--row=/, "")).find((a) => /^\d+$/.test(a)));
  if (!row) {
    console.error("Usage: node packages/agent-org/src/row-reachability.ts <issue-number>\n"
      + "Answers whether a row can be STARTED today, computed from the tree rather than from its labels.");
    process.exit(EXIT.CANNOT_ASK);
  }
  let verdict;
  try {
    verdict = startability(facts(row));
  } catch (error) {
    verdict = startability({ row, subjectsMissing: null, heldRegions: null,
      examined: { paths: 0, symbols: 0 } });
    verdict.lines.push(`  ${String(error).slice(0, 200)}`);
  }
  const write = verdict.code === EXIT.STARTABLE ? console.log : console.error;
  for (const line of verdict.lines) write(line);
  process.exit(verdict.code);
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
export function subjectAndRegionFacts(body: string, deps: {
    run?: (args: string[]) => string; refs?: () => string[]; state?: (ref: string) => string;
    regionFiles?: (body: string) => string[] | null;
} = {}) {
  const { run = git, refs: refsOf = unmergedRefs, state: stateOf = prState,
    regionFiles = declaredRegionFiles } = deps;
  const named = regionPathsFromBody(body);
  const paths = named.filter((path) => !path.endsWith(".md"));
  const prose = named.filter((path) => path.endsWith(".md"));
  const symbols = unique([...body.matchAll(SYMBOL_IN_PROSE)].map((m) => m[1]));
  const declared = regionFiles(body);
  const refs = refsOf();

  const present = (declared ?? []).filter((path) => onMain(path, { run }));
  const subjectsMissing = [];
  for (const name of symbols) {
    if (symbolOnMain(name, { run })) continue;
    const carriers = unique(refsCarryingSymbol(name, refs, { run }));
    if (carriers.length > 0) {
      subjectsMissing.push({ name, refs: carriers.map((ref) => `${ref} (${stateOf(ref)})`) });
    }
  }

  const heldRegions = heldRegionsFor({ present, refs, run, stateOf });
  return { subjectsMissing, heldRegions,
    examined: { paths: paths.length, symbols: symbols.length, prose: prose.length, refs: refs.length,
      region: declared === null ? null : declared.length, declaredNoCommit: declaresNoCommit(body) } };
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
  try {
    const found = rows().pullStatesOfBranchIn({ repo: REPO, branch });
    if (found.length === 0) return "no PR";
    return found.map((pr) => `PR #${pr.number} ${pr.state}`).join(", ");
  } catch {
    return "PR state unreadable";
  }
}

function prStateMap() {
  if (prMap) return prMap;
  prMap = new Map();
  try {
    for (const pr of rows().pullStatesOf({ repo: REPO, limit: 400 })) {
      const key = pr.headRefName;
      prMap.set(key, [...(prMap.get(key) ?? []), `PR #${pr.number} ${pr.state}`]);
    }
  } catch {
    // eslint-disable-next-line clean-code-book/ai-no-inline-comments -- an empty catch gives its reason (no-empty)
    // an unreadable listing leaves the map EMPTY, so every ref falls through to its own query rather than being reported as no PR on the strength of a failed call
  }
  return prMap;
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
  const changed = (range: string[], path: string) => {
    try {
      return run(["diff", "--numstat", ...range, "--", path]).trim().length > 0;
    } catch { return false; }
  };
  for (const path of present) {
    const holders = refs.filter((ref) => changed([`origin/main...${ref}`], path)
      && changed(["origin/main", ref], path));
    const live = holders.map((ref) => ({ ref, state: stateOf(ref) }))
      .filter(({ state }) => !/\bMERGED\b/.test(state));
    if (live.length > 0) {
      heldRegions.push({ path, refs: heldRefsSummary(live),
        openPrs: live.filter(({ state }) => /\bOPEN\b/.test(state)).map(({ ref }) => ref) });
    }
  }
  return heldRegions;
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
  const closed = rest.filter(({ state }) => /\bCLOSED\b/.test(state)).length;
  const unproposed = rest.length - closed;
  const parts = [];
  if (unproposed > 0) parts.push(`${unproposed} with no PR`);
  if (closed > 0) parts.push(`${closed} whose PR is CLOSED`);
  const tail = `${rest.length} branch(es) (${parts.join(", ")}) -- a merge cost, nobody to wait for`;
  return named.length > 0 ? [...named, `and ${tail}`] : [tail];
}

/**
 * The verdict from the facts. A null lookup means it failed and is never read as an empty answer. It reports and never refuses a claim: a check that blocks on an inference this coarse gets bypassed and then is not consulted at all. A closed row gets no verdict at all, since a note beside a green light is still a green light. The answer is computed when it is asked and not recorded as a label, because a hand-applied label drifts once its branch merges and then reads as current.
 *
 * @param checked what the checks found
 * @param checked.row the issue number
 * @param checked.subjectsMissing the symbols not on main, with the refs that carry them, or null when a lookup failed
 * @param checked.heldRegions the declared paths that unmerged branches hold, or null when a lookup failed
 * @param checked.blockedLabel whether the row carries the blocked label
 * @param checked.examined how much was examined, as counts
 * @param checked.examined.paths the count of paths examined
 * @param checked.examined.symbols the count of symbols examined
 * @param checked.examined.prose the count of prose paths named
 * @param checked.examined.refs the count of unmerged refs examined
 * @param checked.examined.region the count of declared region entries, or null when there is no Region
 * @param checked.examined.declaredNoCommit whether the row declared that it has no files
 * @param checked.state the issue state
 * @param checked.closedAt when the issue closed
 */
export function startability({ row, subjectsMissing, heldRegions, examined, blockedLabel,
  state, closedAt }: {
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
    }): { code: number; lines: string[]; } {
  if (state && state !== "OPEN") {
    return { code: EXIT.BLOCKED, lines: [
      `#${row} IS ${state}${closedAt ? ` (${closedAt})` : ""} — there is nothing to start.`,
      "  Region and symbol checks say nothing here: a finished row's region is clear and its symbols are",
      "  on `main` BECAUSE the work landed. That reads exactly like a green light, and is why this",
      "  refuses to print one.",
    ] };
  }
  if (subjectsMissing === null || heldRegions === null) {
    return { code: EXIT.CANNOT_ASK, lines: [
      `CANNOT SAY whether #${row} is startable: a lookup failed.`,
      "  INCONCLUSIVE, not clear. Reporting an unaskable question as startable is how somebody loses an",
      "  evening discovering it at step 1, which is the whole reason this check exists.",
    ] };
  }
  const nothingToCheck = examinedNothing(row, examined);
  if (nothingToCheck) return nothingToCheck;

  const lines = [];
  if (blockedLabel) {
    lines.push(`CARRIES THE \`blocked\` LABEL: somebody has recorded that this row waits on something.`,
      "  This tool checks regions and symbols; a row blocked by another ROW is invisible to both, which is",
      "  why the label is read rather than inferred from the prose that states it.");
  }
  for (const { name, refs } of subjectsMissing) {
    lines.push(`SUBJECT NOT ON main: \`${name}\` exists only on ${refs.join(", ")}.`,
      "  The row is about code that has not landed. Building on `main` finds nothing to change; building",
      "  on that branch means editing somebody's open work. Wait for it, or take the row WITH its branch.");
  }
  for (const { path, refs } of heldRegions) {
    lines.push(`REGION HELD: \`${path}\` has unmerged changes on ${refs.join(", ")}.`,
      "  Startable, but you will merge against them. Worth knowing before you begin, not at review.");
  }
  if (subjectsMissing.length > 0 || blockedLabel) return { code: EXIT.BLOCKED, lines };
  if (heldRegions.length > 0) return { code: EXIT.STARTABLE, lines: [...lines, ...contendedVerdict(row, heldRegions)] };
  return { code: EXIT.STARTABLE, lines: startableLines(row, examined) };
}

/**
 * NOTHING TO CHECK — and "named nothing" and "named PROSE" are two different sentences (#228).
 *
 * The `.md` filter is correct: there is no symbol to verify in a README, and pretending to check one
 * would be worse than saying nothing. But dropping prose paths silently made this tell a docs row it
 * "names no source path" when it named one, in a Region field filled in correctly -- sending its author
 * to fix something that is not broken.
 *
 * Extracted from `startability` because adding the second branch took that function past the complexity
 * ceiling, which is the lint rule doing its job rather than an obstacle to route around.
 *
 * A region of only directories counts as examined, and a row that declared it has no files has said so, which is an answer rather than a gap.
 *
 * @param row the issue number
 * @param examined what the checks examined, as startability takes it
 * @param examined.paths the count of paths examined
 * @param examined.symbols the count of symbols examined
 * @param examined.prose the count of prose paths named
 * @param examined.refs the count of unmerged refs examined
 * @param examined.region the count of declared region entries, or null when there is no Region
 * @param examined.declaredNoCommit whether the row declared that it has no files
 * @returns null when there IS something to check.
 */
function examinedNothing(row: number, examined: { paths: number; symbols: number; prose?: number; refs?: number; region?: number | null; declaredNoCommit?: boolean; }): { code: number; lines: string[]; } | null {
  const isExamined = examined.paths > 0 || examined.symbols > 0 || (examined.region ?? 0) > 0;
  if (isExamined) return null;
  if (examined.declaredNoCommit) return null;
  if ((examined.prose ?? 0) > 0) {
    return { code: EXIT.CANNOT_ASK, lines: [
      `CANNOT SAY whether #${row} is startable: it names ${examined.prose} document(s) and no source `
      + "path or symbol.",
      "  Its Region is prose, and this checks code: there is no symbol to look for in a README, and",
      "  pretending to verify one would be worse than saying nothing.",
      "  NOT a missing Region: do not add one. Judge a docs row by reading it.",
    ] };
  }
  return { code: EXIT.CANNOT_ASK, lines: [
    `CANNOT SAY whether #${row} is startable: it names no source path and no symbol this can check.`,
    "  A row with no Region and no backticked identifier gives this nothing to examine, and reporting",
    "  STARTABLE having examined nothing is the defect this repo records most.",
  ] };
}

/**
 * #1054: "A MERGE COST, NOT A BLOCKER" IS TRUE OF A DEAD BRANCH AND FALSE OF AN OPEN PR.
 *
 * The old line said it of both. A closed PR or an unproposed branch is exactly a merge cost -- nobody is
 * coming, you resolve it once. An OPEN PR is the thing B4 refuses a claim over: `row-claim claim` will
 * not let this row start while that PR is open, and telling a reader it is merely a merge cost sends them
 * to a refusal they were just assured would not happen.
 *
 * This still does not RUN B4 -- it cannot, from here -- so it names the rule and what it will say rather
 * than pretending to have applied it.
 * @param row the issue number
 * @param heldRegions the declared paths held by unmerged branches, with the refs that hold them and their open PRs
 */
function contendedVerdict(row: number, heldRegions: { path: string; refs: string[]; openPrs?: string[]; }[]): string[] {
  const contested = heldRegions.filter(({ openPrs }) => (openPrs ?? []).length > 0);
  if (contested.length === 0) {
    return [`#${row} is STARTABLE -- its subject is on \`main\`.`,
      "  The contention above is a merge cost, not a blocker: no OPEN pull request is in its region."];
  }
  const paths = contested.map(({ path }) => `\`${path}\``).join(", ");
  return [`#${row}'s subject is on \`main\`, but ${paths} ${contested.length === 1 ? "is" : "are"} held `
    + "by an OPEN pull request.",
  "  EXPECT `row-claim claim` TO REFUSE THIS. B4 -- no two open pull requests touch the same file -- is",
  "  PREDICTED here from the OPEN PR above, and RUN by `row-claim check`, which prints its own refusal",
  "  below this block (#1063). Run standalone, this script gives you the prediction and not the rule.",
  "  Sequence with that PR's author. Narrowing the Region to route around it is not a remedy."];
}

/**
 * #1054: THE CLEAN VERDICT'S OWN WORDING, extracted so `startability` stays under the complexity ceiling
 * and so the two claims it makes can be read apart from each other.
 *
 * The region sentence is stated ONLY when a region was actually examined. It used to be unconditional,
 * and a row whose Region this file could not read got "no unmerged branch is in its region" over a set of
 * zero -- a positive claim about an empty population, which is the defect this file's own
 * `examinedNothing` header calls the one this repo records most.
 *
 * AND IT NAMES THE RULE IT DID NOT RUN. This verdict is what a reader consults before `row-claim claim`,
 * and `claim` additionally applies B4 -- no two open PRs touching one file -- which lives on the claim
 * path and is not reachable from here. A pre-check that answers in the deciding rule's vocabulary and
 * omits the deciding rule is worse than no pre-check, because nothing tells the reader to ask again.
 * @param row the issue number
 * @param examined what the checks examined, as startability takes it
 * @param examined.paths the count of paths examined
 * @param examined.symbols the count of symbols examined
 * @param examined.prose the count of prose paths named
 * @param examined.refs the count of unmerged refs examined
 * @param examined.region the count of declared region entries, or null when there is no Region
 * @param examined.declaredNoCommit whether the row declared that it has no files
 */
function startableLines(row: number, examined: { paths: number; symbols: number; prose?: number; refs?: number; region?: number | null; declaredNoCommit?: boolean; }): string[] {
  const counted = `${examined.paths} path(s), ${examined.symbols} symbol(s), `
    + `${examined.region ?? 0} declared region entr(ies), ${examined.refs ?? 0} unmerged ref(s) examined`;
  const emptyRegionClause = examined.declaredNoCommit
    ? "and it declares no files, so no branch can be in its region"
    : "and its region was NOT examined";
  const regionClause = (examined.region ?? 0) > 0
    ? "and no unmerged branch is in its region"
    : emptyRegionClause;
  return [
    `#${row} is STARTABLE: every symbol it names is on \`main\`, ${regionClause} (${counted}).`,
    ...unsearchedPopulationNote(examined.refs ?? 0),
    ...unreadRegionNote(examined.region, { declaredNoCommit: examined.declaredNoCommit }),
    `  This checks SYMBOLS, this row's DECLARED region against unmerged branches, and the \`${BLOCKED_LABEL}\``,
    "  label. It does NOT run B4 -- whether an OPEN PR already touches one of these files. `row-claim",
    "  check` runs that separately (#1063) and prints its refusal beside this verdict; run through",
    "  `row-claim`, not this script directly, or the B4 half is missing.",
    "  A row can still be blocked by something none of these express -- an unstated dependency, a "
      + "decision",
    "  nobody has taken -- so STARTABLE means \"nothing I can see\", never \"nothing blocks this\".",
  ];
}

/**
 * #1054: A CONTENTION ANSWER WITH NO POPULATION BEHIND IT, SAID RATHER THAN PRINTED AS CLEAN.
 *
 * The same shape as `unsearchedPopulationNote` above, one population along. "No unmerged branch is in its
 * region" is a claim about a set, and it is true and worthless when the set is empty -- which happened
 * every time a row declared its Region as a bare directory, because the extractor this file used could
 * not see one.
 *
 * `null` means the body has NO Region section at all, which is a different sentence again: nothing was
 * declared, so nothing was skipped.
 *
 * #2177: THREE STATES, THREE SENTENCES. A row that DECLARED `its deliverable is not a commit` has an empty
 * region set as its ANSWER, not a gap: nothing holds its region because nothing can. Telling its claimant
 * to "check the section names files" sends them to add paths that do not exist, which `row-file` would
 * then reserve under B4 for a row that changes nothing. The declaration is the one `row-file` demands,
 * read through the same `declaresNoCommit`.
 * @param region the declared region entries, or null when the body has no Region section
 * @param opts the options
 * @param opts.declaredNoCommit whether the row declared that it has no files
 */
function unreadRegionNote(region: number | null | undefined, { declaredNoCommit = false }: { declaredNoCommit?: boolean; } = {}): string[] {
  if (region === null || region === undefined) {
    return ["  NOTE: this row declares no `## Region` section, so the region half asked nothing. The "
      + "symbol verdict above stands on its own."];
  }
  if (region > 0) return [];
  if (declaredNoCommit) {
    return ["  NOTE: this row's `## Region` declares `its deliverable is not a commit`, so it holds no files and "
      + "no branch can be in its region. That is the answer, not a gap: there is nothing to add and nothing "
      + "to wait for on the region half."];
  }
  return ["  NOTE: this row's `## Region` section yielded NO path this could read, so the region half "
    + "searched an empty set. Check the section names files or directories (a directory ends in `/`); "
    + "until it does, read the region line as \"not asked\" rather than as \"clear\"."];
}

/**
 * #772: ZERO REFS IS A NARROWER ANSWER, NOT A CLEANER ONE.
 *
 * `unmergedRefs()` reads what this checkout has FETCHED, not what the remote holds, so a fresh clone
 * searches nothing: every symbol comes back carried by nobody and every region unheld. The verdict is
 * still the honest one available here — what it must not do is read like a search that happened.
 * @param refs the number of unmerged remote refs this checkout has fetched
 */
function unsearchedPopulationNote(refs: number): string[] {
  if (refs > 0) return [];
  return ["  NOTE: this checkout has fetched NO unmerged remote branches, so the subject and region "
    + "searches had nothing to look at. `git fetch origin` and ask again for an answer with a population "
    + "behind it."];
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) main();
