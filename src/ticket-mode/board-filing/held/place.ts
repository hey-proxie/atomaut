// @ts-check
/**
 * Whether two findings, or a finding and a ticket, are about the same place (HEY-628): two workers can word one fault so differently that no rule over titles joins them. A place is read from the title and the description, and
 * two are the same when they share ALL THREE of a file, a quoted name of three words or more, and a path that is not that file. With only the name or only the other path, different faults in one file joined (`place.test.ts`). PURE.
 */
import type { Text } from "../descent/subject.types.ts";
import { extensionlessPathsIn, isSamePath, pathsIn } from "../paths-in.ts";
import type { BacktickRun, CodeSpans, Place, RunLinks, SharedMarks } from "./place.types.ts";

/** The fewest words of a name: a shorter one is a symbol or a flag, which many faults of one file quote. */
const NAME_WORDS = 3;
/** A fenced block, which is quoted output and no name. */
const FENCED = /^[ \t]*(`{3,}|~{3,})[\s\S]*?^[ \t]*\1[ \t]*$/gm;
/** A run of backticks, which opens a code span or closes one of its own length. */
const BACKTICKS = /`+/g;
/** The end of a name that has an extension. */
const EXTENSION = /\.[A-Za-z][A-Za-z0-9]{0,5}$/;
/** Words in straight or curly double quotes. */
const QUOTED = /"([^"]+)"|“([^”]+)”/g;
/** The backslash a tracker writes before a character that markdown would read. */
const ESCAPED = /\\([!#()*+.<>[\]_{|}~`-])/g;
/** What stands for a code span while the quotes are read, by its place in the list, so that no quote inside one is read. */
const MASKED = /⟦(\d+)⟧/g;

/**
 * Whether the two are the same place; one that has none is the same as nothing.
 * @param one a place, or undefined
 * @param other another
 */
export const isSamePlace = (one: Place | undefined, other: Place | undefined): boolean => one !== undefined && other !== undefined && sharedMarks(one, other) !== null;

/**
 * The three marks the two places share, or null when they are not the same place.
 * @param one a place
 * @param other another
 */
export function sharedMarks(one: Place, other: Place): SharedMarks | null {
  const names = one.names.filter((each) => other.names.includes(each));
  return names.map((name) => marksBeside(one, other, name)).find((marks) => marks !== null) ?? null;
}

/**
 * The marks of the places `one` and `other` with the `name` both quote, or null when they share no file and other path beside it. A path that stands inside the name, as in a quoted command, is that mark again and neither.
 * @param one a place
 * @param other another
 * @param name a name both quote
 */
function marksBeside(one: Place, other: Place, name: string): SharedMarks | null {
  const isBeside = (pair: readonly string[]): boolean => pair.every((path) => !name.includes(path));
  const paths = samePaths([...one.files, ...one.paths], [...other.files, ...other.paths]).filter(isBeside);
  const found = samePaths(one.files, other.files).filter(isBeside).map((files) => ({ file: files[0], path: paths.find((pair) => isApart(pair, files))?.[0] }));
  const shared = found.find(({ path }) => path !== undefined);
  return shared?.path === undefined ? null : { file: shared.file, path: shared.path, name };
}

/** Whether neither spelling of `paths` is part of either spelling of `files`, nor the other way round. PURE. */
const isApart = (paths: readonly string[], files: readonly string[]): boolean => paths.every((path) => files.every((file) => !isPartOf(path, file) && !isPartOf(file, path)));

/** Each pair of one path of `one` and one of `other` that are the same path. PURE. */
const samePaths = (one: readonly string[], other: readonly string[]): (readonly [string, string])[] =>
  one.flatMap((path) => other.filter((each) => isSamePath(path, each)).map((each) => [path, each] as const));

/** Whether `path` is `file`, another spelling of it (as an import writes it, with no extension), or a folder it stands in. PURE. */
const isPartOf = (path: string, file: string): boolean => isSamePath(path, file) || isSamePath(path, file.replace(EXTENSION, "")) || file.startsWith(`${path}/`) || file.includes(`/${path}/`);

/**
 * The place `text` names, or undefined when it lacks one of the three marks and so can be the same place as nothing.
 * @param text a finding's or a ticket's title and description
 */
export function placeOf(text: Text): Place | undefined {
  const words = `${text.title}\n\n${text.description}`.replaceAll(ESCAPED, "$1");
  const names = namesIn(words);
  if (names.length === 0) return undefined;
  const files = [...new Set(pathsIn(words).map((path) => path.replace(/^(?:\.\.?\/)+/, "")))];
  const paths = [...new Set(extensionlessPathsIn(words))];
  const hasAnother = files.some((file) => [...files, ...paths].some((path) => !isPartOf(path, file)));
  return hasAnother ? { files, names, paths } : undefined;
}

/**
 * The names `text` quotes that are long enough to tell a place, each once, runs of white space made one space.
 * @param text any words
 */
function namesIn(text: string): string[] {
  const paragraphs = text.replaceAll(FENCED, "\n").split(/\n\s*\n/);
  const names = paragraphs.flatMap(quotedIn).map((name) => name.trim().replaceAll(/\s+/g, " "));
  return [...new Set(names.filter((name) => name.split(" ").length >= NAME_WORDS))];
}

/**
 * The code spans of `paragraph` and the words it quotes.
 * @param paragraph words with no blank line, so that a stray backtick or quote pairs with nothing far away
 */
function quotedIn(paragraph: string): string[] {
  const { spans, masked } = codeSpansOf(paragraph);
  const quotes = masked.matchAll(QUOTED).map((match) => (match[1] ?? match[2]).replaceAll(MASKED, (_, index: string) => spans[Number(index)] ?? ""));
  return [...spans, ...quotes];
}

/**
 * The code spans of `paragraph`, and the paragraph with each one masked by its place among them. The runs of backticks are paired in one walk: a pattern that looks for the closing run backtracks for minutes over a few thousand.
 * @param paragraph words with no blank line
 */
function codeSpansOf(paragraph: string): CodeSpans {
  const runs = paragraph.matchAll(BACKTICKS).map((match) => ({ at: match.index, length: match[0].length })).toArray();
  const pairs = spanPairs(runs);
  const spans = pairs.map(([open, close]) => paragraph.slice(open.at + open.length, close.at));
  const starts = [0, ...pairs.map(([, close]) => close.at + close.length)];
  const masked = starts.map((start, index) => (index < pairs.length ? `${paragraph.slice(start, pairs[index][0].at)}⟦${index}⟧` : paragraph.slice(start))).join("");
  return { spans, masked };
}

/**
 * The runs that open and close each code span: a run and the first later one of its length, none inside a span. PURE.
 * @param runs the runs of backticks of a paragraph, in order
 */
function spanPairs(runs: readonly BacktickRun[]): (readonly [BacktickRun, BacktickRun])[] {
  const closing = closingRuns(runs);
  const pairs: (readonly [BacktickRun, BacktickRun])[] = [];
  let free = 0;
  for (const [index, run] of runs.entries()) {
    const end = index < free ? undefined : closing.get(index);
    free = end === undefined ? free : takeSpan(pairs, [run, runs[end]], end);
  }
  return pairs;
}

/**
 * Add `pair` to `pairs`, answering the place of the first run after the span it opens.
 * @param pairs the spans so far
 * @param pair the runs that open and close one
 * @param end the place of the closing run
 */
function takeSpan(pairs: (readonly [BacktickRun, BacktickRun])[], pair: readonly [BacktickRun, BacktickRun], end: number): number {
  pairs.push(pair);
  return end + 1;
}

/**
 * For each of `runs` that a later one of its length follows, the first such one, by their places. PURE.
 * @param runs the runs of backticks of a paragraph, in order
 */
function closingRuns(runs: readonly BacktickRun[]): ReadonlyMap<number, number> {
  const later = new Map<number, number>();
  const closing = new Map<number, number>();
  for (const [index, { length }] of runs.entries().toArray().toReversed()) link({ later, closing }, index, length);
  return closing;
}

/**
 * Note in `links` the run at `index`, walking from the last run to the first.
 * @param links the nearest later run of each length, and each run's closing one
 * @param index the run's place
 * @param length how many backticks it has
 */
function link(links: RunLinks, index: number, length: number): void {
  const end = links.later.get(length);
  if (end !== undefined) links.closing.set(index, end);
  links.later.set(length, index);
}
