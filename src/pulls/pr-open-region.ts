/**
 * Nothing here reads a row, a ticket or a git tree: the callers hand over every fact.
 */
import { splitRegionEntry } from "../specs/region-paths.ts";
import { ACCEPTANCE_DIR } from "../specs/acceptance-file.ts";
import { CHANGESET_SCAFFOLD } from "../host/scaffold-directories.ts";
import { regionCovers, regionCoversIn } from "../specs/region-paths.ts";
import type { OutsideRegionDeclaration, OutsideRegionDeclarations, RegionPassInput, RegionRefusalInput, RegionStandingInput } from "./pr-open-region.types.ts";

/**
 * WHAT NOBODY CHOOSES, EXEMPT FROM THE REGION, AND NAMED SO THE REFUSAL CAN PRINT IT. A row's Region is the
 * author's declaration of what they will change; these three change without anyone deciding to, so a Region naming
 * them would be padding and a refusal over them a false one. One entry per reason, because an author who is told
 * a path is exempt should be told why: an exemption nobody can argue with is a hole nobody can close.
 * `entry` is spelled as `region-paths.ts`'s `regionCovers` reads it: a trailing `/` is a directory.
 */
export const REGION_EXEMPT = [
  { entry: "pnpm-lock.yaml",
    reason: "the package manager rewrites it whenever a dependency moves, so no author chooses its contents" },
  { entry: "docs/commands.md",
    reason: "generated from the CLIs' own flags and tracked on purpose (#478); `generated-paths.test.ts` names it the "
      + "one tracked generated file" },
  { entry: ACCEPTANCE_DIR,
    reason: "each pull request adds its own acceptance file, named for its branch (ADR 0044), so a Region that listed it would be "
      + "padding and a refusal over it a false one" },
  { entry: CHANGESET_SCAFFOLD,
    reason: "a PR that changes a package carries a changeset, which its row cannot declare before it is written" },
];

/** Any line naming the escape, so one that misses the shape is REPORTED rather than silently not clearing a path. */
const OUTSIDE_REGION_LINE = /^\s*(?:[-*>]\s+)?(?:\*\*|__)?Outside-Region:(?:\*\*|__)?\s*(.*)$/i;
/** `<path> — <reason>`: an EM DASH, and a reason. A hyphen or two is `Closes: none`'s spelling and does not clear. */
const OUTSIDE_REGION_SHAPE = /^`?([^\s`]+)`?\s+—\s+(\S.*)$/;
/** The same with a path that holds a space, which only backticks delimit. Read first: such a name may itself hold ` — `. */
const QUOTED_OUTSIDE_REGION_SHAPE = /^`([^\s`](?:[^`]*[^\s`])?)`\s+—\s+(\S.*)$/;

/**
 * The Region of `declared` and the body's `Outside-Region:` lines, as one tree reads them: a bare entry is `tree`'s, and an escape keyed to another repository clears nothing here.
 * @param tree the clone name of the repository the diff is of
 * @param declared the Region's entries, as declared
 * @param body the pull request's body
 */
export function regionScopeOf(tree: string, declared: readonly string[], body: string) {
  const region = declared.map((entry) => (splitRegionEntry(entry).key === "" ? `${tree}:${entry}` : entry));
  const escapes = outsideRegionDeclarations(body);
  const escaped = escapes.declared
    .map(({ path }) => splitRegionEntry(path))
    .filter(({ key }) => key === "" || key === tree)
    .map(({ path }) => ({ path }));
  return { tree, region, escaped, malformed: escapes.malformed };
}

/**
 * THE ESCAPE -- every `Outside-Region: <path> — <reason>` line in the body. `malformed` keeps the lines that
 * name the escape and miss its shape (a hyphen, no reason), so the refusal can say why one did not clear.
 * @param body the pull request body, whose lines are read for the escape
 */
export function outsideRegionDeclarations(body: string): OutsideRegionDeclarations {
  const declared: OutsideRegionDeclaration[] = [];
  const malformed: string[] = [];
  for (const line of body.split(/\r\n|\r|\n/)) recordEscapeLine(line, declared, malformed);
  return { declared, malformed };
}

function recordEscapeLine(line: string, declared: OutsideRegionDeclaration[], malformed: string[]): void {
  const named = OUTSIDE_REGION_LINE.exec(line);
  if (!named) return;
  const escape = named[1].trim();
  const shape = QUOTED_OUTSIDE_REGION_SHAPE.exec(escape) ?? OUTSIDE_REGION_SHAPE.exec(escape);
  if (shape) declared.push({ path: shape[1], reason: shape[2].trim() });
  else malformed.push(line.trim());
}

/**
 * WHERE ONE CHANGED FILE STANDS AGAINST THE REGION -- the Region first, then the exempt set, then a declared
 * escape, so a path in the Region is never counted as an escape the author did not need to write.
 * `treeKey` is the declared key of the repository THIS tree is (default the first), so `nvda-worker:src/x.ts` in a Region covers
 * `src/x.ts` of that repository's tree and of no other -- and a bare entry is the first repository's, as it always was.
 * @param file the changed file's path, as git lists it
 * @param options the Region, the declared escapes and the tree's key
 * @param options.region the Region's entries, as the row declares them
 * @param options.declared the paths cleared by an `Outside-Region:` line
 * @param options.treeKey the declared key of the repository this tree is
 */
export function standingAgainstRegion(file: string, { region, declared, treeKey = "" }: RegionStandingInput): "inside" | "exempt" | "declared" | "outside" {
  if (region.some((entry) => regionCoversIn(entry, treeKey, file))) return "inside";
  if (REGION_EXEMPT.some(({ entry }) => regionCovers(entry, file))) return "exempt";
  if (declared.some(({ path }) => regionCovers(path, file))) return "declared";
  return "outside";
}

/**
 * The refusal, whole, so an author never learns the escape or the exempt set from a SECOND refusal.
 * @param options the refusal's facts: the rows, the outside paths, the Region, the base ref and the malformed lines
 * @param options.rows the row the check reads, named in the refusal
 * @param options.outside the changed paths outside the Region
 * @param options.region the Region the paths were read against
 * @param options.base the ref the diff is read from
 * @param options.malformed the lines that name the escape and miss its shape
 */
export function regionRefusalText({ rows, outside, region, base, malformed }: RegionRefusalInput): string {
  const ignored = malformed.map((line) => `\n  IGNORED, not the declared shape (an em dash and a reason are required): ${line}`);
  return `pr-open: REFUSED -- ${outside.length} path(s) changed outside ${rows}'s Region (the diff read is `
    + `${base}...HEAD; \`git fetch origin\` first if that ref is stale):\n`
    + outside.map((file) => `  ${file}`).join("\n")
    + `\nThe Region it was read against: ${region.length > 0 ? region.join(", ") : "(names no path)"}.`
    + "\nIf the change really belongs in this PR, say so, one line per path, in the PR body (the em dash is required, "
    + "and a hyphen does not clear it):\n  Outside-Region: <path> — <reason>"
    + `\nA path with a space goes in backticks:\n  Outside-Region: \`docs/My File.md\` — <reason>${ignored.join("")}\nExempt without a line, because nobody chooses them:\n`
    + REGION_EXEMPT.map(({ entry, reason }) => `  ${entry} -- ${reason}`).join("\n")
    + "\nNothing was sent to GitHub (#2417).";
}

/**
 * The one line a passing check prints, so a green reading is not silence either.
 * @param options the check's facts: the row, the changed paths, each path's standing and the base ref
 * @param options.rows the row the check reads, named in the line
 * @param options.changed the changed paths
 * @param options.standing each changed path's standing, in the same order
 * @param options.base the ref the diff is read from
 */
export function regionPassLine({ rows, changed, standing, base }: RegionPassInput): string {
  const count = (kind: string) => standing.filter((s) => s === kind).length;
  return `REGION: ${changed.length} changed path(s) against ${rows}'s Region (${base}...HEAD): ${count("inside")} inside, `
    + `${count("exempt")} exempt, ${count("declared")} cleared by an Outside-Region line.`;
}
