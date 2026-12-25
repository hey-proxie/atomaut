/**
 * How the lines of a Region fall into items, and which tokens of one have the shape of a path. PURE, and part of the one Region reader (`../specs/region-paths.ts`), which decides what of it is declared.
 */
import { NEGATED_LEAD_IN } from "./region-declaration-shapes.ts";

/** `and` and `or` separate only when they stand alone: a folder's name may hold them (`row-file/issue-body-and-region-checks/`). */
const LIST_SEPARATOR = /[,;]|(?<![^\s`])(?:and\/or|and|or)(?![^\s`])/;

const linesOf = (section: string): string[] => section.split(/\r\n|\r|\n/);

const lineItems = (line: string): string[] => line.split(LIST_SEPARATOR).map((item) => item.trim()).filter((item) => item !== "");

/** One item of a Region, as written, and whether it stands at or after a negative lead-in on its line. */
export type RegionItem = Readonly<{ words: string; negated: boolean }>;

/**
 * Every item of `section`. PURE.
 * @param section the text of a Region
 */
export const regionItems = (section: string): RegionItem[] => linesOf(section).flatMap(markedItems);

/**
 * The items of `section` that may declare a folder. PURE.
 * @param section the text of a Region
 */
export const affirmedItems = (section: string): string[] => regionItems(section).filter(({ negated }) => !negated).map(({ words }) => words);

/**
 * The items of `line`, those from the first negative lead-in to its end marked. PURE.
 * @param line one line of a Region
 */
function markedItems(line: string): RegionItem[] {
  const items = lineItems(line);
  const first = items.findIndex((item) => NEGATED_LEAD_IN.test(item));
  return items.map((words, at) => ({ words, negated: first !== -1 && at >= first }));
}

/**
 * Every token of `text` that has the shape of a path of two segments or more. PURE.
 * @param text a Region, or one item of it
 */
export const shapedPaths = (text: string): string[] => [...text.matchAll(/(?:^|[\s`"'(])([A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+)/g)].map(([, token]) => token);

/**
 * A folder of one segment (`docs/`) in `text`, which {@link shapedPaths} cannot see; named without its slash. PURE.
 * @param text one item of a Region
 */
export const shortFolders = (text: string): string[] => [...text.matchAll(/(?:^|[\s`"'(])([A-Za-z0-9_.-]+)\/(?=$|[\s`"').,;:])/g)].map(([, folder]) => folder);
