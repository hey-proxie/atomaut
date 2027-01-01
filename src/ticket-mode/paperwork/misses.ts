/**
 * What a pull request's paperwork is missing (HEY-375). PURE: the body, the changed paths, the Region, the test titles and the acceptance file are handed in.
 * Each rule is read by the parser `pr:open`, CI and the reviewer already use, so this is no second reading of it.
 */
import { extractAcceptanceSection } from "../../acceptance-commands/suite-and-checkout-commands/pr-body-section-reading.ts";
import { endsInOperator, endsInsideQuote } from "../../acceptance-commands/suite-and-checkout-commands/pr-body-section-reading/shell-continuation.ts";
import { DEFAULT_KEYWORDS } from "../../plugins/contracts/tracker-records.ts";
import { regionScopeOf, standingAgainstRegion } from "../../pulls/pr-open-region.ts";
import { isPlainPath } from "../../region-paths/quoted-paths.ts";
import { splitRegionEntry } from "../../region-paths/region-entries.ts";
import { extractRegionSection } from "../../region-paths/region-section.ts";
import { acceptanceFileForBranch, resolveAcceptanceSource } from "../../specs/acceptance-file.ts";
import { declaredRegionFiles, unreadRegionItems } from "../../specs/region-paths.ts";
import type { UnreadRegionItem } from "../../specs/region-paths.types.ts";
import { missingTitles, verdictOf } from "../../test-titles/test-titles.ts";
import { unquotedAfterMergeLines } from "../after-merge/body-part.ts";
import { hasAfterMergeSection, unfilledAfterMergeItems } from "../after-merge/body-part/filled-items.ts";
import { partialLineOf } from "../board-view/steps/plan-steps/declaration.ts";
import { isLeavingTicketOpen } from "../brief-text/closing-word.ts";
import { stepRegionName, stepRegionOf } from "../plan-claims/step-region.ts";
import { absentTestFiles } from "./absent-tests.ts";
import type { HeadTree } from "./absent-tests.types.ts";
import type { Miss, OutsideWords, Paperwork, PaperworkFacts } from "./misses.types.ts";


const OUTSIDE_LINE = /^\s*(?:[-*>]\s+)?(?:\*\*|__)?Outside-Region:/i;
const WHO_HOW = "  - **Who:** <who runs it>\n  - **How:** <how it is run>";

/**
 * Every miss of `facts`, in the order region, After-merge, partial, tests, acceptance. PURE.
 * @param facts what was read of the pull request
 */
export function paperworkOf(facts: PaperworkFacts): Paperwork {
  const region = regionMisses(facts);
  return { misses: [...region.misses, ...afterMergeMisses(facts), ...partialMisses(facts), ...titleMisses(facts), ...acceptanceMisses(facts)], unchecked: region.unchecked };
}

function regionMisses(facts: PaperworkFacts): Paperwork {
  const { body, ticket, root, tree, changed } = facts;
  const { regionText, step } = stepRegionOf(body, ticket?.regionText ?? withoutEscapes(body), ticket?.stepPaths);
  const declared = declaredRegionFiles(regionText, root);
  if (declared === null) return { misses: [], unchecked: ["no Region is declared, so no changed path was checked against one"] };
  const unread = unreadRegionItems(regionText, root);
  if (ticket === null && declared.length === 0) return { misses: [unreadableRegion(regionText, changed, unread)], unchecked: [] };
  const scope = regionScopeOf(tree, declared, body);
  const outside = changed.filter((file) => standingAgainstRegion(file, { region: scope.region, declared: scope.escaped, treeKey: scope.tree }) === "outside");
  const ignored = scope.malformed.length === 0 ? "" : ` (ignored, an em dash and a reason are required: ${scope.malformed.join("; ")})`;
  return { misses: outside.map((file) => outsideMiss(file, { step, ignored, unread })), unchecked: [] };
}

/** `body` without its `Outside-Region:` lines, which declare no Region. PURE. */
const withoutEscapes = (body: string): string => body.split("\n").filter((line) => !OUTSIDE_LINE.test(line)).join("\n");

/** The miss of a changed `file` outside the Region: the `step` whose paths the Region is, the `ignored` escape lines and the `unread` items it lies under. PURE. */
function outsideMiss(file: string, { step, ignored, unread }: OutsideWords): Miss {
  const of = step === null ? "" : ` (${stepRegionName(step)})`;
  const over = unread.filter(({ paths }) => paths.some((path) => isUnder(file, path)));
  const path = isPlainPath(file) ? file : `\`${file}\``;
  return { kind: "region", what: `${file} is outside the Region${of} and no line says why${ignored}${unreadWords(over)}`, add: `Outside-Region: ${path} — <reason>` };
}

/** Whether `file` is `path` or lies under it, a repository key on `path` left aside. PURE. */
function isUnder(file: string, path: string): boolean {
  const bare = splitRegionEntry(path).path;
  return file === bare || file.startsWith(`${bare}/`);
}

/**
 * The words of `items` quoted and followed by what is `said` of them, nothing for no item. PURE.
 * @param items the items quoted
 * @param said what is said of them
 */
const quoted = (items: readonly UnreadRegionItem[], said: string): string => (items.length === 0 ? "" : `; the Region's words ${items.map(({ words }) => `"${words}"`).join(", ")} ${said}`);

/**
 * What a miss adds about the Region's items that were not read, nothing when there are none. PURE.
 * @param items the items that were not read
 */
function unreadWords(items: readonly UnreadRegionItem[]): string {
  const unreadable = items.filter(({ negated }) => !negated);
  const refused = items.filter(({ negated }) => negated);
  return `${quoted(unreadable, "could not be read as a path; write the path alone on its line")}${quoted(refused, "were not read, since they say no; if the path is this work's, write it alone on its line")}`;
}

/**
 * The miss of a `## Region` section that names no readable path: the directory form of what it wrote, else of the first changed path. PURE.
 * @param body the body with the section
 * @param changed the changed paths
 * @param unread the Region's items that were not read
 */
function unreadableRegion(body: string, changed: readonly string[], unread: readonly UnreadRegionItem[]): Miss {
  const globbed = /([\w.-]+(?:\/[\w.-]+)*\/)\*/.exec(extractRegionSection(body) ?? "")?.[1];
  const first = changed[0] ?? "";
  return { kind: "region", what: `the \`## Region\` section names no path that can be read${unreadWords(unread)}`, add: globbed ?? (first.includes("/") ? first.slice(0, first.lastIndexOf("/") + 1) : first) };
}

const afterMergeMisses = ({ body, ticket }: PaperworkFacts): Miss[] => [
  ...unquotedAfterMergeLines(body, ticket?.afterMerge ?? [], ticket?.keywords ?? DEFAULT_KEYWORDS)
    .map(({ line, part }): Miss => ({ kind: "after-merge", what: `the ticket's After-merge line "${line}" is not quoted under an After-merge heading with who runs it and how`, add: part })),
  ...unfilledAfterMergeItems(body)
    .map((item): Miss => ({ kind: "after-merge", what: `the After-merge item "${item}" does not name both who runs it and how`, add: WHO_HOW })),
];

const partialMisses = ({ body }: PaperworkFacts): Miss[] => (isLeavingTicketOpen(partialLineOf(body)) && !hasAfterMergeSection(body)
  ? [{ kind: "partial", what: "the pull request is partial and has no After-merge section", add: "## After merge: how and by whom\n\nNone — <why nothing is run after this merge>" }]
  : []);

function titleMisses({ titles, body }: PaperworkFacts): Miss[] {
  const missing = missingTitles(titles.base, titles.head);
  const { ok, lines } = verdictOf({ ...titles, body });
  if (ok || missing.length === 0) return [];
  return [{ kind: "tests-removed", what: lines.filter((line) => !line.startsWith("Tests-removed:")).join("\n"), add: `Tests-removed: ${missing.length} -- <why>` }];
}

function acceptanceMisses({ body, branch, author, added, read, owesAcceptance, headFiles, root }: PaperworkFacts): Miss[] {
  if (!owesAcceptance) return [];
  const source = resolveAcceptanceSource({ body, added, read, author });
  if (source.kind === "body") return [];
  const file = acceptanceFileForBranch(branch);
  const block = "Acceptance:\n```bash\n<a command that proves the change>\n```";
  if (source.kind === "refused") return [{ kind: "acceptance", what: `the head adds no acceptance file; add ${file}`, add: block }];
  if (source.kind === "duplicate") return [{ kind: "acceptance", what: `the head adds more than one acceptance file (${source.paths.join(", ")}); keep one`, add: file }];
  const section = extractAcceptanceSection(source.text);
  return [...commandMisses(source.path, section, block), ...absentTestMisses(source.path, section, { files: headFiles, rootDirs: root.rootDirs })];
}

function commandMisses(path: string, section: ReturnType<typeof extractAcceptanceSection>, block: string): Miss[] {
  if (section.kind === "none") return [];
  if (section.kind !== "commands") return [{ kind: "acceptance", what: `${path} has no single \`Acceptance:\` section with a command in it`, add: block }];
  return section.commands.filter((command) => endsInsideQuote(command) || endsInOperator(command) || /\\\s*$/.test(command))
    .map((command) => ({ kind: "acceptance", what: `${path}: this command does not parse, with an open quote or a trailing operator: ${command}`, add: "<the whole command>" }));
}

/** One miss for each test file that the commands of `section`, read from the acceptance file at `path`, name and `head` does not hold. PURE. */
function absentTestMisses(path: string, section: ReturnType<typeof extractAcceptanceSection>, head: HeadTree): Miss[] {
  if (section.kind !== "commands") return [];
  return absentTestFiles(section.commands, head).map((file) => absentTestMiss(path, file));
}

/** The miss of the test `file` that the acceptance file at `path` names and the head does not hold. PURE. */
function absentTestMiss(path: string, file: string): Miss {
  return { kind: "acceptance", what: `${path}: the acceptance command names ${file}, which is not in the tree at the head`, add: `<the path of a test file that is there, or commit ${file}>` };
}
