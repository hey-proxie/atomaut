/**
 * What `env -S` runs (HEY-645): `env` splits the option's value into words and puts the words after it behind them, so `env -S git push` runs `git push`.
 *
 * @module
 */
import { singleQuoted } from "../../lib/text/single-quoted.ts";
import type { EnvironmentSplit, EnvironmentValueToken, ValueReading, WrapperName } from "./environment-split.types.ts";
import type { Given } from "./shell-handoffs.types.ts";

/** `env`'s split option: `-S` at the end of a cluster or with its value joined to it, and `--split-string`. An `S` after `u`, `C`, `P`, `a` or `f` is that option's value. */
const ENV_SPLIT_OPTION = /^(?:-(?:(?![uCPafS-])\w)*S|--split-string(?:=|$))/;

/**
 * What `env` reads in its value by rules of its own (HEY-663), tried from left to right: where the value ends (`\c`), a comment from a `#` that opens a word, as one does after `\_` too, an escape, a quoted stretch, a line
 * break `env` splits at, a backtick or `$(`, a quote with no partner, and a character that is an operator to a shell alone. A comment runs to the end of its line, as uutils' `env` reads it: GNU's drops the rest of the value, so reading on sees no less than either runs.
 * A backslash at a line's end joins the next line to it, so a `#` there opens no word.
 */
const ENV_VALUE_TOKEN = /(?<end>\\c)|(?<comment>(?<separator>\\_|(?<!\S|(?<!\\)\\\n))#[^\n]*\n?)|\\(?<escaped>[\s\S])|'(?<single>[^'\\]*(?:\\[\s\S][^'\\]*)*)'|"(?<double>[^"\\]*(?:\\[\s\S][^"\\]*)*)"|(?<lineBreak>[\n\v\f\r])|(?<substitution>\$\(|`)|(?<stray>["'])|(?<operator>[;&|<>()])/g;

/** What is read on its own between double quotes: an escape, and what opens a substitution there. */
const DOUBLE_QUOTED_TOKEN = /\\([\s\S])|\$\(|`/g;

/** The character each of `env`'s control escapes stands for. */
const CONTROL_ESCAPES: ReadonlyMap<string, string> = new Map([["f", "\f"], ["n", "\n"], ["r", "\r"], ["t", "\t"], ["v", "\v"]]);

/** What the escapes that a shell reads otherwise come to inside double quotes. The rest mean the same to both. */
const DOUBLE_QUOTED_ESCAPES: ReadonlyMap<string, string> = new Map([...CONTROL_ESCAPES, ["_", " "], ["#", "#"], ["'", "'"]]);

/** A value with no substitution: `env`'s rules apply to it, and a quote with no partner, which `env` refuses, stays as written. */
const PLAIN: ValueReading = { isShellsToRead: (token) => token.stray !== undefined, inQuotes: (opener) => opener };

/** The outer shell has still to fill the value in, so its substitutions, line breaks and operators are that shell's to read, as a quote with no partner is. */
const FILLED_LATER: ValueReading = { isShellsToRead: (token) => (token.substitution ?? token.stray ?? token.lineBreak ?? token.operator) !== undefined, inQuotes: (opener) => opener };

/**
 * A value that may hold a substitution, taken as text: what would open one is quoted, between double quotes too, and so is a quote with no partner, which would leave a parenthesis after it bare for the reader
 * to throw on.
 */
const LITERAL: ValueReading = { isShellsToRead: () => false, inQuotes: (opener) => `\\${opener}` };

/**
 * How many split options are joined into one script. Every join is read again one level down, so an unbounded chain would stall the hook; `started-program.ts` refuses a chain of more launchers than this, so
 * nothing longer gets through.
 */
const MOST_SPLITS = 20;

/**
 * `env`'s own split option among the places `positions` of `words`: where it stands, or Infinity when there is none, and the script it makes `env` run, empty when none. Another program's `-S`, as
 * `git commit -S`, is not it.
 * @param words the words of the command
 * @param positions the places where a program may be run
 * @param wrapperName the name of the nearest wrapper before a place
 */
export function environmentSplit(words: readonly string[], positions: readonly number[], wrapperName: WrapperName): EnvironmentSplit {
  const at = positions.find((place) => ENV_SPLIT_OPTION.test(words[place]) && wrapperName(place) === "env");
  return at === undefined ? { at: Infinity, given: [] } : { at, given: splitGiven(words, at) };
}

/**
 * The scripts the split option at `at` of `words` makes `env` run, one for each reading of its value: the value, still to be split, then each word after it as it is. The value alone when the command holds more split options than are joined.
 * It holds the word with the value, so that a value of several words is not taken for a script nothing read.
 * @param words the words of the command
 * @param at where the split option stands
 */
function splitGiven(words: readonly string[], at: number): Given[] {
  const option = words[at];
  const marker = ENV_SPLIT_OPTION.exec(option)?.[0] ?? "";
  const joined = option.slice(marker.length);
  const isJoined = joined !== "" || marker.endsWith("=");
  const value = isJoined ? joined : (words[at + 1] ?? "");
  const splits = words.filter((word) => ENV_SPLIT_OPTION.test(word)).length;
  const after = splits > MOST_SPLITS ? [] : words.slice(at + (isJoined ? 1 : 2));
  const rest = after.map(singleQuoted);
  const held = isJoined ? option : value;
  return readings(value).map((reading) => handed([reading, ...rest].join(" "), held));
}

/** `text` as a script to hand on, which holds the word `held` unless it is that word. */
const handed = (text: string, held: string): Given => (held === text ? { text, remote: false } : { text, remote: false, holds: held });

/**
 * The shell texts `value` may mean. A backtick or `$(` in it is a substitution the outer shell has still to fill in, or text `env` is given as it is, and the words no longer say which: either choice alone can hide a
 * call, so both are read, each as a script of its own, where an open backtick cannot swallow the other (HEY-714).
 * @param value the value of the split option
 */
function readings(value: string): string[] {
  const meant = /\$\(|`/.test(value) ? [FILLED_LATER, LITERAL] : [PLAIN];
  return meant.map((reading) => asShellText(value, reading));
}

/**
 * Shell text that means what `env` makes of `value`, and otherwise reads as written. It stops where `env` stops reading the value: the words after it still run, so a comment may not hide them. Unless `reading`
 * leaves them to the outer shell, its substitutions, line breaks and operators are `env`'s too.
 * @param value the value of the split option
 * @param reading what the value is taken to mean
 */
function asShellText(value: string, reading: ValueReading): string {
  const end = value.matchAll(ENV_VALUE_TOKEN).find((found) => found.groups?.end !== undefined)?.index;
  return value.slice(0, end).replaceAll(ENV_VALUE_TOKEN, (written: string, ...found: unknown[]) => {
    const token = found.at(-1) as EnvironmentValueToken;
    return reading.isShellsToRead(token) ? written : inShell(written, token, reading);
  });
}

/**
 * One token of `env`'s value as a shell is to read it.
 * @param written the token as the value has it
 * @param token the group of {@link ENV_VALUE_TOKEN} that matched it
 * @param reading what the value is taken to mean
 */
function inShell(written: string, token: EnvironmentValueToken, reading: ValueReading): string {
  const { comment, separator, escaped, single, double, substitution, stray, operator } = token;
  if (comment !== undefined) return separator === "" ? "" : " ";
  if (escaped !== undefined) return unquotedEscape(written, escaped);
  if (single !== undefined) return singleQuoted(single.replaceAll(/\\([\\'])/g, "$1"));
  if (double !== undefined) return inDoubleQuotes(double, reading);
  const text = substitution ?? stray ?? operator;
  return text === undefined ? " " : singleQuoted(text);
}

/**
 * A double-quoted stretch with `env`'s escapes applied where a shell reads them otherwise.
 * @param stretch what stands between the quotes
 * @param reading what the value is taken to mean
 */
function inDoubleQuotes(stretch: string, reading: ValueReading): string {
  const applied = stretch.replaceAll(DOUBLE_QUOTED_TOKEN, (written: string, escape: string | undefined) => {
    if (escape !== undefined) return DOUBLE_QUOTED_ESCAPES.get(escape) ?? written;
    return reading.inQuotes(written);
  });
  return `"${applied}"`;
}

/**
 * An unquoted escape: `\_` separates words, a control escape is its character inside the word, and any other stays as written.
 * @param written the escape as the value has it
 * @param escape the character after its backslash
 */
function unquotedEscape(written: string, escape: string): string {
  if (escape === "_") return " ";
  const control = CONTROL_ESCAPES.get(escape);
  return control === undefined ? written : singleQuoted(control);
}

/**
 * `word` as the search for `env`'s split option reads it: a variable or a substitution may come to no word at all, so it is taken for an option and ends nothing.
 * @param word a word of the command
 */
export const asOption = (word: string): string => (/^[$`]/.test(word) ? "-" : word);
