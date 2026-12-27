/**
 * Where a command leaves the shell, as far as its text tells (HEY-482): the directories its `cd`s name, and a mark where the directory after them cannot be told.
 *
 * @module
 */
import { OPENERS } from "./shell-handoffs.ts";
import type { ShellCommand } from "./shell-script.types.ts";
import type { Scope } from "./git-commands.types.ts";

/** A move to a directory the text does not tell. A later absolute one is told again. */
export const UNREADABLE_MOVE = "-?";
/** The words that open a command which may not run. */
export const CONDITIONAL: ReadonlySet<string> = new Set(["then", "else", "elif"]);

/** Add to the moves of `scope` what `command` does to the directory of the commands after it: a `cd`, or a call of a function that holds one. */
export function move(command: ShellCommand, scope: Scope): void {
  const held = scope.functions.get(programOf(command.words));
  if (held === undefined) moveByWords(command, scope);
  else call(held, scope);
}

function call(held: readonly string[], { follower, moves }: Scope): void {
  follower.called?.();
  if (held.length > 0) moves.push(...held, UNREADABLE_MOVE);
}

function moveByWords(command: ShellCommand, { moves, unsettled }: Scope): void {
  const target = cdTarget(command.words);
  moves.push(...target);
  if (isLosingDirectory(command)) moves.push(UNREADABLE_MOVE);
  else if (command.chained === true && target.length > 0) unsettled.push(UNREADABLE_MOVE);
}

/** Mark the directory unreadable, adding to `moves` what `unsettled` holds, where `command` ends a `&&` list with a `cd` in it: whether that one ran cannot be told. */
export function settle(command: ShellCommand, { moves, unsettled }: Scope): void {
  if (!isInList(command)) moves.push(...unsettled.splice(0));
}

const isInList = ({ chained, alternative, piped }: ShellCommand): boolean => (chained ?? alternative ?? piped) === true;

/** The directories a function's `body` moves to when it is called, by the `functions` it may call itself. */
export function movesIn(body: readonly ShellCommand[], functions: Scope["functions"]): string[] {
  return body.flatMap(({ words }) => {
    const own = words[0] === "function" ? words.slice(2) : words;
    return functions.get(programOf(own)) ?? cdTarget(own);
  });
}

function programOf(words: readonly string[]): string {
  return words[commandStart(words)] ?? "";
}

function commandStart(words: readonly string[]): number {
  return words.findIndex((word, at) => !OPENERS.has(word) && !(word === "-p" && words[at - 1] === "time"));
}

/** The directory the command `words` changes to, as a list of one, or of none. */
function cdTarget(words: readonly string[]): string[] {
  const from = commandStart(words);
  if (words[from] !== "cd" && words[from] !== "pushd") return [];
  const target = words.slice(from + 1).find((word) => word !== "--");
  if (target !== undefined) return [target];
  return words[from] === "cd" ? ["~"] : [];
}

/** Whether the directory after the command of `words`, `alternative` when it follows a `||`, cannot be told: `popd` returns to one the reader does not keep, and a `cd` that may not run leaves either of two. */
function isLosingDirectory({ words, alternative }: ShellCommand): boolean {
  const isMove = words.some((word) => word === "cd" || word === "pushd");
  const isUncertain = isMove && (alternative === true || CONDITIONAL.has(words[0]));
  return isUncertain || words.includes("popd") || (words[0] === "pushd" && words.length === 1);
}
