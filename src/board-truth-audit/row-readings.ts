/**
 * What one row says, read from its title, labels and body: the session a row is handed to, the rows a pull request body closes, and the chairman's ruling URLs a body carries.
 */

import type { ClosedRef } from "./row-readings.types.ts";

/**
 * THE ROWS A PULL REQUEST BODY CLOSES: `close-rows-for-merged-pr.ts`'s `declaredRowsFromBody`, COPIED because that module's graph reaches `wake.ts`, which imports
 * `org-health.ts`, which imports this: a cycle that left test files unable to load (`Cannot access 'ORDER_STALL_MINUTES' before initialization`). The test pins the
 * two equal on the same fixtures. It stays unqualified-only for that reason: `closedRefsOf` reads the qualified form too.
 * @param body the pull request's body
 */
export function closesOf(body: string | null): number[] {
  const numbers = (body ?? "").split(/\r?\n/).flatMap((line) => {
    const match = /^\s*closes:?\s*(#\d+(?:\s*(?:,|and)\s*#\d+)*)(.*)$/i.exec(line);
    if (!match || /^\s*(?:,|and)\s*[A-Za-z0-9_./-]*#/i.test(match[2])) return [];
    return match[1].matchAll(/#(\d+)/g).map((m) => Number(m[1])).toArray();
  });
  return [...new Set(numbers)];
}

/**
 * THE ROWS A PULL REQUEST BODY CLOSES, each with the repository it names: `Closes #n` names `repo` null (the tracker the pull request is read for), and
 * `Closes owner/name#n` names that repository. A line may mix the two in one list, as `closesOf`'s grammar does for the unqualified form. The name is lower-cased, since GitHub reads it so.
 * @param body the pull request's body
 */
export function closedRefsOf(body: string | null): ClosedRef[] {
  return (body ?? "").split(/\r?\n/).flatMap((line) => {
    const match = /^\s*closes:?\s*((?:[\w.-]+\/[\w.-]+)?#\d+(?:\s*(?:,|and)\s*(?:[\w.-]+\/[\w.-]+)?#\d+)*)(.*)$/i.exec(line);
    if (!match || /^\s*(?:,|and)\s*[A-Za-z0-9_./-]*#/i.test(match[2])) return [];
    return match[1].matchAll(/([\w.-]+\/[\w.-]+)?#(\d+)/g).map((m) => ({ repo: m[1]?.toLowerCase() ?? null, number: Number(m[2]) })).toArray();
  });
}
