import { extractClosesDeclaration } from "../acceptance-commands/acceptance-report-and-closure.ts";
import type { RowReference } from "./closed-rows.types.ts";

/**
 * #725: WHICH ROW(S) DOES THIS PR CLOSE -- pure, and read from the PR body's own `Closes #N`
 * declaration via `extractClosesDeclaration` (NO SECOND PARSER), never from the branch name. Every
 * worker's branch shares the `agent/` prefix, so a branch-derived guess is the same three-hop
 * attribution #725 measured, with fewer steps visible and no correctness for a branch that doesn't
 * happen to end in its row number.
 * @param prBody the PR's body, or null or undefined when it was not read
 */
export function closedRowNumbers(prBody: string | null | undefined): number[] {
  const declaration = extractClosesDeclaration(prBody);
  return declaration.kind === "closes" ? declaration.numbers : [];
}

/**
 * #3544: THE ROWS A PR CLOSES AND THE REPOSITORY EACH LIVES IN. `Closes owner/repo#7` is how a layer repository's PR names
 * a row in the project's tracker (#2617), so a blocker read against the PR's own repo would ask the wrong tracker about it.
 * A bare `#N` lives where the PR does. Same parser as `closedRowNumbers` -- no second one.
 * @param prBody the PR's body, or null or undefined
 * @param prRepository the repository the PR lives in
 */
export function closedRowReferences(prBody: string | null | undefined, prRepository: string): RowReference[] {
  const declaration = extractClosesDeclaration(prBody);
  if (declaration.kind !== "closes") return [];
  const named = declaration.references ?? declaration.numbers.map((number) => ({ repo: null, number }));
  return named.map((reference) => ({ repo: reference.repo ?? prRepository, number: reference.number }));
}
