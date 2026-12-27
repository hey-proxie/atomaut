/**
 * The values a command's own text gives its variables (HEY-482): `~`, `$HOME`, `$PWD`, a variable set earlier and the words of a `for` loop. A text that holds anything else is unread.
 *
 * @module
 */
import { isAbsolute, resolve } from "node:path";
import { OPENERS } from "../shell-reading/shell-handoffs.ts";
import type { Filling } from "./shell-values.types.ts";

/** More values than this and a text is unread: loops inside loops multiply. */
const MOST_VALUES = 64;
const VARIABLE = /\$(?:\{(\w+)\}|(\w+))/;
const UNREADABLE = /[$`]/;
const ASSIGNMENT = /^(\w+)=([\s\S]*)$/;
const DECLARING: ReadonlySet<string> = new Set(["export", "local", "declare", "typeset", "readonly"]);

/** Set in the variables of `filling` what the command of `commandWords` assigns for the commands after it: bare assignments, `export` and its like, a `for` loop's words and what `read` is given. */
export function assign(commandWords: readonly string[], filling: Filling): void {
  const words = commandWords.slice(commandWords.findIndex((word) => word === "for" || !OPENERS.has(word)));
  if (words[0] === "for" && words[2] === "in") return void filling.variables.set(words[1], every(words.slice(3), filling));
  if (words[0] === "read") return forget(words.slice(1), filling);
  const assigned = DECLARING.has(words[0]) ? words.slice(1) : words;
  if (!DECLARING.has(words[0]) && assigned.some((word) => !ASSIGNMENT.test(word))) return;
  for (const word of assigned) assignOne(word, filling);
}

/** Every text the `words` of a `for` loop may be, or undefined when `filling` does not give one of them. */
function every(words: readonly string[], filling: Filling): readonly string[] | undefined {
  const each = words.flatMap((word) => braced(word)).map((word) => filled(word, filling));
  return each.includes(undefined) || each.length > MOST_VALUES ? undefined : each.flatMap((values = []) => values);
}

/** `word` with its braces written out: `a/{b,c}` is `a/b` and `a/c`. PURE. */
export function braced(word: string): string[] {
  const match = /(?<!\$)\{([^{}]*,[^{}]*)\}/.exec(word);
  if (match === null) return [word];
  return match[1].split(",").flatMap((choice) => braced(`${word.slice(0, match.index)}${choice}${word.slice(match.index + match[0].length)}`));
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
  return substituted(word.replace(/^~(?=$|\/)/, () => filling.home), filling);
}

function substituted(text: string, filling: Filling): readonly string[] | undefined {
  const match = VARIABLE.exec(text);
  if (match === null) return UNREADABLE.test(text) ? undefined : [text];
  const values = valuesOf(match[1] ?? match[2], filling);
  const rest = substituted(text.slice(match.index + match[0].length), filling);
  const before = text.slice(0, match.index);
  if (values === undefined || rest === undefined || isBeyondReading(before, values.length * rest.length)) return undefined;
  return values.flatMap((value) => rest.map((tail) => `${before}${value}${tail}`));
}

/** Whether the text `before` a variable holds what cannot be read, or it has too many `values` to judge. */
function isBeyondReading(before: string, values: number): boolean {
  return UNREADABLE.test(before) || values > MOST_VALUES;
}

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
