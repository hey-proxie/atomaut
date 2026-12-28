/**
 * Where a command leaves the shell, as far as its text tells (HEY-482): the directories its `cd`s name, and a mark where the directory after them cannot be told.
 *
 * @module
 */
import type { Scope } from "./git-commands.types.ts";
import { OPENERS } from "./shell-handoffs.ts";
import type { ShellCommand } from "./shell-script.types.ts";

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

function call(held: readonly string[], scope: Scope): void {
  scope.follower.called?.();
  if (held.length > 0) go(scope, ...held, UNREADABLE_MOVE);
}

function moveByWords(command: ShellCommand, scope: Scope): void {
  const target = cdTarget(command.words);
  go(scope, ...target);
  if (isLosingDirectory(command)) go(scope, UNREADABLE_MOVE);
  else if (command.chained === true && target.length > 0 && scope.unsettled.length === 0) scope.unsettled.push(UNREADABLE_MOVE);
}

/** Make each of the `targets` a move of `scope`: one of its moves, one of those seen, which no leaving of a shell takes back, and one its follower is told of. */
export function go(scope: Scope, ...targets: readonly string[]): void {
  for (const target of targets) goOne(scope, target);
}

function goOne({ moves, seen, follower }: Scope, target: string): void {
  moves.push(target);
  seen.push(target);
  follower.moved?.(target);
}

/** Make the moves of `scope` that are unsettled where `command` ends a `&&` list with a `cd` in it: whether that one ran cannot be told. */
export function settle(command: ShellCommand, scope: Scope): void {
  if (!isInList(command)) go(scope, ...scope.unsettled.splice(0));
}

const isInList = ({ chained, alternative, piped }: ShellCommand): boolean => (chained ?? alternative ?? piped) === true;

function programOf(words: readonly string[]): string {
  return words[commandStart(words)] ?? "";
}

function commandStart(words: readonly string[]): number {
  const named = words[0] === "function" ? 2 : 0;
  return words.findIndex((word, at) => at >= named && !OPENERS.has(word) && !(word === "-p" && words[at - 1] === "time"));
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
