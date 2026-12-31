// @ts-check
/**
 * The reads every declaration reader shares: the refusal a reader throws, which names the field it is about, and the field and repository checks that refuse a value by its path.
 * It imports nothing of `project-config.ts`, which imports it.
 */

import type { DeclarationRefusalParts, FieldLocation } from "./declaration-field-reads.types.ts";

const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

/** A refusal that carries the field it is about, so a caller (and a test) can tell WHICH rule fired and not merely that one did. */
export class ProjectDeclarationRefusalError extends Error {
  field: string;
  /**
   * @param refusal the refusal's parts
   * @param refusal.field the declaration field the refusal is about, as a dotted path such as `code[0].repo`
   * @param refusal.reason why the field is refused, in a few words
   * @param refusal.source what to call the declaration in the refusal
   * @param options the error that caused the refusal, when there is one
   * @param options.cause the underlying error, kept as the refusal's cause
   */
  constructor(refusal: DeclarationRefusalParts, options?: ErrorOptions) {
    super(`${refusal.source}: field \`${refusal.field}\` REFUSED: ${refusal.reason}. Nothing is defaulted to another project's value.`, options);
    this.name = "ProjectDeclarationRefusalError";
    this.field = refusal.field;
  }
}

/** @param value @returns {value is Record<string, unknown>} */
export const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

export const describe = (value: unknown) => (value === null ? "null" : (Array.isArray(value) ? "an array" : `a ${typeof value}`));

/**
 * @param options the object that holds the field, and where it is named
 * @param options.holder the object that holds the field
 * @param options.name the field's name in `holder`
 * @param options.path the field's path in the declaration, written before its name in a refusal
 * @param options.source what to call the declaration in a refusal
 */
export function requiredString({ holder, name, path, source }: FieldLocation) {
  const value = requiredField({ holder, name, path, source });
  if (typeof value !== "string") {
    throw new ProjectDeclarationRefusalError({ field: `${path}${name}`, reason: `it must be a string, not ${describe(value)}`, source: source });
  }
  return value;
}

/**
 * @param options the object that holds the field, and where it is named
 * @param options.holder the object that holds the field
 * @param options.name the field's name in `holder`
 * @param options.path the field's path in the declaration, written before its name in a refusal
 * @param options.source what to call the declaration in a refusal
 */
export function requiredField({ holder, name, path, source }: FieldLocation): unknown {
  if (!Object.hasOwn(holder, name)) throw new ProjectDeclarationRefusalError({ field: `${path}${name}`, reason: "it is missing", source: source });
  return holder[name];
}

/**
 * @param field the path of the repo field, which a refusal names
 * @param repository the text to check, which must be `owner/name`
 * @param source what to call the declaration in a refusal
 */
export function checkRepository(field: string, repository: string, source: string) {
  if (!REPO_PATTERN.test(repository)) throw new ProjectDeclarationRefusalError({ field: field, reason: `\`${repository}\` is not \`owner/name\``, source: source });
}
