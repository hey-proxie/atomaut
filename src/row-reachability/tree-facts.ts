/**
 * The two halves of a row's facts from the tree: the symbols it names that are not on main, and its declared paths that unmerged branches hold.
 */

import { declaresNoCommit } from "../region-paths/region-section.ts";
import type { ExaminedInput, GitRunner, HeldRegion, HeldRegionCheck, HeldRegionsCheck, RefState, StateOnly, SubjectMissing, SubjectReaders, SubjectsCheck } from "../row-reachability.types.ts";
import { declaredRegionFiles, regionPathsFromBody } from "../specs/region-paths.ts";
import { git, onMain, refsCarryingSymbol, symbolOnMain, unmergedRefs } from "./origin-reads.ts";
import { prStateReader } from "./pull-states.ts";

/**
 * IDENTIFIERS THE ROW IS ABOUT — the subject, as opposed to the region.
 *
 * A row names its subject in backticks: `directoryOnOriginMain`, `RULE_CRITERIA`, `stalenessReason`. Only
 * multi-word-cased tokens are taken (camelCase or SCREAMING_SNAKE), because a lowercase backticked word
 * is far more often prose (`ready`, `main`, `git show`) than a symbol, and a check that treats every
 * quoted word as a subject reports every row blocked and is then ignored.
 */
const SYMBOL_IN_PROSE = /`([a-z][A-Za-z0-9]*[A-Z][A-Za-z0-9]*|[A-Z][A-Z0-9]+_[A-Z0-9_]+)`/g;

/**
 * The git-side half of the facts, given the row's body so a test can pass a real body without a live fetch. The check asks whether the row's subject exists on main, not whether anyone else is editing its files: a subject missing from main scores clear to a naive check. A symbol absent from main but present on another ref means the subject has not landed. Prose paths (.md) are not searched for symbols, since a README has none, but they stay counted: dropping them silently told a docs row it named no source path. The declared region answers the contention question, since it is what the row intends to change, while the subject is searched tree-wide on purpose. The extraction lives in region-paths.ts, a leaf module, so row-claim/overlap/file-overlap-rule.ts reads the same one without importing `row-reachability.ts`, whose cli-flags import fails before pnpm install. The ref count travels with the verdict, since an empty ref list proves nothing. The PR state comes from the injected stateOf, so a test that passes it never spawns gh.
 *
 * @param body the row's body
 * @param dependencies injected so a test can drive the whole walk over a synthetic repository, not only the extraction
 * @param dependencies.run the git runner
 * @param dependencies.refs the unmerged remote refs
 * @param dependencies.state the PR state of a ref
 * @param dependencies.regionFiles the declared region files of the body
 */
export function subjectAndRegionFacts(body: string, dependencies: SubjectReaders = {}) {
  const { run = git, refs: refsOf = unmergedRefs, state: stateOf = prStateReader(), regionFiles = declaredRegionFiles } = dependencies;
  const named = regionPathsFromBody(body);
  const symbols = unique(body.matchAll(SYMBOL_IN_PROSE).map((m) => m[1]).toArray());
  const declared = regionFiles(body);
  const refs = refsOf();
  const present = (declared ?? []).filter((path) => onMain(path, { run }));
  const subjectsMissing = subjectsNotOnMain({ symbols, refs, run, stateOf });
  const heldRegions = heldRegionsFor({ present, refs, run, stateOf });
  return { subjectsMissing, heldRegions, examined: examinedOf({ body, named, symbols, declared, refs }) };
}

/** @param values the strings @returns the strings without repeats, in their first order */
function unique(values: string[]): string[] {
  return [...new Set(values)];
}

function examinedOf({ body, named, symbols, declared, refs }: ExaminedInput) {
  const paths = named.filter((path) => !path.endsWith(".md"));
  const prose = named.filter((path) => path.endsWith(".md"));
  return { paths: paths.length, symbols: symbols.length, prose: prose.length, refs: refs.length,
    region: declared?.length, declaredNoCommit: declaresNoCommit(body) };
}

function subjectsNotOnMain({ symbols, refs, run, stateOf }: SubjectsCheck): SubjectMissing[] {
  const subjectsMissing: SubjectMissing[] = [];
  for (const name of symbols) {
    const missing = subjectNotOnMain(name, refs, { run, stateOf });
    if (missing) subjectsMissing.push(missing);
  }
  return subjectsMissing;
}

function subjectNotOnMain(name: string, refs: string[], { run, stateOf }: Omit<SubjectsCheck, "symbols" | "refs">): SubjectMissing | null {
  if (symbolOnMain(name, { run })) return null;
  const carriers = unique(refsCarryingSymbol(name, refs, { run }));
  if (carriers.length === 0) return null;
  return { name, refs: carriers.map((ref) => `${ref} (${stateOf(ref)})`) };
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
function heldRegionsFor({ present, refs, run, stateOf }: HeldRegionsCheck): HeldRegion[] {
  const heldRegions: HeldRegion[] = [];
  for (const path of present) {
    const held = heldRegionOf({ path, refs, run, stateOf });
    if (held) heldRegions.push(held);
  }
  return heldRegions;
}

function heldRegionOf({ path, refs, run, stateOf }: HeldRegionCheck): HeldRegion | null {
  const holders = refs.filter((ref) => isChangedUnder(run, [`origin/main...${ref}`], path)
    && isChangedUnder(run, ["origin/main", ref], path));
  const live = holders.map((ref) => ({ ref, state: stateOf(ref) }))
    .filter(({ state }) => !/\bMERGED\b/.test(state));
  if (live.length === 0) return null;
  return { path, refs: heldRefsSummary(live),
    openPrs: live.filter(({ state }) => /\bOPEN\b/.test(state)).map(({ ref }) => ref) };
}

function isChangedUnder(run: GitRunner, range: string[], path: string): boolean {
  try {
    return run(["diff", "--numstat", ...range, "--", path]).trim().length > 0;
  } catch { return false; }
}

/**
 * Every open PR by name, the rest by count and state. An open PR is the one B4 refuses a claim over, so every one is named. A closed PR or an unproposed branch is a merge cost, which is a number. The count and the states behind it are always stated, since a list cut to fit reads as a complete list. The rest read as "and N more" only after named open PRs, since a dangling "and" reads as a list that was never printed.
 *
 * @param live the branches holding a region, each with its PR state
 */
export function heldRefsSummary(live: RefState[]): string[] {
  const open = live.filter(({ state }) => /\bOPEN\b/.test(state));
  const rest = live.filter(({ state }) => !/\bOPEN\b/.test(state));
  const named = open.map(({ ref, state }) => `${ref} (${state})`);
  if (rest.length === 0) return named;
  const tail = mergeCostSummary(rest);
  return named.length > 0 ? [...named, `and ${tail}`] : [tail];
}

function mergeCostSummary(rest: StateOnly[]): string {
  const closed = rest.filter(({ state }) => /\bCLOSED\b/.test(state)).length;
  const unproposed = rest.length - closed;
  const parts: string[] = [];
  if (unproposed > 0) parts.push(`${unproposed} with no PR`);
  if (closed > 0) parts.push(`${closed} whose PR is CLOSED`);
  return `${rest.length} branch(es) (${parts.join(", ")}) -- a merge cost, nobody to wait for`;
}
