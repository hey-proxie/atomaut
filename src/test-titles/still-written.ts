/**
 * Which of the titles a change misses are still written in their file (HEY-689): the text is there, but no known call registers it. PURE.
 */
import type ts from "typescript";

import { nodesOf, parseSource, plainTextOf } from "./read-titles.ts";
import type { Title } from "./read-titles.types.ts";

/**
 * The titles of `titles` whose exact text their own file still holds, comments included and not as part of a longer word, or as the value of a string it writes with escapes. PURE.
 * @param titles entries of the files of `written`
 * @param written the text of each file, by path; a path it lacks holds nothing
 * @returns those still written
 */
export function stillWritten(titles: readonly Title[], written: ReadonlyMap<string, string>): ReadonlySet<Title> {
  return new Set(titles.filter((title) => {
    const source = written.get(title.path);
    return source !== undefined && isWrittenIn(title, source);
  }));
}

function isWrittenIn({ path, text, plain }: Title, source: string): boolean {
  if (!plain) return isHeldWhole(source.replaceAll(/\s+/g, " "), text);
  return isHeldWhole(source, text) || nodesOf(parseSource(path, source)).some((node) => plainTextOf(node as ts.Expression) === text);
}

const WORD_CHARACTER = /[\p{L}\p{N}_]/u;

const isInsideWord = (source: string, at: number): boolean => WORD_CHARACTER.test(source.charAt(at - 1)) && WORD_CHARACTER.test(source.charAt(at));

/** Whether `source` holds `text` somewhere that cuts no word in two. PURE. */
function isHeldWhole(source: string, text: string): boolean {
  if (text === "") return false;
  for (let at = source.indexOf(text); at !== -1; at = source.indexOf(text, at + 1)) {
    if (!isInsideWord(source, at) && !isInsideWord(source, at + text.length)) return true;
  }
  return false;
}
