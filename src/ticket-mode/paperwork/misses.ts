/**
 * What a pull request's paperwork is missing (HEY-375). PURE: the body, the changed paths, the Region, the test titles and the acceptance file are handed in.
 * Each rule is read by the parser `pr:open`, CI and the reviewer already use, so this is no second reading of it.
 */
import { endsInOperator, endsInsideQuote, extractAcceptanceSection } from "../../acceptance-commands/suite-and-checkout-commands.ts";
import { regionScopeOf, standingAgainstRegion } from "../../pulls/pr-open-region.ts";
import { acceptanceFileForBranch, resolveAcceptanceSource } from "../../specs/acceptance-file.ts";
import { declaredRegionFiles, extractRegionSection, splitRegionEntry, type UnreadRegionItem, unreadRegionItems } from "../../specs/region-paths.ts";
import type { Title } from "../../test-titles/read-titles.ts";
import { goneTitles, verdictOf } from "../../test-titles/test-titles.ts";
import { type AfterMergeRun, hasAfterMergeSection, unfilledAfterMergeItems, unquotedAfterMergeLines } from "../after-merge/body-part.ts";
import { partialLineOf } from "../board-view/plan-steps.ts";
import { leavesTicketOpen } from "../brief-text/closing-word.ts";
import { DEFAULT_KEYWORDS, type Keywords } from "../ticket-source/source.ts";

export type MissKind = "region" | "after-merge" | "partial" | "tests-removed" | "acceptance";

/** One thing missing: what it is, and the line or block to add. */
export type Miss = Readonly<{ kind: MissKind; what: string; add: string }>;

export type PaperworkFacts = Readonly<{
  body: string;
  /** The head branch, which names the acceptance file. */
  branch: string;
  author: string | undefined;
  /** The clone name of the repository the diff is of. */
  tree: string;
  /** The changed paths, and those among them the head adds. */
  changed: readonly string[];
  added: readonly string[];
  /** The files and folders at the root of the pull request's tree, head and base. */
  rootFiles: ReadonlySet<string>;
  rootDirs: readonly string[];
  /** What the run's ticket states, or null for a pull request no run holds, whose Region is its body's own. */
  ticket: TicketFacts | null;
  /** The titles of the test files that differ, on each side. */
  titles: Readonly<{ base: readonly Title[]; head: readonly Title[] }>;
  /** Whether the base has an `.acceptance/` folder, so a pull request owes a file there. */
  owesAcceptance: boolean;
  /** Reads one path of the head's tree. */
  read: (path: string) => string;
}>;

/** The text the ticket and its plans state the Region in, its After-merge lines with who runs each, and the tracker's two words. */
export type TicketFacts = Readonly<{ regionText: string; afterMerge: readonly AfterMergeRun[]; keywords: Keywords }>;

/** What the check found: every miss, and what it could not check. */
export type Paperwork = Readonly<{ misses: readonly Miss[]; unchecked: readonly string[] }>;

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
  const { body, ticket, tree, changed } = facts;
  const regionText = ticket?.regionText ?? body.split("\n").filter((line) => !OUTSIDE_LINE.test(line)).join("\n");
  const declared = declaredRegionFiles(regionText, rootOf(facts));
  if (declared === null) return { misses: [], unchecked: ["no Region is declared, so no changed path was checked against one"] };
  const unread = unreadRegionItems(regionText, rootOf(facts));
  if (declared.length === 0 && ticket === null) return { misses: [unreadableRegion(regionText, changed, unread)], unchecked: [] };
  const scope = regionScopeOf(tree, declared, body);
  const outside = changed.filter((file) => standingAgainstRegion(file, { region: scope.region, declared: scope.escaped, treeKey: scope.tree }) === "outside");
  const ignored = scope.malformed.length === 0 ? "" : ` (ignored, an em dash and a reason are required: ${scope.malformed.join("; ")})`;
  return { misses: outside.map((file) => outsideMiss(file, ignored, unread)), unchecked: [] };
}

/** The `rootFiles` and `rootDirs` of the pull request's tree, as the Region reader takes them. PURE. */
function rootOf({ rootFiles, rootDirs }: PaperworkFacts): { rootFiles: Set<string>; rootDirs: readonly string[] } {
  return { rootFiles: new Set(rootFiles), rootDirs };
}

/** The miss of a changed `file` outside the Region, with the `ignored` escape lines and the `unread` items it lies under. PURE. */
function outsideMiss(file: string, ignored: string, unread: readonly UnreadRegionItem[]): Miss {
  const over = unread.filter(({ paths }) => paths.some((path) => isUnder(file, path)));
  return { kind: "region", what: `${file} is outside the Region and no line says why${ignored}${unreadWords(over)}`, add: `Outside-Region: ${file} — <reason>` };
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

const partialMisses = ({ body }: PaperworkFacts): Miss[] => (leavesTicketOpen(partialLineOf(body)) && !hasAfterMergeSection(body)
  ? [{ kind: "partial", what: "the pull request is partial and has no After-merge section", add: "## After merge: how and by whom\n\nNone — <why nothing is run after this merge>" }]
  : []);

function titleMisses({ titles, body }: PaperworkFacts): Miss[] {
  const gone = goneTitles(titles.base, titles.head);
  const { ok, lines } = verdictOf({ ...titles, body });
  if (ok || gone.length === 0) return [];
  return [{ kind: "tests-removed", what: lines.filter((line) => !line.startsWith("Tests-removed:")).join("\n"), add: `Tests-removed: ${gone.length} -- <why>` }];
}

function acceptanceMisses({ body, branch, author, added, read, owesAcceptance }: PaperworkFacts): Miss[] {
  if (!owesAcceptance) return [];
  const source = resolveAcceptanceSource({ body, added, read, author });
  const file = acceptanceFileForBranch(branch);
  const block = "Acceptance:\n```bash\n<a command that proves the change>\n```";
  if (source.kind === "body") return [];
  if (source.kind === "refused") return [{ kind: "acceptance", what: `the head adds no acceptance file; add ${file}`, add: block }];
  if (source.kind === "duplicate") return [{ kind: "acceptance", what: `the head adds more than one acceptance file (${source.paths.join(", ")}); keep one`, add: file }];
  return commandMisses(source.path, extractAcceptanceSection(source.text), block);
}

function commandMisses(path: string, section: ReturnType<typeof extractAcceptanceSection>, block: string): Miss[] {
  if (section.kind === "none") return [];
  if (section.kind !== "commands") return [{ kind: "acceptance", what: `${path} has no single \`Acceptance:\` section with a command in it`, add: block }];
  return section.commands.filter((command) => endsInsideQuote(command) || endsInOperator(command) || /\\\s*$/.test(command))
    .map((command) => ({ kind: "acceptance", what: `${path}: this command does not parse, with an open quote or a trailing operator: ${command}`, add: "<the whole command>" }));
}
