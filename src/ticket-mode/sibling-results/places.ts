/**
 * The same place is one leftover (HEY-656): entries that name the same page number and an overlapping unit are one, an entry that names a page and nothing else joins its own ticket's entry for that page, and any other two are one only
 * when their places are equal but for case and punctuation. PURE.
 */
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import type { Entry, Grouping, Groups, Leftover, NameCheck, Named, Parts, Place, Unit } from "./sibling-results.types.ts";

/** A page number, or a word with the numbers that follow it, as `links 47, 87` or `graphics 10 to 13`. */
const PART = /(?<![\w-])(\d{4,})(?![\w-])|([A-Za-z]+)\s+(\d{1,3}(?:(?:\s*,\s*|\s+and\s+|\s+to\s+)\d{1,3}(?![\w-]))*)(?![\w-])/g;

/** The longest run of units one `to` spells out. */
const RANGE_MAX = 100;

/** `text` with only its letters and digits, lower-cased: what two places or reasons are compared by. */
export const plain = (text: string): string => text.toLowerCase().replaceAll(/[^\p{L}\p{N}]+/gu, " ").trim();

/** `leftovers` as places, in the order of their first entries. */
export function placesOf(leftovers: readonly Leftover[]): Place[] {
  const entries = leftovers.map((leftover): Entry => ({ leftover, named: namedBy(leftover.place) }));
  const groups = new UnionFind(entries.length);
  joinSame(entries, groups);
  for (const [index, entry] of entries.entries()) joinBare({ entries, groups }, index, entry);
  return groups.of(entries).map(placeOf);
}

/** How many different places `names` are. */
export const distinctPlaces = (names: readonly string[]): number => names.filter((name, index) => !coveredBy(names.slice(0, index))(name)).length;

/** Whether a place is one of those `names`: they share a page and unit, or their words are equal but for case and punctuation. */
export function coveredBy(names: readonly string[]): NameCheck {
  const covered = new Set(names.flatMap(nameKeys));
  return (name) => nameKeys(name).some((key) => covered.has(key));
}

const nameKeys = (name: string): string[] => [...namedBy(name).units.map(unitId), `words ${plain(name)}`];

/** What the words of a place, `label`, name. */
export function namedBy(label: string): Named {
  const words = label.replaceAll(/\([^)]*\)|`/g, " ");
  const { units, pages } = partsOf(words);
  return { units, pages, isBare: pages.length > 0 && words.replaceAll(/\d{4,}|[^\p{L}\p{N}]/gu, "") === "" };
}

/** The pages of `words`, and the units named after them: units go with the run of pages before them. */
function partsOf(words: string): Parts {
  const parts: Parts = { units: [], pages: [] };
  let run: string[] = [];
  let hasUnits = false;
  for (const [, page, word, numbers] of words.matchAll(PART)) {
    if (page === undefined) parts.units.push(...unitsOf(run, word, numbers));
    else run = takePage(parts, page, hasUnits ? [] : run);
    hasUnits = page === undefined;
  }
  return parts;
}

/** Adds `page` to `parts`, and answers the run of pages it ends: `run` and itself. */
function takePage(parts: Parts, page: string, run: readonly string[]): string[] {
  parts.pages.push(page);
  return [...run, page];
}

const unitsOf = (pages: readonly string[], word: string, numbers: string): Unit[] => pages.flatMap((page) => numbersIn(numbers).map((number) => ({ page, word, number })));

/** The numbers of `text`, such as `1, 2 and 4 to 6`. */
function numbersIn(text: string): number[] {
  return text.split(/\s*,\s*|\s+and\s+/).flatMap((part) => {
    const [from, to = from] = part.split(/\s+to\s+/).map(Number);
    return Array.from({ length: Math.min(Math.max(to - from + 1, 1), RANGE_MAX) }, (_, index) => from + index);
  });
}

/** Join the `entries` that name the same thing, in `groups`. */
function joinSame(entries: readonly Entry[], groups: Groups): void {
  const first = new Map<string, number>();
  const keyed = entries.flatMap((entry, index) => keysOf(entry).map((key) => ({ key, index })));
  for (const { key, index } of keyed) {
    const other = first.get(key);
    if (other === undefined) first.set(key, index);
    else groups.join(other, index);
  }
}

/** What an entry is the same place by: each unit its `named` holds, else the words of its `leftover`. A page and nothing else has none. */
function keysOf({ leftover, named }: Entry): string[] {
  if (named.units.length > 0) return named.units.map(unitId);
  return named.isBare ? [] : [`words ${plain(leftover.place)}`];
}

const unitId = ({ page, word, number }: Unit): string => `${page} ${word.toLowerCase()} ${number}`;

/** Join the entry at `index`, when `named` is a page and nothing else, to the one group its ticket's `leftover` has in `entries` with units of that page, by `groups`. */
function joinBare({ entries, groups }: Grouping, index: number, { leftover, named }: Entry): void {
  if (!named.isBare) return;
  const own = entries.flatMap((other, each) => (other.leftover.ticket === leftover.ticket && other.named.units.some(({ page }) => named.pages.includes(page)) ? [each] : []));
  if (own.length > 0 && new Set(own.map((each) => groups.rootOf(each))).size === 1) groups.join(own[0], index);
}

/** Which entries are one place. */
class UnionFind implements Groups {
  private readonly parents: number[];

  constructor(size: number) {
    this.parents = Array.from({ length: size }, (_, index) => index);
  }

  join(one: number, two: number): void {
    this.parents[this.rootOf(two)] = this.rootOf(one);
  }

  rootOf(index: number): number {
    return this.parents[index] === index ? index : this.rootOf(this.parents[index]);
  }

  of<Item>(items: readonly Item[]): Item[][] {
    return Map.groupBy(items.map((item, index) => ({ item, root: this.rootOf(index) })), ({ root }) => root).values().map((group) => group.map(({ item }) => item)).toArray();
  }
}

function placeOf(entries: readonly Entry[]): Place {
  const units = new Map(entries.flatMap(({ named }) => named.units.map((unit) => [unitId(unit), unit] as const)));
  const leftovers = entries.map(({ leftover }) => leftover);
  return {
    name: units.size === 0 ? leftovers[0].place : nameOf(units.values().toArray()),
    units: Math.max(units.size, 1),
    tickets: new Set(leftovers.map(({ ticket }) => ticket)).values().toArray().toSorted(compareCodeUnits),
    leftovers,
    open: leftovers.some(({ open }) => open),
    timing: leftovers.some(({ timing }) => timing),
  };
}

/** The name of a place from its `units`, as `18627 links 51, 52`: each page with its units. */
function nameOf(units: readonly Unit[]): string {
  return Map.groupBy(units, ({ page }) => page).entries().map(([page, each]) => `${page} ${wordsOf(each)}`).toArray().join("; ");
}

const wordsOf = (units: readonly Unit[]): string => Map.groupBy(units, ({ word }) => word.toLowerCase()).values()
  .map((same) => `${same[0].word} ${same.map(({ number }) => number).toSorted((a, b) => a - b).join(", ")}`).toArray().join(", ");
