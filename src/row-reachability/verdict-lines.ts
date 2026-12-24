// @ts-check
/**
 * The wording of the verdicts `row-reachability` prints, one function per case it answers, and the exit codes they carry.
 */
import { BLOCKED_LABEL } from "../project/project-vocabulary.ts";

/**
 * The exit codes. BLOCKED names what blocks the row, because "wait" and "wait for X" are different instructions. CANNOT_ASK is INCONCLUSIVE and never startable: reporting an unaskable question as clear is how a worker loses an evening at step 1.
 */
export const EXIT = { STARTABLE: 0, BLOCKED: 1, CANNOT_ASK: 2 };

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
export function examinedNothing(row: number, examined: { paths: number; symbols: number; prose?: number; refs?: number; region?: number | null; declaredNoCommit?: boolean; }): { code: number; lines: string[]; } | null {
  const isExamined = examined.paths > 0 || examined.symbols > 0 || (examined.region ?? 0) > 0;
  if (isExamined) return null;
  if (examined.declaredNoCommit) return null;
  if ((examined.prose ?? 0) > 0) return proseOnlyVerdict(row, examined.prose);
  return noSourceVerdict(row);
}

function proseOnlyVerdict(row: number, prose: number | undefined): { code: number; lines: string[]; } {
  return { code: EXIT.CANNOT_ASK, lines: [
    `CANNOT SAY whether #${row} is startable: it names ${prose} document(s) and no source `
    + "path or symbol.",
    "  Its Region is prose, and this checks code: there is no symbol to look for in a README, and",
    "  pretending to verify one would be worse than saying nothing.",
    "  NOT a missing Region: do not add one. Judge a docs row by reading it.",
  ] };
}

function noSourceVerdict(row: number): { code: number; lines: string[]; } {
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
export function contendedVerdict(row: number, heldRegions: { path: string; refs: string[]; openPrs?: string[]; }[]): string[] {
  const contested = heldRegions.filter(({ openPrs }) => (openPrs ?? []).length > 0);
  if (contested.length === 0) {
    return [`#${row} is STARTABLE -- its subject is on \`main\`.`,
      "  The contention above is a merge cost, not a blocker: no OPEN pull request is in its region."];
  }
  return openPrContentionLines(row, contested);
}

function openPrContentionLines(row: number, contested: { path: string; refs: string[]; openPrs?: string[]; }[]): string[] {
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
export function startableLines(row: number, examined: { paths: number; symbols: number; prose?: number; refs?: number; region?: number | null; declaredNoCommit?: boolean; }): string[] {
  const counted = `${examined.paths} path(s), ${examined.symbols} symbol(s), `
    + `${examined.region ?? 0} declared region entr(ies), ${examined.refs ?? 0} unmerged ref(s) examined`;
  return [
    `#${row} is STARTABLE: every symbol it names is on \`main\`, ${regionClauseOf(examined)} (${counted}).`,
    ...unsearchedPopulationNote(examined.refs ?? 0),
    ...unreadRegionNote(examined.region, { declaredNoCommit: examined.declaredNoCommit }),
    ...limitsLines(),
  ];
}

function regionClauseOf(examined: { region?: number | null; declaredNoCommit?: boolean; }): string {
  if ((examined.region ?? 0) > 0) return "and no unmerged branch is in its region";
  return examined.declaredNoCommit
    ? "and it declares no files, so no branch can be in its region"
    : "and its region was NOT examined";
}

function limitsLines(): string[] {
  return [
    `  This checks SYMBOLS, this row's DECLARED region against unmerged branches, and the \`${BLOCKED_LABEL}\``,
    "  label. It does NOT run B4 -- whether an OPEN PR already touches one of these files. `row-claim",
    "  check` runs that separately (#1063) and prints its refusal beside this verdict; run through",
    "  `row-claim`, not this script directly, or the B4 half is missing.",
    "  A row can still be blocked by something none of these express -- an unstated dependency, a "
      + "decision",
    "  nobody has taken -- so STARTABLE means \"nothing I can see\", never \"nothing blocks this\".",
  ];
}

const NO_REGION_SECTION_NOTE = "  NOTE: this row declares no `## Region` section, so the region half asked nothing. The "
  + "symbol verdict above stands on its own.";
const NO_COMMIT_REGION_NOTE = "  NOTE: this row's `## Region` declares `its deliverable is not a commit`, so it holds no files and "
  + "no branch can be in its region. That is the answer, not a gap: there is nothing to add and nothing "
  + "to wait for on the region half.";
const EMPTY_REGION_NOTE = "  NOTE: this row's `## Region` section yielded NO path this could read, so the region half "
  + "searched an empty set. Check the section names files or directories (a directory ends in `/`); "
  + "until it does, read the region line as \"not asked\" rather than as \"clear\".";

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
  if (region === null || region === undefined) return [NO_REGION_SECTION_NOTE];
  if (region > 0) return [];
  return [declaredNoCommit ? NO_COMMIT_REGION_NOTE : EMPTY_REGION_NOTE];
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

/**
 * The verdict for a row the tracker says is finished: nothing to start, and no region or symbol answer to trust.
 * @param row the issue number
 * @param state the issue state
 * @param closedAt when the issue closed
 */
export function finishedRowVerdict(row: number, state: string, closedAt: string | null | undefined): { code: number; lines: string[]; } {
  return { code: EXIT.BLOCKED, lines: [
    `#${row} IS ${state}${closedAt ? ` (${closedAt})` : ""} — there is nothing to start.`,
    "  Region and symbol checks say nothing here: a finished row's region is clear and its symbols are",
    "  on `main` BECAUSE the work landed. That reads exactly like a green light, and is why this",
    "  refuses to print one.",
  ] };
}

export function lookupFailedVerdict(row: number): { code: number; lines: string[]; } {
  return { code: EXIT.CANNOT_ASK, lines: [
    `CANNOT SAY whether #${row} is startable: a lookup failed.`,
    "  INCONCLUSIVE, not clear. Reporting an unaskable question as startable is how somebody loses an",
    "  evening discovering it at step 1, which is the whole reason this check exists.",
  ] };
}

export function obstructionLines({ blockedLabel, subjectsMissing, heldRegions }: {
  blockedLabel?: boolean; subjectsMissing: { name: string; refs: string[]; }[]; heldRegions: { path: string; refs: string[]; }[];
}): string[] {
  return [...(blockedLabel ? blockedLabelLines() : []), ...subjectsMissingLines(subjectsMissing), ...heldRegionLines(heldRegions)];
}

function blockedLabelLines(): string[] {
  return [`CARRIES THE \`blocked\` LABEL: somebody has recorded that this row waits on something.`,
    "  This tool checks regions and symbols; a row blocked by another ROW is invisible to both, which is",
    "  why the label is read rather than inferred from the prose that states it."];
}

function subjectsMissingLines(subjectsMissing: { name: string; refs: string[]; }[]): string[] {
  const lines: string[] = [];
  for (const { name, refs } of subjectsMissing) {
    lines.push(`SUBJECT NOT ON main: \`${name}\` exists only on ${refs.join(", ")}.`,
      "  The row is about code that has not landed. Building on `main` finds nothing to change; building",
      "  on that branch means editing somebody's open work. Wait for it, or take the row WITH its branch.");
  }
  return lines;
}

function heldRegionLines(heldRegions: { path: string; refs: string[]; }[]): string[] {
  const lines: string[] = [];
  for (const { path, refs } of heldRegions) {
    lines.push(`REGION HELD: \`${path}\` has unmerged changes on ${refs.join(", ")}.`,
      "  Startable, but you will merge against them. Worth knowing before you begin, not at review.");
  }
  return lines;
}
