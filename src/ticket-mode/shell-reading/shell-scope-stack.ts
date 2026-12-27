/**
 * The shells a script is read in (HEY-482): the reader opens one for each that runs apart, and what a `cd` or a function's definition does there is left behind with it. The shells share one list of
 * moves, cut back on leaving, so opening one costs the same however long the command is.
 *
 * @module
 */
import { go, UNREADABLE_MOVE } from "./shell-directory.ts";
import type { Scope } from "./git-commands.types.ts";
import type { Scopes, Span } from "./shell-scopes.types.ts";

/** The most directories of a function's body that a call of it follows: calls of calls double them. */
const MOST_HELD = 64;

/** Open in `scopes` a shell for each of the `opening` spans at the step `at`. */
export function enterSpans(scopes: Scope[], { opening }: Scopes, at: number): void {
  const count = opening.get(at)?.length ?? 0;
  for (let each = 0; each < count; each += 1) openScope(scopes, { ...(scopes.at(-1) as Scope), bracketed: false });
}

/** Enter a shell of its own that starts as `outer` does, adding it to `scopes`. */
export function openScope(scopes: Scope[], outer: Scope): void {
  outer.follower.enter?.();
  outer.functions.enter();
  scopes.push({ ...outer, base: outer.moves.length, seenBase: outer.seen.length, unsettled: [...outer.unsettled] });
}

/**
 * Close in `scopes` the shell of each of the `closing` spans at the step `at`, remembering in the one around it the function it was the body of. Where `at` is one of the `uncertain` ends, the
 * directory is marked unreadable first.
 */
export function leaveSpans(scopes: Scope[], { closing, uncertain }: Scopes, at: number): void {
  if (uncertain.has(at)) go(scopes.at(-1) as Scope, UNREADABLE_MOVE);
  const ended = closing.get(at) ?? [];
  for (const span of ended) leaveSpan(scopes, span);
}

function leaveSpan(scopes: Scope[], { name }: Span): void {
  const held = name === undefined ? [] : targetsOf(scopes.at(-1) as Scope);
  closeScope(scopes);
  if (name !== undefined) scopes.at(-1)?.functions.set(name, held);
}

/** The directories among the `seen` ones from `seenBase` on, so those of the shells inside this one too: a call of the function it is the body of moves there. */
function targetsOf({ seen, seenBase }: Scope): string[] {
  return seen.slice(seenBase, seenBase + 2 * MOST_HELD).filter((move) => move !== UNREADABLE_MOVE).slice(0, MOST_HELD);
}

/** Leave the innermost of `scopes`. */
export function closeScope(scopes: Scope[]): void {
  const left = scopes.pop();
  if (left === undefined) return;
  left.moves.length = left.base;
  left.functions.leave();
  left.follower.leave?.();
}
