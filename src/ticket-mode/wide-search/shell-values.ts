/**
 * The values a command's own text gives its variables (HEY-482): `~`, `$HOME`, `$PWD`, a variable set earlier and the words of a `for` loop. A text that holds anything else is unread.
 *
 * @module
 */
import { isAbsolute, resolve } from "node:path";
import { OPENERS } from "../shell-reading/shell-handoffs.ts";
import type { ShellCommand } from "../shell-reading/shell-script.types.ts";
import type { Filling } from "./shell-values.types.ts";

/** More values than this and a text is unread: loops inside loops multiply. */
const MOST_VALUES = 64;
/** A longer value than this is unread: a variable that holds itself twice doubles each time. */
const LONGEST_VALUE = 4096;
/** A word with more variables than this is unread: each is filled in one level deeper. */
const MOST_VARIABLES = 64;
const VARIABLE = /\$(?:\{(\w+)\}|(\w+))/;
const UNREADABLE = /[$`]/;
const BRACE_LIST = /(?<!\$)\{([^{}]*,[^{}]*)\}/;
const ASSIGNMENT = /^(\w+)=([\s\S]*)$/;
/** The words that open a command which may not run. */
export const CONDITIONAL: ReadonlySet<string> = new Set(["then", "else", "elif"]);
const DECLARING: ReadonlySet<string> = new Set(["export", "local", "declare", "typeset", "readonly"]);

/** Set in the variables of `filling` what the command of `commandWords` assigns for the commands after it: bare assignments, `export` and its like, a `for` loop's words and what `read` is given. One that may not run (after `then` or a `||`, its `alternative`) leaves its variables unread. */
export function assign({ words: commandWords, alternative }: ShellCommand, filling: Filling): void {
  const words = commandWords.slice(commandWords.findIndex((word) => word === "for" || !OPENERS.has(word)));
  if (alternative === true || CONDITIONAL.has(commandWords[0])) return forget(words.map((word) => word.split("=", 1)[0]), filling);
  if (words[0] === "for" && words[2] === "in") return void filling.variables.set(words[1], every(words.slice(3), filling));
  if (words[0] === "read") return forget(words.slice(1), filling);
  const assigned = DECLARING.has(words[0]) ? words.slice(1) : words;
  if (!DECLARING.has(words[0]) && assigned.some((word) => !ASSIGNMENT.test(word))) return;
  for (const word of assigned) assignOne(word, filling);
}

/** Every text the `words` of a `for` loop may be, or undefined when `filling` does not give one of them. */
function every(words: readonly string[], filling: Filling): readonly string[] | undefined {
  const choices = words.map((word) => braced(word));
  if (choices.includes(undefined)) return undefined;
  const each = choices.flatMap((words_ = []) => words_).map((word) => filled(word, filling));
  return each.includes(undefined) || each.length > MOST_VALUES ? undefined : each.flatMap((values = []) => values);
}

/** `word` with its braces written out (`a/{b,c}` is `a/b` and `a/c`), or undefined when that makes too many words to judge. PURE. */
export function braced(word: string): string[] | undefined {
  let words = [word];
  while (words.length <= MOST_VALUES && words.some((each) => BRACE_LIST.test(each))) words = words.flatMap((each) => bracedOnce(each));
  return words.length <= MOST_VALUES ? words : undefined;
}

/** `word` with its first brace list written out, or `word` alone when it holds none. */
function bracedOnce(word: string): string[] {
  const match = BRACE_LIST.exec(word);
  if (match === null) return [word];
  return match[1].split(",").map((choice) => `${word.slice(0, match.index)}${choice}${word.slice(match.index + match[0].length)}`);
}

function forget(names: readonly string[], { variables }: Filling): void {
  for (const name of names) variables.set(name, undefined);
}

function assignOne(word: string, filling: Filling): void {
  const [, name, value] = ASSIGNMENT.exec(word) ?? [];
  if (name !== undefined) filling.variables.set(name, filled(value, filling));
}

/** Every text `word` may be, or undefined when `filling`, which holds what the command's text gives, does not say. PURE. */
export function filled(word: string, filling: Filling): readonly string[] | undefined {
  if (word.length > LONGEST_VALUE || word.split("$").length > MOST_VARIABLES) return undefined;
  return substituted(word.replace(/^~(?=$|\/)/, () => filling.home), filling);
}

function substituted(text: string, filling: Filling): readonly string[] | undefined {
  const match = VARIABLE.exec(text);
  if (match === null) return UNREADABLE.test(text) ? undefined : [text];
  const values = valuesOf(match[1] ?? match[2], filling);
  const rest = substituted(text.slice(match.index + match[0].length), filling);
  const before = text.slice(0, match.index);
  if (values === undefined || rest === undefined || isBeyondReading(before, values, rest)) return undefined;
  return values.flatMap((value) => rest.map((tail) => `${before}${value}${tail}`));
}

/** Whether the text `before` a variable holds what cannot be read, or its `values` before the `rest` make too many texts, or too long ones. */
function isBeyondReading(before: string, values: readonly string[], rest: readonly string[]): boolean {
  const length = before.length + longest(values) + longest(rest);
  return UNREADABLE.test(before) || values.length * rest.length > MOST_VALUES || length > LONGEST_VALUE;
}

const longest = (texts: readonly string[]): number => Math.max(0, ...texts.map((text) => text.length));

function valuesOf(name: string, { home, cwd, variables }: Filling): readonly string[] | undefined {
  if (variables.has(name)) return variables.get(name);
  if (name === "HOME") return [home];
  return name === "PWD" ? cwd : undefined;
}

/** Each of `texts` under each of `bases`, or undefined when one is relative and no base is known. PURE. */
export function under(bases: readonly string[] | undefined, texts: readonly string[] | undefined): readonly string[] | undefined {
  if (texts === undefined) return undefined;
  if (texts.every((text) => isAbsolute(text))) return texts.map((text) => resolve(text));
  if (bases === undefined || bases.length * texts.length > MOST_VALUES) return undefined;
  return bases.flatMap((base) => texts.map((text) => resolve(base, text)));
}
