/**
 * Reading a route's row from its body: the Region's files, the Acceptance command, the Done-when items, the test-file check, and what the provider is shown of the row. Pure over the body.
 */
import { extractAcceptanceSection } from "../acceptance-commands/suite-and-checkout-commands.ts";
import { extractLabeledSection, extractRegionSection, splitRegionEntry } from "../specs/region-paths.ts";
import type { Route, RouteRow } from "./route-shapes.types.ts";
import type { RegionFootprint } from "./route-row-reading.types.ts";

/** The Region's largest size that is still "a small row" (the row's own number). */
export const SMALL_ROW_FILES = 3;
const DIRECTORY_FILES = SMALL_ROW_FILES + 1;
const TITLE_CHARS = 200;
const REGION_ENTRIES = 12;
const ENTRY_CHARS = 120;
const ACCEPTANCE_CHARS = 600;
const DONE_WHEN_ITEMS = 8;
const DONE_WHEN_CHARS = 200;
const clip = (text: string, chars: number): string => text.slice(0, chars);
const TEST_FILE = /(?:\.(?:test|spec)\.[a-z]+$|(?:^|\/)test_[^/]+$|_test\.[a-z]+$)/i;
/**
 * A TESTS-FIRST ROW: one whose Region names a test file, so the worker has an oracle it may run (the Acceptance is a command, which {@link whyHeld} already requires of any lowered row).
 * ASSUMPTION, said so: the companion row that defines "Tests-first" more narrowly has not landed, and this is the reading a Region alone can give.
 * @param row the row, read for its Region
 */
export const isTestsFirst = (row: Pick<RouteRow, "body">): boolean => regionEntries(row.body).some((entry) => TEST_FILE.test(splitRegionEntry(entry).path));

/**
 * The Region's entries, one per file named; a directory (a trailing slash) counts as more than the small-row limit, because it names every file under it.
 * @param body the row's body text
 */
export function regionEntries(body: string): string[] {
  return (extractRegionSection(body) ?? "").split("\n")
    .map((line) => line.replace(/^\s*(?:[-*]\s+)?/, "").replaceAll('`', "").trim())
    .filter((line) => line !== "" && !line.startsWith("```"));
}

/**
 * The Region's files (a directory counts as {@link DIRECTORY_FILES}) and the repositories its entries are keyed to; a bare path is the project's first repository.
 * @param body the row's body text
 */
export function regionSize(body: string): RegionFootprint {
  const keys = new Set(regionEntries(body).map((entry) => splitRegionEntry(entry).key));
  return { files: regionFileCount(body), repositories: keys.size };
}

/**
 * The files a Region names, with a directory counted as {@link DIRECTORY_FILES}.
 * @param body the row's body text
 */
export function regionFileCount(body: string): number {
  return regionEntries(body).reduce((total, entry) => total + (entry.endsWith("/") ? DIRECTORY_FILES : 1), 0);
}

/**
 * WITH NO PROVIDER: at most {@link SMALL_ROW_FILES} files and a command Acceptance is Sonnet/medium, anything else Sonnet/high. Never Haiku.
 * @param row the row, read for its Region and Acceptance
 */
export function fallbackRoute(row: Pick<RouteRow, "body">): Route {
  return regionFileCount(row.body) <= SMALL_ROW_FILES && regionEntries(row.body).length > 0 && acceptanceCommands(row.body) !== null ? "sonnet/medium" : "sonnet/high";
}

/**
 * The Acceptance's command text, or `null` for a row whose Acceptance is not a command.
 * @param body the row's body text
 */
export function acceptanceCommands(body: string): string | null {
  const section = extractAcceptanceSection(body);
  return section.kind === "commands" ? section.commands.join("\n") : null;
}

/**
 * What goes to the provider: structured fields and nothing else, each cut to a length. The row's body is never sent, because an agent wrote it.
 * {@link MAX_STATE_BYTES} still has the last word.
 * @param row the row being routed
 */
export function routeState(row: RouteRow): Record<string, unknown> {
  return {
    title: clip(row.title, TITLE_CHARS),
    region: regionEntries(row.body).slice(0, REGION_ENTRIES).map((entry) => clip(entry, ENTRY_CHARS)),
    acceptance: clip(acceptanceCommands(row.body) ?? "", ACCEPTANCE_CHARS),
    doneWhen: doneWhenItems(row.body).slice(0, DONE_WHEN_ITEMS).map((item) => clip(item, DONE_WHEN_CHARS)),
  };
}

/**
 * The Done-when's items: the numbered or bulleted lines under that heading.
 * @param body the row's body text
 */
export function doneWhenItems(body: string): string[] {
  return (extractLabeledSection(body, "Done-when") ?? "").split("\n")
    .map((line) => line.replace(/^\s*(?:\d+[.)]|[-*])\s+/, "").trim())
    .filter((line) => line !== "");
}