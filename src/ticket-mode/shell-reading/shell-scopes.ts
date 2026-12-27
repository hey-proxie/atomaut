/**
 * Which stretches of a script run in a shell of their own, so that a `cd` or an assignment in one reaches nothing after it (HEY-482): each part of a pipeline and each background job, a compound
 * command among them as a whole, and the body of a function, which being defined runs nothing. Parentheses and substitutions are the reader's own to see.
 *
 * @module
 */
import { OPENERS } from "./shell-handoffs.ts";
import type { ShellCommand, ShellScript } from "./shell-script.types.ts";
import type { Pairing, Span, Standing } from "./shell-scopes.types.ts";

/** The words that end a compound command. */
export const CLOSERS: ReadonlySet<string> = new Set(["}", "done", "fi", "esac"]);
/** The words that open a compound command. */
export const GROUP_OPENERS: ReadonlySet<string> = new Set(["{", "if", "for", "while", "until", "case"]);

/** The stretches of `script` that run apart from the shell around them, each by the places of its first and last step. PURE. */
export function spansOf(script: ShellScript): Span[] {
  const groups = groupsOf(script);
  const functions = script.flatMap((_, at) => definitionAt(script, at, groups));
  return [...functions, ...script.flatMap((step, at) => apartAt({ step, next: script[at + 1], at }, groups))];
}

/** The words of a compound command whose body may not run. */
const BRANCHING: ReadonlySet<string> = new Set(["if", "case", "while", "until"]);

/** The places in `script` where a compound command that may not have run its body ends, and that body holds a `cd`: the directory after it cannot be told. PURE. */
export function uncertainEndsOf(script: ShellScript): ReadonlySet<number> {
  const uncertain = [...groupsOf(script)].filter(([first, last]) => isBranching(script[first] as ShellCommand) && script.slice(first, last).some((step) => doesMove(step)));
  return new Set(uncertain.map(([, last]) => last));
}

const isBranching = ({ words }: ShellCommand): boolean => words.some((word) => BRANCHING.has(word));

const doesMove = (step: ShellScript[number]): boolean => typeof step !== "string" && step.words.some((word) => ["cd", "pushd", "popd"].includes(word));

/** The place of each compound command's last step under that of its first, in `script`. */
function groupsOf(script: ShellScript): ReadonlyMap<number, number> {
  const open: number[] = [];
  const groups = new Map<number, number>();
  for (const [at, step] of script.entries()) if (typeof step !== "string") pair(step, at, { open, groups });
  return groups;
}

/** Open in `open` what the command of `words` at `at` opens, and pair in `groups` what it closes. */
function pair({ words }: ShellCommand, at: number, { open, groups }: Pairing): void {
  for (let count = openedBy(words); count > 0; count -= 1) open.push(at);
  const first = CLOSERS.has(words[0]) ? open.pop() : undefined;
  if (first !== undefined) groups.set(first, at);
}

/** How many compound commands the leading `words` of a command open. */
function openedBy(words: readonly string[]): number {
  let count = 0;
  for (let at = words[0] === "function" ? 2 : 0; isLeading(words[at]); at += 1) count += Number(GROUP_OPENERS.has(words[at]));
  return count;
}

const isLeading = (word = ""): boolean => OPENERS.has(word) || GROUP_OPENERS.has(word);

/** The pipeline part or background job the `step` stands for, `at` its place among the `groups` and `next` the step after it: a command, or the whole compound command it opens or closes. */
function apartAt({ step, next, at }: Standing, groups: ReadonlyMap<number, number>): Span[] {
  if (typeof step === "string") return [];
  const last = step.piped === true ? groups.get(at) : undefined;
  if (last !== undefined) return [{ first: at, last }];
  if (!isApart(step, next)) return [];
  const opener = [...groups].find(([, end]) => end === at);
  return [{ first: opener === undefined ? at : opener[0], last: at }];
}

const isApart = ({ piped, background }: ShellCommand, next: ShellScript[number] | undefined): boolean => (piped ?? background) === true || (typeof next === "object" && next.piped === true);

/** The function `script` defines at `at`, as `name() {` or `function name {`, its span that of its body among the `groups`. A body in parentheses is a subshell already. */
function definitionAt(script: ShellScript, at: number, groups: ReadonlyMap<number, number>): Span[] {
  const step = script[at];
  if (typeof step === "string") return [];
  const isKeyword = step.words[0] === "function";
  const isNamed = script[at + 1] === "(" && script[at + 2] === ")";
  const first = isKeyword && !isNamed ? at : at + 3;
  const last = isKeyword || isNamed ? groups.get(first) : undefined;
  return last === undefined ? [] : [{ first, last, name: isKeyword ? step.words[1] : step.words.at(-1) }];
}
