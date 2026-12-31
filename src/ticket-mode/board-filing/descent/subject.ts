// @ts-check
/**
 * Whether two tickets are about the same subject (HEY-324): the same file, or the same symptom. A finding about its parent ticket's subject is parked from the second generation on. PURE.
 */
import { doesJoin, HELD_LIKENESS, tokensOf, weightsOf } from "../held/held.ts";
import { isSamePath, pathsIn } from "../paths-in.ts";
import type { Text } from "./subject.types.ts";

/**
 * Whether `finding` is about what `parent` is about. PURE.
 * @param finding what a run found
 * @param parent the ticket whose run found it
 */
export function isSameSubject(finding: Text, parent: Text): boolean {
  return isSameFile(finding, parent) || isSameSymptom(finding.title, parent.title);
}

/**
 * Whether one path stands in both, a shorter one matching a longer one that ends in it at a folder boundary. PURE.
 * @param one a ticket's words
 * @param other another's
 */
function isSameFile(one: Text, other: Text): boolean {
  const theirs = pathsIn(`${other.title}\n${other.description}`);
  return pathsIn(`${one.title}\n${one.description}`).some((path) => theirs.some((each) => isSamePath(path, each)));
}

/**
 * Whether the two titles are alike by the rule that groups held findings. PURE.
 * @param one a title
 * @param other another
 */
function isSameSymptom(one: string, other: string): boolean {
  const tokens = [tokensOf(one), tokensOf(other)] as const;
  return doesJoin(tokens, weightsOf(tokens), HELD_LIKENESS);
}
