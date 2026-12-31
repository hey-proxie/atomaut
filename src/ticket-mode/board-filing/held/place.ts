// @ts-check
/**
 * Whether two findings, or a finding and a ticket, are about the same place (HEY-628): two workers can word one fault so differently that no rule over titles joins them. A place is read from the title and the description, and
 * two are the same when they share ALL THREE of a file, a quoted name of three words or more, and a path that is not that file. With only the name or only the other path, different faults in one file joined (`place.test.ts`). PURE.
 */
import type { Text } from "../descent/subject.types.ts";
import { extensionlessPathsIn, isSamePath, pathsIn } from "../paths-in.ts";
import type { Place, SharedMarks, SharedPaths } from "./place.types.ts";

/** The fewest words of a name: a shorter one is a symbol or a flag, which many faults of one file quote. */
const NAME_WORDS = 3;
/** A fenced block, which is quoted output and no name. */
const FENCED = /^[ \t]*(`{3,}|~{3,})[\s\S]*?^[ \t]*\1[ \t]*$/gm;
/** A code span: what stands between two runs of backticks of one length. */
const CODE_SPAN = /(`+)((?:(?!\1)[\s\S])+?)\1/g;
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
  const name = one.names.find((each) => other.names.includes(each));
  if (name === undefined) return null;
  const paths = sharedPaths(one, other);
  return paths === null ? null : { ...paths, name };
}

/**
 * The file and the other path that the places `one` and `other` share, or null.
 * @param one a place
 * @param other another
 */
function sharedPaths(one: Place, other: Place): SharedPaths | null {
  const paths = samePaths([...one.files, ...one.paths], [...other.files, ...other.paths]);
  for (const files of samePaths(one.files, other.files)) {
    const another = paths.find((pair) => pair.every((path) => files.every((file) => !isPartOf(path, file) && !isPartOf(file, path))));
    if (another !== undefined) return { file: files[0], path: another[0] };
  }
  return null;
}

/** Each pair of one path of `one` and one of `other` that are the same path. PURE. */
const samePaths = (one: readonly string[], other: readonly string[]): (readonly [string, string])[] =>
  one.flatMap((path) => other.filter((each) => isSamePath(path, each)).map((each) => [path, each] as const));

/** Whether `path` is `file`, another spelling of it, or a folder it stands in. PURE. */
const isPartOf = (path: string, file: string): boolean => isSamePath(path, file) || file.startsWith(`${path}/`) || file.includes(`/${path}/`);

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
  const spans = paragraph.matchAll(CODE_SPAN).map((match) => match[2]).toArray();
  let next = 0;
  const masked = paragraph.replaceAll(CODE_SPAN, () => `⟦${next++}⟧`);
  const quotes = masked.matchAll(QUOTED).map((match) => (match[1] ?? match[2]).replaceAll(MASKED, (_, index: string) => spans[Number(index)] ?? ""));
  return [...spans, ...quotes];
}
