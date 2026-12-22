// @ts-check
// command: compute whether a row is actually startable from the tree, never from a label alone
// IS THIS ROW STARTABLE? -- computed from the tree, never from a label.
//
// Ready showed four unclaimed rows, none `fleet-gated`, so by every label the lane read fully pickable.
// It was not. Measured 2026-09-07: the honest pickable count was 3 where the label count said 4, and on
// one earlier evening the true count was 1.
//
//   #143  held by an unmerged `lead/*` branch
//   #171  its step 1 is unreproducible on `main` -- the fixture is another row's unmerged groundwork
//   #186  `dirOnOriginMain` EXISTS ON NO REF BUT ONE, and that one is an open, conflicting PR
//
// **Every one of those rows is correctly classified.** They are `ready`, they are not `fleet-gated`, and
// nothing about their labels is wrong. The classification simply cannot express the fact, so the lane
// count is right about its labels and wrong about the work.
//
// NOT A LABEL, AND THAT IS THE WHOLE DESIGN. A hand-applied `blocked-behind-branch` is a fact stated
// twice and drifts the moment the branch merges, leaving a row marked blocked by something that landed --
// worse than no label, because it reads as current. This computes the answer at the moment it is asked.
//
// THE CHECK IS "DOES THIS ROW'S SUBJECT EXIST ON `main` YET", NOT "IS ANYONE ELSE IN THESE FILES".
// #186 is the case that forces the distinction and a naive implementation scores it CLEAR: nobody is
// editing `board-summary-check.ts`, and the row is unstartable anyway because the function it is about
// is not in it. Region contention is the easier half and falls out of the same walk.
//
//   node packages/agent-org/src/row-reachability.ts <issue-number>
//   node packages/agent-org/src/row-reachability.ts --row=<issue-number>
//
// IT REPORTS; IT NEVER REFUSES A CLAIM. A row can be worth starting for reasons this cannot see -- the
// blocking PR may land in ten minutes, or the worker may intend to build on that branch deliberately.
// Exit codes say what was found, and `row-claim` prints it as a warning rather than acting on it: a check
// that blocks on an inference this coarse gets bypassed, and then it is not consulted at all.
//
// Exit codes are the contract:
//   0  STARTABLE   -- the subject is on `main` and no unmerged branch is in its region
//   1  BLOCKED     -- and it NAMES what on, because "wait" and "wait for X" are different instructions
//   2  CANNOT ASK  -- a lookup failed. INCONCLUSIVE, never "startable": reporting an unaskable question
//                     as clear is how a worker loses an evening at step 1
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { refuseUnknownFlags } from "./lib/cli-flags.ts";
import { REPO } from "./project-identity.ts";
import { sandboxGitEnv } from "./lib/git-env.ts";
import { rows } from "./plugins/rows.ts";
import { regionPathsFromBody, declaredRegionFiles, declaresNoCommit } from "./region-paths.ts";
// #2619 (child 3d of #69): the `blocked` label, moved to the project's declared vocabulary.
import { BLOCKED_LABEL } from "./project-vocabulary.ts";
import { SYMBOL_IN_PROSE, contendedVerdict, heldRegionsFor, prStateMap, unreadRegionNote, unsearchedPopulationNote } from "./row-reachability-reading.ts";
export { heldRefsSummary } from "./row-reachability-reading.ts";

const EXIT = { STARTABLE: 0, BLOCKED: 1, CANNOT_ASK: 2 };

const git: (args: string[]) => string = (args): string => execFileSync("git", args,
  { encoding: "utf8", env: sandboxGitEnv(), stdio: ["ignore", "pipe", "pipe"] });

// PATH extraction moved to `./region-paths.ts` (#462, B4) -- a leaf module with no further imports, so
// `row-claim/file-overlap-rule.ts` can read the SAME extraction this file uses without dragging this
// file's own `@a11ign/screenreader-fleet/cli-flags` import (fine for THIS file's `main()`, fatal before
// `pnpm install`/`pnpm run build` if reached from a pre-install entry) into its import graph.

const unique: (values: string[]) => string[] = (values): string[] => [...new Set(values)];

/**
 * THE VERDICT, PURE — so every state is reachable without a network or a checkout.
 *
 * `null` for a lookup means it failed and is never read as an empty answer, the distinction this whole
 * tool exists to preserve one level up.
 *
 * @param {{row: number,
 *          subjectsMissing: {name: string, refs: string[]}[] | null,
 *          heldRegions: {path: string, refs: string[], openPrs?: string[]}[] | null,
 *          blockedLabel?: boolean,
 *          state?: string | null,
 *          closedAt?: string | null,
 *          examined: {paths: number, symbols: number, prose?: number, refs?: number,
 *            region?: number | null, declaredNoCommit?: boolean}}} facts
 * @returns {{code: number, lines: string[]}}
 */

/** @param {string} path */
/** @param path @param {{ run?: (args: string[]) => string }} [deps] @returns {boolean} */
export const onMain = (path: string, deps?: { run?: (args: string[]) => string; }): boolean => {
  // #772: `cat-file -e` RETURNS 128 FOR BOTH "no such path" AND "no such revision", measured against this
  // repository — so the `status === 1` test that fixes `symbolOnMain` and `refsCarryingSymbol` cannot fix
  // this one. The revision has to be proved readable SEPARATELY, and then a 128 is genuinely about the path.
  //
  // Without that, a checkout whose `origin/main` is missing reports every declared path as absent, which
  // reads as "none of this row's Region has landed" -- a confident answer from a question never asked.
  assertOriginMainReadable(deps);
  try {
    (deps?.run ?? git)(["cat-file", "-e", `origin/main:${path}`]);
    return true;
  } catch {
    return false; // `origin/main` resolves, so this is about the PATH
  }
};

/** @type {boolean | null} Proved once per process: the ref either resolves here or nothing below can ask. */
let originMainProved: boolean | null = null;

/**
 * Throws so `main()`'s CANNOT_ASK path reports it, rather than every path reading as absent.
 * @param [deps]
 * @param deps.run the function
 */
function assertOriginMainReadable({ run }: { run?: (args: string[]) => string; } = ({} as { run?: (args: string[]) => string })) {
  // THE MEMO IS FOR THE REAL GIT ONLY. A caller that injects `run` is asking about a different world, so
  // it must neither read the cache nor fill it -- the same discipline `rootFilesOnMain`'s `repoRoot` seam
  // keeps (#995). Without it the first real call in a process proves the ref and every later injected one
  // returns early without calling the stub at all, which is a test that cannot fail.
  if (run) { run(["rev-parse", "--verify", "--quiet", "origin/main^{commit}"]); return; }
  if (originMainProved) return;
  git(["rev-parse", "--verify", "--quiet", "origin/main^{commit}"]);
  originMainProved = true;
}

/**
 * #772: NO PRODUCTION CALLER — this exists only so `assertOriginMainReadable`'s own failure can be driven
 * in isolation. `onMain` is the production caller and takes the same `deps`, which is what holds the CALL
 * SITE; this holds the function. Neither alone is enough: asserting the call on the source misses a
 * swallowed failure inside, and driving the function misses the call being deleted.
 *
 * The seam exists so the FAILURE can be driven, and the stub is the whole fixture. A source-text
 * assertion that this function is CALLED catches its deletion and misses a swallowing `try` inside it --
 * still called, still named, unable to fail. That is the proof that proves nothing, which is the shape
 * this row exists to end, so the test drives a `run` that throws rather than reading the source.
 * @param [deps] @returns {void}
 * @param deps.run That is the proof that proves nothing, which is the shape this row exists to end, so the test drives a `run` that throws rather than reading the source.
 */
export function proveOriginMainReadable(deps?: { run?: (args: string[]) => string; }): void {
  assertOriginMainReadable(deps);
}

function main() {
  // GUARDED THOUGH NOTHING CURRENTLY REQUIRES IT. `cli-flags.test.ts`'s census walks
  // `packages/{lab,worker-fleet}/{src,scripts}` and cannot see top-level `scripts/` -- which is #164, and
  // is why this file could have shipped unguarded without a single test objecting. Guarding it because it
  // is right, not because something asked.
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

function facts(row: number) {
  const issue = rows().rowFactsIn({ repo: REPO, number: row });
  const body = issue.body ?? "";
  // THE BOARD'S OWN RECORD, not prose. A row can be blocked by another ROW -- #77 is "blocked behind
  // #35's schema migration" and carries the `blocked` label -- and neither its region nor its symbols say
  // so. Reading the LABEL is not the prose-parsing this tool refuses elsewhere: it is the same
  // authoritative record `row-claim` already trusts for `in-progress`.
  const blockedLabel = (issue.labels ?? []).some((label: any) => label?.name === BLOCKED_LABEL);
  // THE ROW'S OWN STATE, and it was in this query's reach the whole time. See `startability`.
  const state = typeof issue.state === "string" ? issue.state : null;
  const closedAt = typeof issue.closedAt === "string" ? issue.closedAt : null;
  return { row, blockedLabel, state, closedAt, ...subjectAndRegionFacts(body) };
}

/**
 * THE GIT-SIDE HALF, decoupled from the `gh issue view` fetch (#719) -- so a row's real body can be
 * handed in directly as a regression fixture (`#687`'s own text, verbatim) without a live network call
 * standing between a test and the git tree it actually needs to exercise. `facts(row)` below is now a
 * thin wrapper: fetch the body and the board's own record (label, state), then hand off here.
 * @param body the string
 * @param [deps] (#1054) injected so the CONTENTION WALK
 *   be driven over a synthetic repository with synthetic refs. The walk's own logic -- the two-diff
 *   conjunction, the MERGED filter -- is the part that must be exercised; a test that reached only the
 *   extraction would prove a directory prefix is PARSED and never that it is SEARCHED.
 * @param deps.run the function
 * @param deps.refs the function
 * @param deps.state the function
 * @param deps.regionFiles the function
 */
export function subjectAndRegionFacts(body: string, deps: {
    run?: (args: string[]) => string; refs?: () => string[]; state?: (ref: string) => string;
    regionFiles?: (body: string) => string[] | null;
} = {}) {
  const { run = git, refs: refsOf = unmergedRefs, state: stateOf = prState,
    regionFiles = declaredRegionFiles } = deps;
  // PROSE PATHS ARE COUNTED, NOT DISCARDED. The `.md` filter is correct -- there is no symbol to verify
  // in a README, and pretending to check one would be worse than saying nothing. But dropping them
  // SILENTLY made the verdict say a docs row "names no source path" when it named one, which sent the
  // reader to add a Region that was already there.
  const named = regionPathsFromBody(body);
  const paths = named.filter((path) => !path.endsWith(".md"));
  const prose = named.filter((path) => path.endsWith(".md"));
  const symbols = unique([...body.matchAll(SYMBOL_IN_PROSE)].map((m) => m[1]));
  // #1054: THE CONTENTION HALF ASKS THE DECLARED REGION, THE SUBJECT HALF ASKS THE WHOLE BODY, AND THEY
  // ARE DIFFERENT QUESTIONS. #710 left this file on `regionPathsFromBody` deliberately, and that was
  // right for the subject: a symbol is searched tree-wide on purpose (#719), so a path mentioned anywhere
  // is a fair place to look for one. It is wrong for contention, which is a claim about what this row
  // INTENDS TO CHANGE -- the same narrower question `fileOverlapReason` already asks -- and the two
  // extractors then drifted apart when #941 taught `declaredRegionFiles` about directory prefixes and
  // left the prose scan unable to see them.
  //
  // Measured on #907, whose Region is `CLAUDE.md`, `docs/` and `packages/lab/src/packaging/`:
  //
  //   regionPathsFromBody  ->  ["docs/backlog.md"]   <- from the row's PROSE, not its Region
  //   declaredRegionFiles  ->  the three it declares
  //
  // The `.md` split above is NOT applied here, and that is the point of keeping them separate: there is
  // no symbol to verify in a README, which is why the subject half drops one -- but a branch editing
  // `CLAUDE.md` holds `CLAUDE.md` against you exactly as a branch editing a `.mjs` does.
  const declared = regionFiles(body);
  const refs = refsOf();
  // #772: THE COUNT TRAVELS WITH THE VERDICT. An empty ref list is a real state -- a fresh clone, a
  // checkout that has never fetched branches -- and a subject search across it proves nothing. Counted
  // here rather than guarded, because zero refs is legitimate and its cost is only that the answer is
  // narrower than it looks; what is not acceptable is that narrowness being invisible.

  // THE #186 CASE FIRST. A symbol the row is about, absent from `main`'s WHOLE TREE and present on some
  // other ref, means the row's subject has not landed -- which no region check can see, because nobody is
  // editing the file it is missing from. #719: this used to ask the question of the row's own named files
  // rather than of `main` itself -- see `symbolOnMain`'s own header for why that is a different question.
  const present = (declared ?? []).filter((path) => onMain(path, { run }));
  const subjectsMissing = [];
  for (const name of symbols) {
    if (symbolOnMain(name, { run })) continue;
    const carriers = unique(refsCarryingSymbol(name, refs, { run }));
    if (carriers.length > 0) {
      // #1566: the INJECTED state, as `heldRegionsFor` already takes it. Calling `prState` here left a `gh` spawn
      // on the one path a test passing `state` believed it had replaced.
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
      // #772: "no match" AND "could not read this ref" ARE NOT THE SAME ANSWER, and the comment that used
      // to sit here said "either way, it does not carry it" -- which is the conflation, written down.
      //
      // A ref this checkout cannot read is not a ref that lacks the symbol. The 128 paths are real and
      // ordinary: a ref deleted between the listing and the grep, a partial or shallow clone, object
      // corruption. Each one silently shortened the carrier list.
      //
      // NOT the empty-checkout case, and the first version of this comment said it was: with nothing
      // fetched, `unmergedRefs()` returns ZERO refs and this loop never runs at all. That symptom is an
      // empty POPULATION, which `unsearchedPopulationNote` reports instead -- see its own header.
      //
      // `symbolOnMain`, THIRTY LINES ABOVE, ALREADY DRAWS THIS LINE -- exit 1 is git grep's own "no match",
      // a real no; anything else (128 for an unreadable revision) is a failure that must reach `main()`'s
      // CANNOT_ASK path. The rule was stated once in this file and not followed by its neighbour.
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
  // A CLOSED ROW GETS NO VERDICT AT ALL, not a verdict with a note attached (#218).
  //
  // Measured 2026-09-07: #83 read `STARTABLE: no unmerged branch is in its region`, and BOTH sentences
  // were true -- nothing held the region and every symbol was on `main`, BECAUSE THE WORK WAS DONE AND
  // MERGED twenty-five minutes earlier. A worker was dispatched on that reading and it cost nothing only
  // because they checked GitHub themselves.
  //
  // This returns EARLY rather than appending a caveat: a green light with a note beside it is still a
  // green light, and the role file's target for units dispatched at closed rows is zero. The state was in
  // the query being made for the labels the whole time -- one field away, which is what makes it the
  // #208 limit reached one field earlier than the limit that sentence describes.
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
 * @returns null when there IS something to check.
 */
function examinedNothing(row: number, examined: { paths: number; symbols: number; prose?: number; refs?: number; region?: number | null; declaredNoCommit?: boolean; }): { code: number; lines: string[]; } | null {
  // #1054: THE REGION POPULATION COUNTS AS SOMETHING EXAMINED. A row whose Region is only directories
  // (`docs/`) names no `paths` and may name no backticked symbol either. Before the region half was
  // taught to read declared entries, such a row reached here and was reported CANNOT_ASK -- having, in
  // fact, examined three declared entries against 291 refs.
  const isExamined = examined.paths > 0 || examined.symbols > 0 || (examined.region ?? 0) > 0;
  if (isExamined) return null;
  // #2177: a row that DECLARED it has no files has not "given this nothing to examine" -- it said so.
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
 * @returns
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

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) main();
