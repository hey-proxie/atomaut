/**
 * The shells a script is read in (HEY-482): the reader opens one for each that runs apart, and what a `cd`, an assignment or a function's definition does there is left behind with it.
 *
 * @module
 */
import { movesIn, UNREADABLE_MOVE } from "./shell-directory.ts";
import type { ShellCommand } from "./shell-script.types.ts";
import type { Scope } from "./git-commands.types.ts";
import type { Leaving, Span } from "./shell-scopes.types.ts";

/** Open in `scopes` a shell for each of `spans` that starts at the step `at`. */
export function enterSpans(scopes: Scope[], spans: readonly Span[], at: number): void {
  for (const span of spans) if (span.first === at) openScope(scopes, scopes.at(-1) as Scope);
}

/** Enter a shell of its own that starts as `outer` does, adding it to `scopes`. */
export function openScope(scopes: Scope[], outer: Scope): void {
  outer.follower.enter?.();
  scopes.push({ ...outer, moves: [...outer.moves], unsettled: [...outer.unsettled], functions: new Map(outer.functions) });
}

/**
 * Close in `scopes` the shell of each of `spans` that ends at the step `at` of `script`, remembering in the one around it the function it was the body of. Where `at` is one of the `uncertain` ends,
 * the directory is marked unreadable first.
 */
export function leaveSpans(scopes: Scope[], { spans, uncertain, at, script }: Leaving): void {
  if (uncertain.has(at)) scopes.at(-1)?.moves.push(UNREADABLE_MOVE);
  for (const span of spans) if (span.last === at) leaveSpan(scopes, span, script);
}

function leaveSpan(scopes: Scope[], span: Span, script: Leaving["script"]): void {
  closeScope(scopes);
  if (span.name !== undefined) define(scopes.at(-1) as Scope, span.name, script.slice(span.first, span.last + 1));
}

/** Leave the innermost of `scopes`. */
export function closeScope(scopes: Scope[]): void {
  scopes.pop()?.follower.leave?.();
}

function define(scope: Scope, name: string, body: Leaving["script"]): void {
  const commands = body.filter((step): step is ShellCommand => typeof step !== "string");
  scope.functions.set(name, movesIn(commands, scope.functions));
}
