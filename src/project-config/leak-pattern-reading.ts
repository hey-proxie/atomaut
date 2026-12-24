// @ts-check
/**
 * The `leakPatterns` list of the declaration: the project's own patterns its public prose and tracker bodies must never carry, read and checked when the declaration is.
 * It reads only the field-reads module, and `project-config.ts` imports it.
 */

import { ProjectDeclarationRefusal, describe, isObject, requiredString } from "./declaration-field-reads.ts";

/**
 * one thing this project's public prose must never carry: the name a refusal quotes, and a regular expression's SOURCE (no slashes, no flags)
 */
export type LeakPattern = { name: string, pattern: string };

/**
 * The project's OWN leak patterns (#2658, child 3g): what its tracked prose and its tracker bodies must never carry, ON TOP OF the two the
 * tool holds itself (`lib/leak-patterns.ts`: a private LAN address, a named SSH key file). A declaration that names none is a project
 * with none of its own, so an ABSENT field reads as an empty list -- and that is the one field here that does, because it adds to a floor the
 * tool already enforces rather than answering a question about WHICH project this is. A present field is held to the same rule as every
 * other: each entry needs a non-empty `name` and a `pattern` that compiles, and it is REFUSED naming the entry when it does not.
 * @param declaration the parsed declaration object
 * @param source what to call it in a refusal
 */
export function readLeakPatterns(declaration: Record<string, unknown>, source: string): LeakPattern[] {
  if (!Object.hasOwn(declaration, "leakPatterns")) return [];
  const list = declaration.leakPatterns;
  if (!Array.isArray(list)) throw new ProjectDeclarationRefusal({ field: "leakPatterns", reason: `it must be a list, not ${describe(list)}`, source: source });
  return list.map((entry, index) => readLeakPattern(entry, `leakPatterns[${index}]`, source));
}

function readLeakPattern(entry: unknown, at: string, source: string): LeakPattern {
  if (!isObject(entry)) throw new ProjectDeclarationRefusal({ field: at, reason: `it must be an object, not ${describe(entry)}`, source: source });
  const name = requiredString({ holder: entry, name: "name", path: `${at}.`, source: source });
  if (name === "") throw new ProjectDeclarationRefusal({ field: `${at}.name`, reason: "it is empty", source: source });
  const pattern = requiredString({ holder: entry, name: "pattern", path: `${at}.`, source: source });
  checkPatternCompiles(pattern, at, source);
  return { name, pattern };
}

function checkPatternCompiles(pattern: string, at: string, source: string) {
  try {
    new RegExp(pattern);
  } catch (cause) {
    throw new ProjectDeclarationRefusal({ field: `${at}.pattern`, reason: "it is not a regular expression", source: source, options: { cause } });
  }
}
