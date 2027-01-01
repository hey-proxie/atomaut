/**
 * What `env -S` runs (HEY-645): `env` splits the option's value into words and puts the words after it behind them, so `env -S git push` runs `git push`.
 *
 * @module
 */
import type { EnvironmentSplit, WrapperName } from "./environment-split.types.ts";
import type { Given } from "./shell-handoffs.types.ts";

/** `env`'s split option: `-S` at the end of a cluster or with its value joined to it, and `--split-string`. An `S` after `u`, `C`, `P`, `a` or `f` is that option's value. */
const ENV_SPLIT_OPTION = /^(?:-(?:(?![uCPafS-])\w)*S|--split-string(?:=|$))/;

/** A quoted or escaped stretch of `env`'s value, or, captured, the `#` that opens a word and so a comment. */
const QUOTED_OR_COMMENT = /'[^']*'|"(?:\\[\s\S]|[^"\\])*"|\\[\s\S]|((?<!\S)#)/g;

/**
 * How many split options are joined into one script. Every join is read again one level down, so an unbounded chain would stall the hook; `started-program.ts` refuses a chain of more launchers than this, so
 * nothing longer gets through.
 */
const MOST_SPLITS = 20;

/**
 * `word` in single quotes, so that a shell reads it back as it was.
 * @param word one finished argument
 */
export const singleQuoted = (word: string): string => `'${word.replaceAll("'", String.raw`'\''`)}'`;

/**
 * `env`'s own split option among the places `positions` of `words`: where it stands, or Infinity when there is none, and the script it makes `env` run, empty when none. Another program's `-S`, as
 * `git commit -S`, is not it.
 * @param words the words of the command
 * @param positions the places where a program may be run
 * @param wrapperName the name of the nearest wrapper before a place
 */
export function environmentSplit(words: readonly string[], positions: readonly number[], wrapperName: WrapperName): EnvironmentSplit {
  const at = positions.find((place) => ENV_SPLIT_OPTION.test(words[place]) && wrapperName(place) === "env");
  return at === undefined ? { at: Infinity, given: { text: "", remote: false } } : { at, given: splitGiven(words, at) };
}

/**
 * The script the split option at `at` of `words` makes `env` run: its value, still to be split, then each word after it as it is. The value alone when the command holds more split options than are joined.
 * It holds the word with the value, so that a value of several words is not taken for a script nothing read.
 * @param words the words of the command
 * @param at where the split option stands
 */
function splitGiven(words: readonly string[], at: number): Given {
  const option = words[at];
  const marker = ENV_SPLIT_OPTION.exec(option)?.[0] ?? "";
  const joined = option.slice(marker.length);
  const isJoined = joined !== "" || marker.endsWith("=");
  const value = isJoined ? joined : (words[at + 1] ?? "");
  const splits = words.filter((word) => ENV_SPLIT_OPTION.test(word)).length;
  const after = splits > MOST_SPLITS ? [] : words.slice(at + (isJoined ? 1 : 2));
  const text = [withoutComment(value), ...after.map(singleQuoted)].join(" ");
  const held = isJoined ? option : value;
  return held === text ? { text, remote: false } : { text, remote: false, holds: held };
}

/**
 * `value` without its comment, which `env` drops from the value alone: the words after it still run, so it may not comment them out.
 * @param value the value of the split option
 */
function withoutComment(value: string): string {
  const comment = value.matchAll(QUOTED_OR_COMMENT).find((found) => found[1] !== undefined);
  return comment === undefined ? value : value.slice(0, comment.index);
}

/**
 * `word` as the search for `env`'s split option reads it: a variable or a substitution may come to no word at all, so it is taken for an option and ends nothing.
 * @param word a word of the command
 */
export const asOption = (word: string): string => (/^[$`]/.test(word) ? "-" : word);
